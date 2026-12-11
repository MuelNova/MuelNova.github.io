import { bounded, getLiveAvailability, shut, type SDK, type VM } from '../lib/guestRuntime.ts'

export type Frame = {stage: 0 | 1 | 2; address: bigint; hex: string}
export type BootSession = {initial: Frame; run(command: 'read' | 'write' | 'step' | 'continue', hex?: string): Promise<Frame>; close(): void}
export const validHex = (value: string) => /^[0-9a-f]{72}$/.test(value)
export function decodePage(hex: string) {
  if (!validHex(hex)) throw Error('Invalid memory.')
  const bytes = Uint8Array.from(hex.match(/../g)!, pair => parseInt(pair, 16))
  const title = bytes.subarray(0, 32)
  const end = title.indexOf(0)
  return {title: new TextDecoder().decode(end < 0 ? title : title.subarray(0, end)), tint: '#' + hex.slice(64, 70), dust: bytes[35]}
}
export function encodeTitle(text: string) {
  const bytes = new Uint8Array(32)
  new TextEncoder().encodeInto(text, bytes)
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}
async function assets(signal: AbortSignal) {
  const state = await getLiveAvailability(signal)
  if (!state.available) throw Error(state.reason)
  const url = '/lab/runtime/web.mjs'
  const [sdk, elf] = await Promise.all([
    import(/* @vite-ignore */ url) as Promise<SDK>,
    fetch('/lab/home-boot', {signal}).then(async res => {
      if (!res.ok) throw Error('Could not load the page ELF.')
      const bytes = new Uint8Array(await res.arrayBuffer())
      if (bytes.length < 64 || bytes[0] !== 127 || bytes[1] !== 69 || bytes[2] !== 76 || bytes[3] !== 70) throw Error('Invalid page ELF.')
      return bytes
    }),
  ])
  return {sdk, elf}
}

export async function openHomeBoot(external: AbortSignal, load = assets): Promise<BootSession> {
  external.throwIfAborted()
  const life = new AbortController(), signal = life.signal
  let vm: VM | undefined, reader: ReadableStreamDefaultReader<Uint8Array> | undefined, writer: WritableStreamDefaultWriter<Uint8Array> | undefined
  function close() {
    if (signal.aborted) return
    life.abort()
    external.removeEventListener('abort',close)
    void reader?.cancel().catch(() => {})
    void writer?.abort().catch(() => {})
    if (vm) shut(vm)
  }
  external.addEventListener('abort', close, {once:true})
  const wait = <T,>(p: Promise<T>, ms = 15_000) => bounded(p, signal, ms, 'Linux timed out.')
  try {
    const {sdk, elf} = await wait(load(signal), 90_000)
    const support = await wait(sdk.checkSupport())
    if (!support.ok) throw Error('This browser cannot run Linux.')
    const kernel = await wait(sdk.createKernel({cpus:1,memoryMiB:128,mounts:{'/assets':{'home-boot':elf}}}).then(k => {
      if (signal.aborted) {shut(k); signal.throwIfAborted()}
      return vm = k
    }),60_000)
    const setup = await wait(kernel.exec('sh',['-c','cp /assets/home-boot /tmp/home-boot && chmod 755 /tmp/home-boot']))
    if (setup.exitCode !== 0) throw Error('Could not start the page ELF.')
    const child = await wait(kernel.spawn('/tmp/home-boot',[],{pty:false}))
    void child.ended.catch(() => {})
    void child.stderr.pipeTo(new WritableStream()).catch(() => {})
    reader = child.stdout.getReader()
    writer = child.stdin.getWriter()
    const decoder = new TextDecoder()
    let tail = ''
    async function receive(kind: string, stage: Frame['stage']): Promise<Frame> {
      while (!tail.includes('\n')) {
        if (tail.length > 128) throw Error('Invalid memory reply.')
        const {done,value} = await reader!.read()
        if (done) throw Error('Linux stopped before replying.')
        tail += decoder.decode(value,{stream:true})
      }
      const end = tail.indexOf('\n'), line = tail.slice(0,end)
      tail = tail.slice(end+1)
      const m = /^([BMD])([012]) ([a-f0-9]{16}) ([a-f0-9]{72})$/.exec(line)
      if (!m || m[1] !== kind || Number(m[2]) !== stage) throw Error('Unexpected memory reply.')
      return {stage,address:BigInt('0x'+m[3]),hex:m[4]}
    }
    const initial = await wait(receive('B',0))
    let frame = initial, busy = false
    return {initial,close,async run(cmd,hex) {
      signal.throwIfAborted()
      if (busy) throw Error('Page is busy.')
      if (cmd === 'write' && (!hex || !validHex(hex) || (frame.stage===1 && frame.hex.slice(0,64)!==hex.slice(0,64)))) throw Error('Invalid write.')
      busy = true
      try {
        const op = {read:'r',write:'w',step:'s',continue:'c'}[cmd]
        const stage = (cmd === 'continue' ? 2 : cmd === 'step' ? frame.stage+1 : frame.stage) as Frame['stage']
        const result = await wait((async () => {
          await writer!.write(new TextEncoder().encode(op+(cmd==='write'?hex:'')+'\n'))
          return receive(stage===2?'D':cmd==='step'?'B':'M',stage)
        })())
        if (result.address!==initial.address || (cmd==='write' && result.hex!==hex)) throw Error('Memory readback failed.')
        if (stage===2) {
          const exit = await wait(child.ended)
          if (exit.type!=='exit' || exit.code!==0) throw Error('Page exited early.')
          close()
        }
        return frame=result
      } catch(error) {close();throw error} finally {busy=false}
    }}
  } catch(error) {close();throw error}
}
