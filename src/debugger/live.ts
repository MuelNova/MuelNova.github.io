// A private Linux VM for this one portfolio ELF. Every displayed live frame is
// a reply from the stopped child. No recorded frame is consulted here.
export type LiveFrame = {
  pc: string
  instruction: string
  bytes: string
  registers: Record<string, string>
  stack: {address: string; value: string}[]
  stdout: string
}
export type LiveExit = {exited: true; exitCode: number; stdout: string}
export type LiveDebugger = {
  elf: Uint8Array
  initial: LiveFrame
  step(): Promise<LiveFrame | LiveExit>
  close(): void
}
import { bounded, getLiveAvailability, shut, type SDK, type VM } from '../lib/guestRuntime.ts'
export { getLiveAvailability } from '../lib/guestRuntime.ts'
type Assets = {sdk: SDK; nova: Uint8Array; observer: Uint8Array}

async function loadAssets(signal: AbortSignal): Promise<Assets> {
  const status = await getLiveAvailability(signal)
  if (!status.available) throw Error(status.reason)
  const get = async (name: string) => {
    const res = await fetch('/lab/' + name, {signal})
    if (!res.ok) throw Error(`Could not load ${name} (HTTP ${res.status}).`)
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (bytes.length < 64 || bytes[0] !== 0x7f || bytes[1] !== 69 || bytes[2] !== 76 || bytes[3] !== 70)
      throw Error(`Invalid ELF file (${name}).`)
    return bytes
  }
  const url = '/lab/runtime/web.mjs'
  const [sdk, nova, observer] = await Promise.all([
    import(/* @vite-ignore */ url) as Promise<SDK>, get('nova'), get('nova-observer'),
  ])
  return {sdk, nova, observer}
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
const hex = (v: unknown): v is string => typeof v === 'string' && /^0x[\da-f]{1,16}$/i.test(v)
function parseReply(line: string, index: number): LiveFrame | LiveExit {
  const v: unknown = JSON.parse(line)
  if (isObject(v)) {
    if (typeof v.error === 'string') throw Error(`Step failed (${v.error.slice(0, 220)}).`)
    if (index === 8 && v.exited === true && v.exitCode === 0 && typeof v.stdout === 'string')
      return {exited: true, exitCode: v.exitCode, stdout: v.stdout}
    const f = v.frame
    if (index < 8 && isObject(f) && f.pc === '0x' + (0x4000b0 + index * 4).toString(16) &&
        typeof f.instruction === 'string' && typeof f.bytes === 'string' && /^[a-f\d]{8}$/.test(f.bytes) &&
        typeof f.stdout === 'string' && isObject(f.registers) && f.pc === f.registers.pc && hex(f.registers.sp) &&
        hex(f.registers.pstate) && Array.isArray(f.stack) && f.stack.length === 4 &&
        f.stack.every(s => isObject(s) && hex(s.address) && hex(s.value))) {
      const registers = f.registers
      if (Array.from({length: 31}, (_, i) => registers['x' + i]).every(hex)) return f as LiveFrame
    }
  }
  throw Error('Frame does not match this ELF.')
}

export async function openLiveDebugger(external?: AbortSignal, load = loadAssets): Promise<LiveDebugger> {
  external?.throwIfAborted()
  const life = new AbortController()
  const signal = life.signal
  let vm: VM | undefined
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  let writer: WritableStreamDefaultWriter<Uint8Array> | undefined
  const close = () => {
    if (signal.aborted) return
    life.abort()
    external?.removeEventListener('abort', close)
    if (reader) void reader.cancel().catch(() => {})
    if (writer) void writer.abort().catch(() => {})
    if (vm) shut(vm)
  }
  external?.addEventListener('abort', close, {once: true})
  try {
    const {sdk, nova, observer} = await bounded(load(signal), signal, 90_000, 'Download timed out.')
    const support = await bounded(sdk.checkSupport(), signal, 10_000, 'Runtime check timed out.')
    if (!support.ok) throw Error(support.problems.join('\n') || 'This device cannot run unkernel.')
    const boot = sdk.createKernel({memoryMiB: 128, cpus: 1, mounts: {'/assets': {nova, observer}}}).then(kernel => {
      if (signal.aborted) { shut(kernel); signal.throwIfAborted() }
      return (vm = kernel)
    })
    const kernel = await bounded(boot, signal, 60_000, 'Linux boot timed out.')
    const prepared = await bounded(kernel.exec('sh', ['-c',
      'cp /assets/nova /tmp/nova && cp /assets/observer /tmp/nova-observer && chmod 755 /tmp/nova /tmp/nova-observer',
    ]), signal, 20_000, 'Debugger setup timed out.')
    if (prepared.exitCode !== 0) throw Error(prepared.stderr.trim() || 'Could not prepare the ELF.')
    const child = await bounded(kernel.spawn('/tmp/nova-observer', [], {pty: false}), signal, 20_000, 'Debugger startup timed out.')
    void child.ended.catch(() => {})
    const diagnostic = new Response(child.stderr).text().catch(() => '')
    writer = child.stdin.getWriter()
    reader = child.stdout.getReader()
    const decoder = new TextDecoder()
    let tail = ''
    let index = 0
    let stepping = false
    const next = async (): Promise<LiveFrame | LiveExit> => {
      for (;;) {
        const end = tail.indexOf('\n')
        if (end >= 0) {
          if (end > 8192) throw Error('Frame too large.')
          const line = tail.slice(0, end)
          tail = tail.slice(end + 1)
          return parseReply(line, index++)
        }
        if (tail.length > 8192) throw Error('Frame too large.')
        const {done, value} = await reader!.read()
        if (done) {
          const detail = (await diagnostic).trim().slice(0, 200)
          throw Error('No frame received.' + (detail ? '\n' + detail : ''))
        }
        tail += decoder.decode(value, {stream: true})
      }
    }
    const initial = await bounded(next(), signal, 25_000, 'First stop timed out.')
    if ('exited' in initial) throw Error('Debugger exited early.')
    return {elf: nova, initial, close, async step() {
      signal.throwIfAborted()
      if (stepping) throw Error('Step in progress.')
      stepping = true
      try {
        const reply = await bounded((async () => {
          await writer!.write(Uint8Array.of(115)) // the only command accepted by the observer
          return next()
        })(), signal, 12_000, 'Step timed out.')
        if ('exited' in reply) {
          const result = await bounded(child.ended, signal, 6000, 'Debugger exit timed out.')
          if (result.type !== 'exit' || result.code !== 0) throw Error('Debugger exited unexpectedly.')
          close()
        }
        return reply
      } catch (error) { close(); throw error } finally { stepping = false }
    }}
  } catch (error) { close(); throw error }
}
