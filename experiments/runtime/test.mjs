import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { createRequire } from 'node:module'
import { openLinux } from '../../src/lib/linuxLab.ts'

test('a dismissed lab cannot load a VM', async () => {
  await assert.rejects(openLinux(AbortSignal.abort(), () => { throw Error('loader invoked') }), { name: 'AbortError' })
})

test('boot errors are returned to the caller without simulated output', async () => {
  if (typeof WebAssembly.Suspending !== 'function') {
    await assert.rejects(openLinux(), /JSPI/)
    return
  }
  await assert.rejects(openLinux(undefined, async () => { throw Error('SDK unavailable') }), /SDK unavailable/)
})

test('adapter contract observes SIGSTOP, resumes with the chosen values and consumes split pipe records', async () => {
  if (typeof WebAssembly.Suspending !== 'function') return
  let processOut
  let resolveExit
  let stopped = 0
  let procReads = 0
  let resumeArgs
  const enc = new TextEncoder()
  const send = text => processOut.enqueue(enc.encode(text))
  const chunks = new ReadableStream({start(controller) { processOut = controller }})
  const child = {
    stdout: chunks, stderr: new ReadableStream({start(c) { c.close() }}), stdin: new WritableStream(),
    ended: new Promise(resolve => {resolveExit = resolve}), kill() {},
  }
  const ok = stdout => ({stdout, stderr: '', exitCode: 0})
  const vm = {
    stop() { stopped++ },
    async spawn(cmd, args, opts) {
      assert.equal(cmd, '/tmp/meteor')
      assert.deepEqual(args, [])
      assert.deepEqual(opts, {pty:false})
      send('BRE')
      send('AK 27 50 35 18 12\n')
      return child
    },
    async exec(cmd, args) {
      if (cmd === 'sh' && args.length === 2) return ok('')
      if (cmd === '/tmp/nova') return ok('test biography')
      if (cmd === 'cat') {
        assert.deepEqual(args, ['/proc/27/status'])
        return ok(++procReads === 1 ? 'State:\tR (running)\n' : 'State:\tT (stopped)\n')
      }
      assert.equal(cmd, 'sh')
      assert.match(args[1], /kill -CONT/)
      resumeArgs = args.slice(3)
      const output = Array.from({length:31}, (_, n) => 'FRAME ' + n*100 + ' ' + (500-n*17) + ' ' + (350+n*8) + '\n').join('') + 'END\n'
      send(output.slice(0,12))
      send(output.slice(12,185))
      send(output.slice(185))
      processOut.close()
      resolveExit({type:'exit',code:0})
      return ok('')
    },
  }
  const sdkFixture = {checkSupport: async () => ({ok:true, problems:[]}), createKernel: async options => {
    assert.equal(options.cpus, 1)
    assert.equal(options.net, undefined)
    assert.deepEqual(Object.keys(options.mounts['/site']), ['nova','meteor'])
    return vm
  }}
  const controller = new AbortController()
  const session = await openLinux(controller.signal, async () => [sdkFixture, new Uint8Array(), new Uint8Array()])
  assert.equal(await session.runNova(), 'test biography')
  assert.deepEqual(await session.breakMeteor(), {pid:27, x:50, y:35, vx:18, vy:12})
  assert.equal(procReads,2)
  await assert.rejects(session.continueMeteor(0,41), /速度/)
  const result = await session.continueMeteor(-17,8)
  assert.deepEqual(resumeArgs, ['-17','8','27'])
  assert.equal(result.frames.length,31)
  assert.deepEqual(result.frames[1], {t:0.1, x:48.3, y:35.8})
  assert.equal(result.frames.at(-1).t,3)
  controller.abort()
  session.close()
  assert.equal(stopped,1)
  await assert.rejects(session.runNova(), {name:'AbortError'})
})

// The release suite requires a real guest. An isolated unit-test run can still
// exercise error handling and the adapter when project dependencies are unavailable.
let sdk
let present = true
try { createRequire(import.meta.url).resolve('unkernel/node') } catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND' || process.env.REQUIRE_KERNEL === '1' ||
      process.env.npm_lifecycle_event === 'test:linux:required') throw error
  present = false
}
if (present) sdk = await import('unkernel/node')
test('run both guest programs on the real unkernel base image', { skip: !sdk }, async () => {
  const binaries = await Promise.all(['nova', 'meteor'].map(name => readFile(new URL('../../public/lab/' + name, import.meta.url))))
  const lab = await openLinux(undefined, async () => [sdk, ...binaries])
  try {
    assert.match(await lab.runNova(), /nova/i)
    const hit = await lab.breakMeteor()
    assert.ok(hit.pid > 1)
    assert.equal(hit.x, 50)
    assert.equal(hit.y, 35)
    await assert.rejects(lab.breakMeteor(), /运行/)
    await assert.rejects(lab.continueMeteor(41, 0), /速度/)
    const flight = await lab.continueMeteor(-17, 8)
    assert.equal(flight.frames.length, 31)
    assert.equal(flight.frames[0].t, 0)
    assert.equal(flight.frames.at(-1).t, 3)
    assert.ok(flight.frames[1].x < flight.frames[0].x)
    assert.ok(flight.frames[1].y > flight.frames[0].y)
    assert.ok((await lab.breakMeteor()).pid > 1)
  } finally { lab.close() }
})
