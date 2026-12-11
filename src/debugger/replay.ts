import { readElfLayout, viewFromElf } from './elfLayout.ts'

// A view of the eight stops in the shipped ./nova, including its observed write.
export type Stop = {
  pc: string; instruction: string; bytes: string; registers: Record<string, string>
  stack: { address: string; value: string }[]; stdout: string
}
export type Trace = {version: number; arch: string; elfSha256: string; source: string; frames: Stop[]; exitCode: number; stdout: string}
export type Specimen = {trace: Trace; elf: Uint8Array; href: string}
export type Context = {frame: Stop; previous?: Stop; index: number; exited: boolean; stdout: string; exitCode?: number; reason: string; command: string}
export const WRITE = 4
export const ENTRY = 0x4000b0
export const addr = (value: number) => '0x' + value.toString(16)

export function checkTrace(trace: Trace, elf: Uint8Array) {
  const invalid = () => { throw new Error('The trace does not match this ELF.') }
  if (elf.length < 208 || elf[0] !== 127 || String.fromCharCode(...elf.slice(1, 4)) !== 'ELF' ||
      trace.version !== 1 || trace.arch !== 'aarch64' || trace.frames.length !== 8 ||
      !/^[\da-f]{64}$/.test(trace.elfSha256)) invalid()
  trace.frames.forEach((f, i) => {
    const offset = Number(f.pc) - 0x400000
    if (Number(f.pc) !== ENTRY + 4*i || f.pc !== f.registers.pc || !f.stack?.length ||
        !f.instruction || f.bytes !== [...elf.slice(offset, offset+4)].map(b=>b.toString(16).padStart(2,'0')).join('')) invalid()
  })
  const write = trace.frames[WRITE]
  const offset = Number(write.registers.x1) - 0x400000, length = Number(write.registers.x2)
  if (offset < 0 || offset + length > elf.length || write.stdout !== '' ||
      new TextDecoder().decode(elf.slice(offset,offset+length)) !== trace.stdout ||
      trace.frames[WRITE+1].stdout !== trace.stdout || trace.exitCode !== 0) invalid()
}

export function paused(trace: Trace, index: number, reason: string, command: string, previous?: Stop): Context {
  const frame = trace.frames[index]
  return {frame, index, exited:false, stdout:frame.stdout, previous, reason, command}
}
export function initial(trace: Trace) {
  return paused(trace, WRITE, 'Breakpoint', 'break *'+trace.frames[WRITE].pc)
}
export function stopReason(previous: Stop, next: Stop, hit: boolean) {
  if (hit) return 'Breakpoint'
  if (!previous.stdout && next.stdout) return 'write → '+new TextEncoder().encode(next.stdout).length
  return 'Step'
}
export function replayAction(trace: Trace, ctx: Context, action: 'step'|'next'|'continue'|'restart', points: readonly number[]): Context {
  if (action === 'restart') return paused(trace,0,'Entry','starti')
  if (ctx.exited) return ctx
  const index = action === 'continue' ? trace.frames.findIndex((f,i)=> i > ctx.index && points.includes(Number(f.pc))) : ctx.index+1
  const command = action === 'continue' ? 'continue' : 'si'
  if (index < 0 || index >= trace.frames.length) return { ...ctx, previous:undefined, frame:trace.frames.at(-1)!, index:trace.frames.length, exited:true, stdout:trace.stdout, exitCode:trace.exitCode, command, reason:'Exited' }
  return paused(trace,index,stopReason(ctx.frame,trace.frames[index],action==='continue'),command,ctx.frame)
}
export function viewOf({elf}: Specimen, ctx: Context) {
  return viewFromElf(readElfLayout(elf),ctx)
}
