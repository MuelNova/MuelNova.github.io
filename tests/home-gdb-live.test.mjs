// This check requires an actual GNU GDB running under the packaged unkernel.
// Missing Linux assets are a test failure. No MI tape or guest substitute is used.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import {textCommand} from '../src/homeboot/liveEdits.ts'
import {siteFieldRange} from '../src/homeboot/siteLayout.ts'
import {gdbStartupProfile} from '../src/homeboot/gdbStartupProfile.ts'

async function asset(name, encoding) {
  try {
    return await readFile(new URL('../public/lab/' + name, import.meta.url), encoding)
  } catch (cause) {
    throw Error('The real GNU GDB integration requires public/lab/' + name, {cause})
  }
}

// The ELF's symbol table is an independent source of the C object's exact
// byte size. An older target or a truncated transport must fail even when the
// frontend decoder and its own size constant agree with one another.
function pageSymbolSize(elf) {
  assert.equal(elf[4], 2, 'Expected an ELF64 executable')
  assert.equal(elf[5], 1, 'Expected a little-endian executable')
  const sections = Number(elf.readBigUInt64LE(40)), sectionBytes = elf.readUInt16LE(58)
  for (let i = 0; i < elf.readUInt16LE(60); i++) {
    const section = sections + i*sectionBytes
    if (elf.readUInt32LE(section+4) !== 2) continue // SHT_SYMTAB
    const strings = sections + elf.readUInt32LE(section+40)*sectionBytes
    const names = Number(elf.readBigUInt64LE(strings+24))
    const first = Number(elf.readBigUInt64LE(section+24)), size = Number(elf.readBigUInt64LE(section+32))
    const stride = Number(elf.readBigUInt64LE(section+56))
    assert.ok(stride >= 24)
    for (let at=first; at < first+size; at+=stride) {
      if ((elf[at+4] & 15) !== 1) continue // STT_OBJECT
      const name = names+elf.readUInt32LE(at)
      if (elf.subarray(name,name+5).equals(Buffer.from('page\0'))) return Number(elf.readBigUInt64LE(at+16))
    }
  }
  assert.fail('Missing the page object in the shipped ELF')
}

test('Pwndbg is ready at the first prompt, controls real site frames and retains its session through detach and restart', {timeout: 600_000}, async (t) => {
  const [sdk, {openGdbSession}, {startSiteDaemon}] = await Promise.all([import('unkernel/node'), import('../src/homeboot/gdbSession.ts'), import('../src/homeboot/siteDaemon.ts')])
  // Run this same suite again with ZM_PWNDBG_START=entry to exercise a cold
  // debugger -S in its own VM instead of sharing the normal attach session.
  const startAt = process.env.ZM_PWNDBG_START || 'attach'
  assert.ok(['attach', 'entry'].includes(startAt), 'ZM_PWNDBG_START must be attach or entry')
  const variant = process.env.ZM_PWNDBG_RUNTIME || 'indexed'
  assert.ok(['indexed', 'overlay'].includes(variant), 'ZM_PWNDBG_RUNTIME must be indexed or overlay')
  const counts = {kernels: 0, debuggerSpawns: 0, runtimeLoads: 0, compressedReadBytes: 0, blobReads: 0, pluginModuleBytes: 0, pluginModuleReads: 0}
  const uniqueBlobs = new Set(), debuggerPids = []
  const worker = process.env.ZM_PWNDBG_WORKER === '1'
  const metrics = {host: 'Node, local files, no HTTP', worker, variant, startAt, node: process.version, counts}
  const phases = {cold: [], reattach: [], warm: [], warmPaused: []}
  let phase = 'cold', phaseStart = performance.now(), entry, runtime, overlayArchiveBytes, targetPageSize
  const elapsed = () => Math.round(performance.now() - phaseStart)
  const measuredSdk = {
    ...sdk,
    async createKernel(options) {
      counts.kernels++
      const kernel = await sdk.createKernel(worker ? {...options, worker:true} : options)
      return new Proxy(kernel, { get(target, key) {
        if (key === 'spawn') return async (file, args, ...rest) => {
          const isDebugger = args.includes('--interpreter=mi2')
          if (isDebugger) counts.debuggerSpawns++
          const child = await target.spawn(file, args, ...rest)
          if (isDebugger) {
            assert.ok(Number.isSafeInteger(child.pid) && child.pid > 0, 'SDK must report the debugger process PID')
            debuggerPids.push(child.pid)
          }
          return child
        }
        const v = Reflect.get(target, key, target)
        return typeof v === 'function' ? v.bind(target) : v
      } })
    },
  }
  async function load(signal) {
    counts.runtimeLoads++
    const [elf, source, manifestText] = await Promise.all([
      asset('zm.md'), asset('zm.c', 'utf8'), asset('gdb-runtime/manifest.json', 'utf8'),
    ])
    entry = elf.readBigUInt64LE(24)  // ELF64 little-endian e_entry
    const manifest = JSON.parse(manifestText)
    overlayArchiveBytes = manifest.size
    if (variant === 'overlay') {
      const overlay = await asset('gdb-runtime/root.tar.gz')
      counts.compressedReadBytes += overlay.byteLength
      return {sdk: measuredSdk, elf, source, overlay}
    }
    assert.ok(manifest.indexed, 'Missing indexed runtime. Run python3 experiments/gdb-runtime/index_runtime.py or npm run setup:pwndbg.')
    const {openIndexedRuntime} = await import('../src/homeboot/indexedRuntime.ts')
    async function readBlob(ref, abort, extension) {
      const data = await readFile(new URL('../public/lab/gdb-runtime/indexed/' + ref.sha256 + extension, import.meta.url), {signal: abort})
      uniqueBlobs.add(ref.sha256)
      counts.blobReads++
      counts.compressedReadBytes += data.byteLength
      return data
    }
    const profiled = manifest.indexed.index.sha256 === gdbStartupProfile.indexSha256
    if (profiled) assert.ok(manifest.startup, 'Release with a matching index must ship the startup pages')
    runtime = await openIndexedRuntime(manifest.indexed, (ref, abort) => readBlob(ref, abort, '.gz.bin'), signal,
      profiled ? {startup: manifest.startup, prepareStartupPages: {overlap: true}} : undefined)
    assert.equal(runtime.hasPreparedStartup, profiled)
    if (profiled) {
      const packs = manifest.startup.packs
      metrics.startupFileCount = packs.length + 1
      metrics.preparedBytes = manifest.indexed.index.size + packs.reduce((n, pack) => n + pack.size, 0)
    }
    const fs = runtime.runtimeFs
    const observed = {...fs, open(path, flags) {
      const handle = fs.open(path, flags)
      if (!/\/(?:pwndbg|pwndbginit)\//.test(path)) return handle
      return {...handle, async read(...args) {
        const bytes = await handle.read(...args)
        counts.pluginModuleBytes += bytes.byteLength
        counts.pluginModuleReads++
        return bytes
      }}
    }}
    return {sdk: measuredSdk, elf, source, ...runtime, runtimeFs: observed}
  }
  function snapshot() {
    return {...counts, uniqueBlobs: uniqueBlobs.size, ...(runtime ? {indexedStats: {...runtime.stats}} : {})}
  }
  const life = new AbortController()
  let state, session, daemon, daemonFrame, shippedSource, shippedDigests, publishedFrames = 0
  const stop = async (condition, description) => {
    const limit = Date.now() + 35_000
    while (!condition(state)) {
      if (state?.status === 'error' || Date.now() > limit) {
        const tail = state?.log?.slice(-10).join('\n') ?? '(no GDB output)'
        throw Error(description + '\n' + (state?.error || state?.status || '') + '\n' + tail)
      }
      await delay(15)
    }
  }
  const atPrompt = () => stop(s => s?.status === 'stopped' && !s.busy, 'Waiting for the GDB prompt')
  // Decode the on-wire layout independently of the production React decoder.
  // Offsets follow the freestanding C struct, including all twelve project slots.
  function pageSnapshot(hex) {
    assert.equal(hex?.length, targetPageSize * 2, 'The frame must contain the entire page object from the ELF')
    assert.match(hex, /^[a-f0-9]+$/i)
    const b = Buffer.from(hex, 'hex')
    const str = (offset, size) => {
      const field = b.subarray(offset, offset + size), nul = field.indexOf(0)
      return field.subarray(0, nul === -1 ? size : nul).toString('utf8')
    }
    const rgb = i => b.subarray(i, i + 3).toString('hex')
    return {title: str(0, 32), tint: rgb(32), stars: b[35], subtitle: str(36, 96),
      bg: rgb(324), ink: rgb(327), accent: rgb(330), cvTitle: str(333, 48),
      cvText: str(381, 4096), cvMarkdown: str(4477, 3072),
      projectName: str(7549, 48), projectDesc: str(7597, 160),
      skyLabel: str(12459, 64), about: str(16907, 512), skill: str(20947, 48),
      contactHandle: str(22251, 80), github: str(23371, 160), css: str(25147, 8192)}
  }
  const live = () => pageSnapshot(state.livePageHex)
  // /display/frame is a write-only device. Compare the frame delivered to
  // the host against the debugger view, independently of the live &page read.
  const published = () => {
    assert.ok(daemonFrame && daemonFrame === daemon.frameHex && daemonFrame === state.frameHex,
      'The debugger must show the complete /display/frame committed by the guest')
    return pageSnapshot(daemonFrame)
  }
  const noLegacyOutputs = [
    '/tmp/zm.md', '/tmp/zm.c', '/tmp/home.events', '/tmp/home.title', '/tmp/home.title.new',
    '/tmp/home.frame', '/tmp/home.frame.new',
    '/run/zm.md/home.title', '/run/zm.md/home.frame',
  ]
  async function checkGuestFiles(pid) {
    assert.ok(Number.isSafeInteger(Number(pid)) && Number(pid) > 0)
    const files = await daemon.vm.exec('sh', ['-ec', [
      'test -f /var/www/zm.md && test -x /var/www/zm.md || exit 1',
      'test -f /var/www/zm.c',
      'test -p /run/zm.md/events',
      'test -f /display/frame',
      ...noLegacyOutputs.map(file => 'test ! -e ' + file + ' || { echo "Unexpected ' + file + '" >&2; exit 1; }'),
      'cat /proc/' + pid + '/comm',
      'sha256sum /var/www/zm.md /var/www/zm.c',
    ].join('\n')])
    assert.equal(files.exitCode, 0, files.stderr || 'The site needs its real executable, source, event FIFO and display device')
    const [name,...hashes] = files.stdout.trim().split(/\r?\n/)
    assert.equal(name, 'zm.md')
    assert.deepEqual(hashes.map(line => line.split(/\s+/)[0]), shippedDigests,
      'The installed ELF and C source must match the files shipped with this build')
  }

  async function runningFrame(expected) {
    await stop(s => {
      if (s?.status !== 'running' || s.busy || !s.frameHex) return false
      const frame = pageSnapshot(s.frameHex)
      return Object.entries(expected).every(([k, v]) => frame[k] === v)
    }, 'Waiting for the resident frame with title ' + expected.title)
    published()
    assert.equal(state.livePageHex, null, 'No running snapshot should be presented as a GDB memory read')
    assert.ok(Number(state.inferiorPid) > 0, 'Missing real MI thread-group PID')
  }
  async function pauseSame(pid) {
    await session.pause()
    await atPrompt()
    assert.equal(state.inferiorPid, pid, 'Pause must retain the same inferior')
    assert.match(state.address, /^0x[0-9a-f]+$/i, 'GDB must report the actual stop PC')
    assert.ok(state.registers.length && state.livePageHex, 'Pause needs fresh GDB register and memory data')
    // Ask the embedded GDB for its process list independently of the MI state.
    await session.command('info inferiors')
    const processLine = new RegExp('\\bprocess\\s+' + pid + '\\b', 'i')
    await stop(s => s?.log.some(line => processLine.test(line.replace(/\x1b\[[\d;]*m/g, ''))), 'Checking the selected inferior PID')
  }
  async function readTracerPid(pid) {
    assert.ok(Number.isSafeInteger(Number(pid)) && Number(pid) > 0)
    const proc = await daemon.vm.exec('cat', ['/proc/' + pid + '/status'])
    if (proc.exitCode !== 0) return null // Some guest builds do not implement this procfs file.
    const raw = /^TracerPid:\s*(\d+)\s*$/m.exec(proc.stdout)
    return raw === null ? null : Number(raw[1])
  }
  const pluginTransitions = []
  // Capture even a transient bare-GDB stop between MI callbacks. Checking
  // only the final state returned by openGdbSession would miss such a prompt.
  let prematureStop
  const onState = s => {
    state = s
    if (s.pluginStatus && pluginTransitions.at(-1)?.status !== s.pluginStatus) pluginTransitions.push({status:s.pluginStatus,phase,ms:elapsed()})
    if (s.status === 'stopped') {
      if (s.pluginStatus !== 'ready' || !/pwndbg/i.test(s.prompt ?? '') || /\(gdb\)/i.test(s.prompt ?? '') ||
          (variant === 'indexed' && !counts.pluginModuleReads)) {
        prematureStop ??= {phase,ms:elapsed(),plugin:s.pluginStatus,prompt:s.prompt,busy:s.busy,reads:counts.pluginModuleReads}
      }
      if (!s.busy) metrics.firstStopped ??= {ms:elapsed(),pid:s.inferiorPid,pc:s.address,plugin:s.pluginStatus,prompt:s.prompt,...snapshot()}
    }
    const stage = s.startup?.stage
    if (stage && phases[phase].at(-1)?.stage !== stage) phases[phase].push({stage, ms: elapsed()})
  }
  try {
    phaseStart = performance.now()
    daemon = await startSiteDaemon(life.signal, frame => {daemonFrame = frame; if (frame) publishedFrames++}, async () => {
      const [elf, source] = await Promise.all([asset('zm.md'), asset('zm.c', 'utf8')])
      shippedSource = source
      shippedDigests = [elf, source].map(data => createHash('sha256').update(data).digest('hex'))
      assert.doesNotMatch(source, /\/tmp\/home\.(?:title|frame|events)/)
      assert.match(source, /\/display\/frame/)
      targetPageSize = pageSymbolSize(elf)
      assert.equal(targetPageSize, 33375, 'The public ELF must include the expanded whole-site layout')
      metrics.targetFrameBytes = targetPageSize
      return {sdk: measuredSdk, elf, source}
    })
    await stop(() => !!daemon.frameHex && !!daemonFrame, 'Waiting for the original program to publish before GDB starts')
    const firstFrame = daemon.frameHex, firstPid = daemon.pid
    assert.equal(daemonFrame === firstFrame, true)
    assert.ok(firstPid > 0)
    assert.equal(pageSnapshot(firstFrame).title, 'Muel Nova')
    assert.deepEqual([counts.kernels, counts.debuggerSpawns, counts.runtimeLoads, counts.compressedReadBytes], [1, 0, 0, 0])
    metrics.daemonFirstFrameMs = elapsed()
    await checkGuestFiles(firstPid)
    phaseStart = performance.now()
    session = await openGdbSession(life.signal, onState, load, startAt, daemon)
    await atPrompt()
    metrics.cold = {ms: elapsed(), ...snapshot(), overlayArchiveBytes}
    if (metrics.preparedBytes !== undefined) {
      assert.equal(metrics.cold.blobReads, metrics.startupFileCount, 'Preparation should fetch only the index and the startup packs')
      assert.equal(metrics.cold.compressedReadBytes, metrics.preparedBytes, 'The startup packs should cover the path to the first prompt')
    }
    t.diagnostic('Cold Pwndbg prompt (' + startAt + ') ' + JSON.stringify(metrics.cold))
    assert.equal(prematureStop, undefined, 'A bare or uninitialized GDB stop was exposed')
    assert.ok(phases.cold.some(x => x.stage === 'debugger'), 'Missing GDB startup progress')
    assert.ok(phases.cold.some(x => x.stage === 'pwndbg'), 'Missing Pwndbg initialization progress')
    assert.ok(pluginTransitions.some(t => t.status === 'loading'), 'Pwndbg loading must be reported before the first prompt')
    assert.equal(state.pluginStatus, 'ready')
    assert.match(state.prompt ?? '', /pwndbg/i)
    assert.doesNotMatch(state.prompt, /\(gdb\)|\\(?:e|033|x1b)\[/i)
    if (variant === 'indexed') assert.ok(metrics.firstStopped.pluginModuleBytes > 0, 'The first stop requires real package reads')
    if (startAt === 'attach') {
      assert.equal(Number(state.inferiorPid), firstPid, 'Default debugger must attach to the already running site')
      assert.equal(state.frameHex === firstFrame, true, 'Attaching must preserve the already published content')
      assert.notEqual(BigInt(state.address), entry, 'A resident process must not be reset to its ELF entry on attach')
    } else {
      assert.notEqual(Number(state.inferiorPid), firstPid, 'Cold -S must replace the old process')
      assert.equal(BigInt(state.address), entry)
      assert.equal(state.func, '_start')
      assert.equal(state.frameHex, null, 'The new process has not drawn its first frame yet')
      assert.deepEqual(daemon.paint?.stages ?? [], [])
    }
    assert.equal(daemon.pid, Number(state.inferiorPid))
    assert.equal(metrics.firstStopped.pid, state.inferiorPid, 'An intermediate attach to the old PID must not expose a prompt')
    assert.equal(metrics.firstStopped.pc, state.address)
    const initialFrame = state.frameHex
    assert.match(state.source, /draw_page/)
    assert.ok(state.source === shippedSource, 'GDB source lines must use the same C file as /var/www/zm.c')
    const defaults = live()
    assert.equal(defaults.title, 'Muel Nova')
    assert.equal(defaults.stars, 120)
    assert.equal(defaults.projectName, 'PwNo')
    assert.equal(defaults.github, 'https://github.com/MuelNova')
    assert.ok(defaults.about && defaults.skyLabel && defaults.skill && defaults.contactHandle)
    assert.equal(defaults.css, '')
    assert.ok(defaults.cvTitle && defaults.cvText && defaults.cvMarkdown && defaults.projectDesc)
    if (initialFrame) assert.deepEqual(defaults, published())
    const initialPid = state.inferiorPid
    assert.ok(Number(initialPid) > 0)
    assert.ok(state.registers.some(r => /^(?:sp|pc)$/i.test(r.name) && /0x[0-9a-f]+/i.test(r.value)), 'Missing current CPU register')
    assert.deepEqual([counts.kernels, counts.debuggerSpawns, counts.runtimeLoads], [1, 1, 1])

    // Isolate the output produced by each command. Startup banners and
    // earlier auto-context displays cannot prove the requested command ran.
    const recent = previous => {
      let overlap = Math.min(previous.length, state.log.length)
      while (overlap > 0 && !previous.slice(-overlap).every((line, i) => line === state.log[i])) overlap--
      return state.log.slice(overlap).join('\n').replace(/\x1b\[[0-9;:?]*[ -/]*[@-~]/g, '')
    }
    let start = [...state.log]
    const versionStart = performance.now()
    await session.command('show version')
    await stop(() => /GNU gdb[^\n]*\d+\.\d+/i.test(recent(start)), 'Reading the GDB version from the initialized Pwndbg prompt')
    metrics.firstResponse = {command:'show version', requestToOutputMs:Math.round(performance.now()-versionStart), fromLaunchMs:elapsed()}
    start = [...state.log]
    for(const [prefix,expected] of [['brea','break'],['break draw_tit','break draw_title'],['p page.sta','p page.stars'],['set var page.sta','set var page.stars']]){
      const matches=await session.complete(prefix)
      assert.ok(matches.includes(expected),JSON.stringify({prefix,matches}))
    }
    assert.equal(recent(start),'','completion must not execute or log a command')
    await session.command('info files')
    await stop(() => recent(start).includes('/var/www/zm.md'), 'Checking the executable path reported by GDB')
    await session.inspect('&page')
    const pageAddress = BigInt(state.memory.address), stoppedPC = state.address
    await session.command('break draw_about')
    const pointBeforeContext = state.breakpoints.find(b => b.id && b.line && b.address)
    assert.ok(pointBeforeContext, 'Expected a real GDB breakpoint')
    await session.command('set var page.title[0] = 78')
    assert.equal(live().title, 'Nuel Nova')
    assert.equal(state.frameHex === initialFrame, true, 'A memory write cannot publish a new target frame')

    const beforeContext = snapshot(), requestTime = performance.now()
    start = [...state.log]
    await session.command('context regs')
    await stop(() => /REGISTERS/i.test(recent(start)) && /\bPC\b[^\n]*0x[0-9a-f]+/i.test(recent(start)), 'Reading live AArch64 registers with Pwndbg')
    await atPrompt()
    metrics.firstPwndbgCommand = {command:'context regs', requestToOutputMs:Math.round(performance.now()-requestTime),
      additionalCompressedReadBytes:counts.compressedReadBytes-beforeContext.compressedReadBytes, additionalBlobReads:counts.blobReads-beforeContext.blobReads}
    if (metrics.preparedBytes !== undefined) assert.equal(metrics.firstPwndbgCommand.additionalBlobReads, 0, 'The first register inspection should use the startup pages')
    assert.equal(state.pluginStatus, 'ready')
    assert.doesNotMatch(recent(start), /undefined command|traceback|not initialized/i)
    assert.match(state.prompt ?? '', /pwndbg/i)
    assert.equal(state.inferiorPid, initialPid)
    assert.equal(state.address, stoppedPC)
    assert.ok(state.breakpoints.some(b => b.id === pointBeforeContext.id && b.address === pointBeforeContext.address))
    assert.equal(live().title, 'Nuel Nova', 'Inspecting registers must preserve edited page bytes')
    start = [...state.log]
    const telescopeStart = performance.now()
    await session.command('telescope &page 2')
    await stop(() => {
      const addresses = (recent(start).match(/0x[0-9a-f]+/gi) ?? []).map(n => BigInt(n))
      return addresses.includes(pageAddress) && addresses.includes(pageAddress + 8n)
    }, 'Reading two live page words through Pwndbg telescope')
    assert.doesNotMatch(recent(start), /undefined command|traceback|not initialized/i)
    await atPrompt()
    metrics.telescopeMs = Math.round(performance.now()-telescopeStart)
    assert.equal(state.inferiorPid, initialPid)
    assert.equal(state.address, stoppedPC)
    await session.command('delete '+pointBeforeContext.id)
    await session.command('set var page.title[0] = 77')
    assert.deepEqual(live(),defaults)
    assert.equal(pluginTransitions.filter(e=>e.status==='loading').length,1)
    t.diagnostic('Interactive commands '+JSON.stringify({version:metrics.firstResponse,context:metrics.firstPwndbgCommand,telescopeMs:metrics.telescopeMs}))

    // Empty Enter must use the debugger's cursor, not replay the address or
    // reconstruct a source page from the React inspector.
    for(const offset of [0n,3n,6n]){
      start=[...state.log]
      await session.command(offset===0n?'x/3bx &page':'')
      const addresses=recent(start).match(/0x[0-9a-f]+/gi)??[]
      assert.equal(BigInt(addresses[0]),pageAddress+offset, recent(start))
      assert.equal(addresses.length,4,'one address and three bytes on every page')
      assert.equal(state.repeatCommand,'x')
    }
    const listLines=async cmd=>{
      const before=[...state.log]
      await session.command(cmd)
      const lines=Array.from(recent(before).matchAll(/^\s*(\d+)\s+/gm),m=>Number(m[1]))
      assert.ok(lines.length>1,recent(before))
      return lines
    }
    const firstLines=await listLines('list zm.c:30')
    assert.ok(firstLines.includes(30))
    assert.equal((await listLines(''))[0],firstLines.at(-1)+1)
    assert.deepEqual(await listLines('list -'),firstLines)
    assert.equal((await listLines('')).at(-1),firstLines[0]-1)

    // A missing symbol is an ordinary GDB diagnostic; subsequent commands
    // must keep working in the same stopped inferior.
    const diagnostic = 'home_symbol_that_does_not_exist'
    let rejection = ''
    try { await session.command('print ' + diagnostic) } catch (error) { rejection = String(error) }
    await stop(s => /No symbol|not defined|unknown/i.test(rejection + '\n' + s.log.join('\n')), 'Seeing the GDB diagnostic')
    await atPrompt()
    assert.equal(state.repeatCommand,'','an unsuccessful print cannot arm Enter')

    // The first continue without any user changes must publish the original
    // site and leave the guest alive, blocked for page events.
    await session.resume('continue')
    await runningFrame(defaults)
    const baselineHex = state.frameHex
    await pauseSame(initialPid)

    // Make independent writes to the resident program, while a separate GDB
    // memory window is showing the stack instead of this global object.
    await session.inspect('$sp')
    const stackAddress = state.memory.address
    const edits = [
      ['set var page.title = "Nova"', 'title', 'Nova'],
      ['set var page.cv_title = "Resident CV"', 'cvTitle', 'Resident CV'],
      ['set var page.cv_text = "Hello from guest memory"', 'cvText', 'Hello from guest memory'],
      ['set var page.cv_markdown = "# Guest CV"', 'cvMarkdown', '# Guest CV'],
      ['set var page.projects[0].name = "Orbit"', 'projectName', 'Orbit'],
      ['set var page.projects[0].desc = "Written by GDB"', 'projectDesc', 'Written by GDB'],
      ['set var page.sky[0].label = "Orbit marker"', 'skyLabel', 'Orbit marker'],
      ['set var page.about[0] = "Resident site description"', 'about', 'Resident site description'],
      ['set var page.github = "https://example.org/profile"', 'github', 'https://example.org/profile'],
      ['set var page.skills[0].items[0] = "C99"', 'skill', 'C99'],
      ['set var page.links[0].handle = "orbital-contact"', 'contactHandle', 'orbital-contact'],
      ['set var page.css = "#about { color: #abcdef; }"', 'css', '#about { color: #abcdef; }'],
      ['set var page.accent = {17, 34, 51}', 'accent', '112233'],
      ['set var page.stars = 7', 'stars', 7],
    ]
    const expected = {...defaults}
    for (const [cmd, key, value] of edits) {
      await session.command(cmd)
      assert.equal(live()[key], value, 'GDB memory after ' + cmd)
      expected[key] = value
    }
    assert.equal(state.memory.address, stackAddress)
    assert.equal(state.frameHex === baselineHex, true, 'Writes while stopped must not publish a frame')
    await session.resume('continue')
    await runningFrame(expected)
    await pauseSame(initialPid)

    // Install, remove and reinsert the public source breakpoint through its
    // gutter. Let the real C program deliver the stop on its next paint.
    await session.command('break paint_sky')
    const point = state.breakpoints.find(b => b.line > 0 && b.address)
    assert.ok(point, 'Expected a GDB symbol breakpoint in the target source')
    await session.toggleBreak(point.line)
    assert.ok(!state.breakpoints.some(b => b.id === point.id))
    await session.toggleBreak(point.line)
    const paint = state.breakpoints.find(b => b.line === point.line && b.id !== point.id)
    assert.ok(paint)
    await session.resume('continue')
    await stop(s => s?.status === 'stopped' && !s.busy && s.func === 'paint_sky', 'Reaching the source breakpoint')
    assert.equal(state.inferiorPid, initialPid)
    assert.equal(published().title, 'Nova')
    start = [...state.log]
    await session.command('info source')
    await stop(() => recent(start).includes('/var/www/zm.c'), 'Checking the public source file selected by GDB')
    const beforeInstruction = state.address
    await session.resume('stepi')
    await atPrompt()
    assert.notEqual(state.address, beforeInstruction)
    await session.command('set var page.title = "Later title"')
    assert.equal(live().title, 'Later title')
    assert.equal(published().title, 'Nova', 'A late write must not modify the already emitted frame')
    await session.command('delete ' + paint.id)
    expected.title = 'Later title'
    await session.resume('continue')
    // draw_title has already copied the old title into this paint. The next
    // event requests a new independent frame from the same resident ELF.
    await stop(s => s?.status === 'running' && !s.busy && s.frameHex, 'Finishing the in-progress paint')
    assert.equal(published().title, 'Nova', 'The completed paint must retain the already copied title')
    await pauseSame(initialPid)
    await session.resume('continue')
    await runningFrame(expected)

    // Cross-check the tracer using the guest's own procfs, independently of
    // MI state and the SDK count. Some runtimes omit the TracerPid field.
    const debuggerPid = debuggerPids[0]
    const firstTracer = await readTracerPid(initialPid)
    metrics.tracer = {inferiorPid:Number(initialPid), debuggerPid, initialTracerPid:firstTracer, procfsSupported:firstTracer !== null}
    if (firstTracer === null) t.diagnostic('This guest does not expose TracerPid. PID liveness, frame publication and SDK spawn counts are checked independently.')
    else assert.equal(firstTracer, debuggerPid, 'The SDK debugger PID and /proc tracer PID must agree')
    phase = 'reattach'
    metrics.reattach = []
    for (const from of ['running', 'stopped']) {
      if (from === 'stopped') {
        await pauseSame(initialPid)
        await session.command('set var page.title = "After detach"')
        assert.equal(live().title, 'After detach')
        assert.equal(published().title, expected.title)
        expected.title = 'After detach'
      }
      const before = snapshot(), detachStart = performance.now()
      await session.detach()
      const detachMs = Math.round(performance.now()-detachStart)
      const detachedTracer = await readTracerPid(initialPid)
      if (firstTracer !== null) assert.equal(detachedTracer, 0, 'The inferior must really be untraced while the console is detached')
      assert.equal(daemon.pid, Number(initialPid))
      for (const pid of [initialPid, debuggerPid]) {
        const probe = await daemon.vm.exec('sh', ['-c', 'kill -0 "$1"', 'test-pid', String(pid)])
        assert.equal(probe.exitCode, 0, 'Both resident processes must live through detach: ' + pid)
      }
      // Ask the untraced resident target to draw again. This is a real write
      // to its input FIFO, followed by observation of its output mount.
      const frameCount = publishedFrames
      const redraw = await daemon.vm.exec('sh', ['-ec', 'printf r > /run/zm.md/events'])
      assert.equal(redraw.exitCode, 0)
      await stop(() => publishedFrames > frameCount && pageSnapshot(daemon.frameHex).title === expected.title, 'Rendering without any debugger attached')
      assert.deepEqual(pageSnapshot(daemon.frameHex), expected)
      phaseStart = performance.now()
      await session.restart('attach')
      await atPrompt()
      const reattachMs = elapsed()
      const attachedTracer = await readTracerPid(initialPid)
      if (firstTracer !== null) assert.equal(attachedTracer, debuggerPid, 'Warm attach must use the exact same Linux tracer')
      assert.equal(state.inferiorPid, initialPid)
      assert.equal(state.pluginStatus,'ready','Parked GDB must retain the initialized extension')
      assert.deepEqual(live(), expected)
      const round = {from, detachMs, reattachMs, detachedTracer, attachedTracer,
        additionalBlobReads:counts.blobReads-before.blobReads, additionalCompressedReadBytes:counts.compressedReadBytes-before.compressedReadBytes,
        additionalUniqueBlobs:uniqueBlobs.size-before.uniqueBlobs}
      metrics.reattach.push(round)
      t.diagnostic('Warm reattach ' + JSON.stringify(round))
      assert.equal(round.additionalBlobReads, 0)
      assert.equal(round.additionalCompressedReadBytes, 0)
      assert.equal(round.additionalUniqueBlobs, 0)
      assert.deepEqual([counts.kernels, counts.debuggerSpawns, counts.runtimeLoads], [1, 1, 1])
      await session.resume('continue')
      await runningFrame(expected)
    }
    await checkGuestFiles(initialPid)
    metrics.reattachMs = metrics.reattach[0].reattachMs
    phase = 'warm'
    const beforeRestart = snapshot()
    phaseStart = performance.now()
    await session.restart('entry')
    await atPrompt()
    metrics.warm = {ms: elapsed(), additionalCompressedReadBytes: counts.compressedReadBytes - beforeRestart.compressedReadBytes}
    assert.ok(phases.warm.some(x => x.stage === 'restart'))
    assert.equal(BigInt(state.address), entry)
    assert.equal(state.func, '_start')
    assert.equal(state.repeatCommand,'','a restarted target has no repeat command')
    assert.ok(Number(state.inferiorPid) > 0)
    assert.notEqual(state.inferiorPid, initialPid, 'A warm restart starts a fresh inferior')
    if (firstTracer !== null) assert.equal(await readTracerPid(state.inferiorPid), debuggerPid, '-S replaces only the target and keeps the same tracer')
    assert.equal(state.frameHex, null, 'A new inferior must not inherit the previous published frame')
    assert.equal(daemon.frameHex,'','The page must not label an older PID’s frame as the new daemon’s output')
    assert.deepEqual(daemon.paint?.stages??[],[], 'A fresh ELF at entry has executed no drawing code')
    assert.deepEqual(live(), defaults)
    assert.deepEqual(state.breakpoints, [])
    const stepStart = performance.now()
    await session.resume('stepi')
    await atPrompt()
    metrics.stepInstructionMs = Math.round(performance.now() - stepStart)
    assert.equal(BigInt(state.address), entry + 4n, 'First AArch64 instruction in this fixture falls through')
    for(const cmd of ['','si','']){
      const pc=state.address
      await session.command(cmd)
      await atPrompt()
      assert.notEqual(state.address,pc,'each toolbar or typed step can be repeated at the new prompt')
    }
    await session.command('break draw_title')
    assert.equal(state.repeatCommand,'')
    assert.ok(state.breakpoints.length)
    await session.command('set var page.title[0] = 88')
    assert.equal(live().title, 'Xuel Nova')
    // Run the guide's commands unchanged through the real CLI. Check the
    // entire object so an extra terminator can never affect the next field.
    for(const [field,input] of [['title','A'.repeat(32)],['title','🌙'.repeat(8)],
      ['cv_text','🌙'.repeat(1024)],['css','🌙'.repeat(2048)]]){
      const {offset,size}=siteFieldRange('page.'+field),bytes=Buffer.from(input)
      assert.equal(bytes.length,size)
      const expected=Buffer.from(state.livePageHex,'hex')
      bytes.copy(expected,offset)
      const {command,error}=textCommand(field,input)
      assert.equal(error,'')
      await session.command(command)
      assert.ok(state.livePageHex===expected.toString('hex'),'guide write must touch exactly page.'+field+'; '+state.log.slice(-4).map(line=>line.slice(-280)).join(' / '))
    }
    phase = 'warmPaused'
    phaseStart = performance.now()
    await session.restart('entry')
    await atPrompt()
    metrics.warmPausedMs = elapsed()
    assert.ok(phases.warmPaused.some(x => x.stage === 'restart'))
    assert.equal(state.func, '_start')
    assert.equal(BigInt(state.address), entry)
    assert.deepEqual(live(), defaults)
    assert.deepEqual(state.breakpoints, [])
    assert.deepEqual([counts.kernels, counts.debuggerSpawns, counts.runtimeLoads], [1, 1, 1], 'Both -S restarts reuse the open GDB, VM and loaded runtime')
    // A title without a NUL still occupies exactly 32 bytes in the real ELF.
    // Exercise an early NUL while retaining the remaining bytes in raw memory.
    const sample='0123456789ABCDEF'.repeat(2)
    const cut=16, prefix=sample.slice(0,cut)
    const rawTitle=hex=>Buffer.from(hex.slice(0,64),'hex')
    await session.command('set var page.title = title_sample')
    assert.equal(rawTitle(state.livePageHex).indexOf(0),-1)
    assert.deepEqual(live(),{...defaults,title:sample})
    await session.command('set var page.title['+cut+'] = 0')
    assert.equal(live().title,prefix)
    const withNul=rawTitle(state.livePageHex)
    const publishedPrefix=Buffer.alloc(32)
    publishedPrefix.write(prefix)
    assert.equal(withNul.indexOf(0),cut)
    assert.equal(withNul.subarray(cut+1).toString(),sample.slice(cut+1))
    assert.equal(state.livePageHex.slice(64),baselineHex.slice(64))
    const stages=['title','stars','hero','theme','cv',...Array.from({length:12},(_,i)=>'project'+i),'sky','about','journey','skills','contact','navigation','css']
    const checkpoints=[
      ['draw_title','draw_title',0],['paint_sky','paint_sky',1],
      ['draw_cv','draw_cv',4],['draw_project if index == 1','draw_project',6],
      ['draw_about','draw_about',18],['draw_skills','draw_skills',20],
    ]
    for(const [expr] of checkpoints)await session.command('tbreak '+expr)
    for(const [,func,count] of checkpoints){
      await session.resume('continue')
      await stop(s=>s?.status==='stopped' && !s.busy && s.func===func,'Reaching native breakpoint '+func)
      assert.equal(state.frameHex,null,'Do not confuse per-function writes with the final full frame')
      assert.deepEqual(daemon.paint?.stages??[],stages.slice(0,count),'Unexpected stage packets at '+func)
      if(count){
        const data=pageSnapshot(daemon.paint.hex)
        assert.equal(data.title,prefix)
        assert.deepEqual(rawTitle(daemon.paint.hex),publishedPrefix)
        if(count===1)assert.equal(data.stars,0,'The sky has not drawn the star count yet')
        if(count===6)assert.equal(data.projectName,defaults.projectName)
        if(count===18)assert.equal(data.about,'')
        if(count===20)assert.equal(data.about,defaults.about)
      }
    }
    await session.resume('continue')
    await runningFrame({...defaults,title:prefix})
    assert.equal(state.title,prefix,'Published title text must stop at the first NUL')
    assert.deepEqual(rawTitle(daemonFrame),publishedPrefix,'The native frame zero-fills bytes past the first NUL')
    await pauseSame(state.inferiorPid)
    assert.deepEqual(rawTitle(state.livePageHex),withNul,'The native draw must leave the source bytes after a NUL alone')
    await session.command('set var page.title['+cut+'] = '+sample.charCodeAt(cut))
    await session.resume('continue')
    await runningFrame({...defaults,title:sample})
    // The title, tint, star count and subtitle are public display data.
    // The default subtitle is terminated, so these fields give an independent
    // expected result without reading any more of the frame.
    const {offset:subStart,size:subSize}=siteFieldRange('page.subtitle')
    const headingBytes=Buffer.from(daemonFrame.slice(0,2*(subStart+subSize)),'hex')
    const headingEnd=headingBytes.indexOf(0)
    assert.ok(headingEnd>=subStart && headingEnd<subStart+subSize)
    assert.equal(state.title,headingBytes.toString('utf8',0,headingEnd))
    assert.ok(state.title.endsWith(defaults.subtitle))
    await checkGuestFiles(state.inferiorPid)
    assert.deepEqual(rawTitle(daemonFrame),Buffer.from(sample))
    assert.equal(daemonFrame.slice(64),baselineHex.slice(64),'Only the 32 title bytes in the raw frame should change')
    assert.equal(state.pluginStatus,'ready')
    assert.equal(prematureStop, undefined, 'Every stop including warm attach and -S must retain the Pwndbg prompt')
    assert.equal(pluginTransitions.filter(e=>e.status==='loading').length,1,'Warm reconnections and ELF restarts must not reload Pwndbg')
  } finally {
    metrics.pluginTransitions = pluginTransitions
    metrics.phases = phases
    metrics.final = snapshot()
    await session?.close()
    daemon?.close()
    life.abort()
    t.diagnostic('Pwndbg run ' + JSON.stringify(metrics))
    if (process.env.ZM_PWNDBG_METRICS) await writeFile(process.env.ZM_PWNDBG_METRICS, JSON.stringify(metrics, null, 2) + '\n')
  }
})
