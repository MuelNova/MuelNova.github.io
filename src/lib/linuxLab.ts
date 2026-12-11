// The Vite build copies the pinned npm distribution without rewriting its sibling
// wasm and ESM URLs. Nothing in that distribution is requested until openLinux().
export const kernelAssets = '/lab/runtime/'

type KernelResult = { stdout: string; stderr: string; exitCode: number; signal?: string }
type PipeChild = {
  stdout: ReadableStream<Uint8Array>
  stderr: ReadableStream<Uint8Array>
  stdin: WritableStream<Uint8Array>
  ended: Promise<{ type: string; code?: number }>
  kill: (signal: string) => unknown
}
type VM = {
  stop: () => unknown
  exec: (command: string, args: string[]) => Promise<KernelResult>
  spawn: (command: string, args: string[], options: { pty: false }) => Promise<PipeChild>
}
type Sdk = {
  checkSupport: () => Promise<{ ok: boolean; problems: string[] }>
  createKernel: (options: {
    memoryMiB: number
    cpus: number
    mounts: Record<string, Record<string, Uint8Array>>
  }) => Promise<VM>
}
export type MeteorStop = { pid: number; vx: number; vy: number; x: number; y: number }
export type MeteorFlight = { vx: number; vy: number; x: number; y: number; frames: { x: number; y: number; t: number }[] }
export type LinuxLab = {
  runNova: () => Promise<string>
  breakMeteor: () => Promise<MeteorStop>
  continueMeteor: (vx: number, vy: number) => Promise<MeteorFlight>
  close: () => void
}

const ended = () => new DOMException('实验已关闭。', 'AbortError')

async function fetchELF(name: 'nova' | 'meteor', signal: AbortSignal) {
  const res = await fetch('/lab/' + name, { signal })
  if (!res.ok) throw new Error(`无法下载 ${name}（HTTP ${res.status}）。`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (bytes[0] !== 0x7f || bytes[1] !== 69 || bytes[2] !== 76 || bytes[3] !== 70)
    throw new Error(`收到的 ${name} 不是 ELF 文件。`)
  return bytes
}

// Both the abort handler and the timeout are removed on every success path.
function wait<T>(task: Promise<T>, signal: AbortSignal, ms: number, message: string): Promise<T> {
  if (signal.aborted) return Promise.reject(ended())
  return new Promise((resolve, reject) => {
    const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', abort) }
    const abort = () => { finish(); reject(ended()) }
    const timer = setTimeout(() => { finish(); reject(new Error(message)) }, ms)
    signal.addEventListener('abort', abort, { once: true })
    task.then(value => { finish(); resolve(value) }, error => { finish(); reject(error) })
  })
}

async function* outputLines(child: PipeChild) {
  const reader = child.stdout.getReader()
  const decoder = new TextDecoder()
  let tail = ''
  try {
    while (true) {
      const result = await reader.read()
      if (result.done) break
      tail += decoder.decode(result.value, { stream: true })
      let i: number
      while ((i = tail.indexOf('\n')) !== -1) {
        const line = tail.slice(0, i).trim()
        tail = tail.slice(i + 1)
        if (line) yield line
      }
      if (tail.length > 2048) throw new Error('流星程序返回了无效的记录。')
    }
    tail += decoder.decode()
    if (tail.trim()) yield tail.trim()
  } finally {
    reader.releaseLock()
  }
}

type RuntimeFiles = (signal: AbortSignal) => Promise<[Sdk, Uint8Array, Uint8Array]>

const loadBrowserRuntime: RuntimeFiles = async (signal) => {
  const status = await wait(fetch(kernelAssets + 'state.json', { signal, cache: 'no-cache' }).then(async r => {
    if (!r.ok) return false
    const manifest = await r.json().catch(() => null)
    return manifest?.available === true
  }), signal, 12_000, '读取 Linux 运行环境信息超时。')
  if (!status) throw new Error('这个站点版本没有打包 Linux 运行时。仍可检查和下载 ELF。')
  const sdkUrl = kernelAssets + 'web.mjs'
  return Promise.all([
    import(/* @vite-ignore */ sdkUrl) as Promise<Sdk>,
    fetchELF('nova', signal),
    fetchELF('meteor', signal),
  ])
}

export async function openLinux(external?: AbortSignal, load: RuntimeFiles = loadBrowserRuntime): Promise<LinuxLab> {
  if (external?.aborted) throw ended()
  if (typeof WebAssembly === 'undefined' || !('Suspending' in WebAssembly))
    throw new Error('此浏览器缺少 WebAssembly JSPI。可以继续查看或下载 ELF，或用支持 JSPI 的浏览器运行。')

  const life = new AbortController()
  const signal = life.signal
  let vm: VM | undefined
  let active: { child: PipeChild; lines: AsyncGenerator<string>; hit: MeteorStop } | undefined
  let busy = false
  const close = () => {
    if (signal.aborted) return
    life.abort()
    external?.removeEventListener('abort', close)
    active = undefined
    if (vm) { try { void Promise.resolve(vm.stop()).catch(() => {}) } catch { /* already stopped */ } }
    vm = undefined
  }
  external?.addEventListener('abort', close, { once: true })
  try {
    const [sdk, nova, meteor] = await wait(load(signal), signal, 60_000, '下载 Linux 实验文件超时，请重试。')
    const support = await sdk.checkSupport()
    if (!support.ok) throw new Error(support.problems.join('\n'))
    signal.throwIfAborted()
    // Inline, one CPU, no network, no persistent disk, no cross-origin isolation required.
    // The 9p plain-object files are read-only data. Copy them into the guest's
    // temporary filesystem before granting execute permission there.
    const boot = sdk.createKernel({ memoryMiB: 96, cpus: 1, mounts: { '/site': { nova, meteor } } })
      .then(kernel => {
        if (signal.aborted) { void Promise.resolve(kernel.stop()).catch(() => {}); throw ended() }
        return (vm = kernel)
      })
    const kernel = await wait(boot, signal, 60_000, 'Linux 启动超时，请重试。')
    const exec = async (cmd: string, args: string[]) => {
      signal.throwIfAborted()
      const res = await wait(kernel.exec(cmd, args), signal, 18_000, 'Linux 程序响应超时。')
      if (res.exitCode !== 0) throw new Error(res.stderr.trim() || `${cmd} 退出（${res.exitCode}）。`)
      return res.stdout
    }
    await exec('sh', ['-c', 'cp /site/nova /tmp/nova && cp /site/meteor /tmp/meteor && chmod 755 /tmp/nova /tmp/meteor'])
    return {
      close,
      runNova: () => exec('/tmp/nova', []),
      async breakMeteor() {
        if (busy || active) throw new Error('已有一个流星实验正在运行。')
        busy = true
        let child: PipeChild | undefined
        try {
          signal.throwIfAborted()
          child = await wait(kernel.spawn('/tmp/meteor', [], { pty: false }), signal, 12_000, '启动流星进程超时。')
          void child.ended.catch(() => {})
          void new Response(child.stderr).text().catch(() => {}) // keep both output pipes flowing
          void child.stdin.close().catch(() => {})
          const lines = outputLines(child)
          const first = (await wait(lines.next(), signal, 12_000, '未收到流星断点。')).value
          const hit = typeof first === 'string' && /^BREAK (\d+) (-?\d+) (-?\d+) (-?\d+) (-?\d+)$/.exec(first)
          if (!hit) throw new Error('流星进程未返回预期的断点记录。')
          const [, pid, x, y, vx, vy] = hit.map(Number)
          if (!Number.isSafeInteger(pid) || pid < 2) throw new Error('流星进程的 PID 无效。')
          // Observe the kernel's stopped state, including the short race between
          // the program writing BREAK and issuing SIGSTOP to itself.
          let stopped = false
          for (let n = 0; n < 20; n++) {
            const status = await exec('cat', [`/proc/${pid}/status`])
            if (/^State:\s+T\b/m.test(status)) { stopped = true; break }
            await new Promise(r => setTimeout(r, 15))
          }
          if (!stopped) throw new Error('内核尚未确认该进程暂停。')
          const state = { pid, x, y, vx, vy }
          active = { child, lines, hit: state }
          return state
        } catch (err) {
          if (child) { try { void Promise.resolve(child.kill('KILL')).catch(() => {}) } catch { /* exited */ } }
          throw err
        } finally { busy = false }
      },
      async continueMeteor(vx: number, vy: number) {
        if (!active || busy) throw new Error('请先捕获一颗流星。')
        if (![vx, vy].every(v => Number.isInteger(v) && Math.abs(v) <= 40))
          throw new Error('速度必须是 -40 到 40 之间的整数。')
        const { child, lines, hit } = active
        busy = true
        try {
          await exec('sh', ['-c', 'printf "%s %s\\n" "$1" "$2" > /tmp/zm-meteor.velocity && kill -CONT "$3"',
            'resume', String(vx), String(vy), String(hit.pid)])
          const frames: MeteorFlight['frames'] = []
          await wait((async () => {
            for await (const line of lines) {
              if (line === 'END') {
                if (frames.length !== 31) throw new Error('轨迹采样不完整。')
                return
              }
              const m = /^FRAME (\d+) (-?\d+) (-?\d+)$/.exec(line)
              if (!m || frames.length >= 31 || Number(m[1]) !== frames.length * 100)
                throw new Error('流星程序返回了无效的轨迹。')
              frames.push({ t: Number(m[1]) / 1000, x: Number(m[2]) / 10, y: Number(m[3]) / 10 })
            }
            throw new Error('流星进程提前退出。')
          })(), signal, 18_000, '等待流星轨迹超时。')
          const exit = await wait(child.ended, signal, 5000, '等待流星进程退出超时。')
          if (exit.type !== 'exit' || exit.code !== 0) throw new Error('流星进程未正常退出。')
          return { vx, vy, x: hit.x, y: hit.y, frames }
        } catch (err) {
          try { void Promise.resolve(child.kill('KILL')).catch(() => {}) } catch { /* exited */ }
          throw err
        } finally { active = undefined; busy = false }
      },
    }
  } catch (error) {
    close()
    throw error
  }
}
