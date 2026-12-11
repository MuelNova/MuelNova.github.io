// Static labels for the instruction subset in experiments/nova/nova.s.
// All addresses, operands, instruction bytes and displayed data come from the mounted ELF.
import type { Context, Stop } from './replay.ts'

const hex = (value: number) => '0x' + value.toString(16)
const invalid = () => { throw new Error('Invalid ./nova ELF layout.') }
type Section = {address: number; offset: number; length: number}
type Instruction = {address: number; mnemonic: string; operands: string; bytes: string; symbol?: string}
export type ElfLayout = {instructions: Instruction[]; write: number; rodata: Section; elf: Uint8Array}

function decode(word: number, address: number): [string,string] {
  if (((word & 0xff800000) >>> 0) === 0xd2800000) {
    const immediate = (word >>> 5 & 0xffff) * 2 ** ((word >>> 21 & 3) * 16)
    return ['mov', 'x' + (word & 31) + ', #' + immediate]
  }
  if (((word & 0x9f000000) >>> 0) === 0x10000000) {
    const imm21 = (word >>> 5 & 0x7ffff) * 4 + (word >>> 29 & 3)
    return ['adr', 'x' + (word & 31) + ', ' + hex(address + ((imm21 << 11) >> 11))]
  }
  if (((word & 0xffe0001f) >>> 0) === 0xd4000001) return ['svc', '#' + (word >>> 5 & 0xffff)]
  throw new Error('Unexpected instruction in ./nova.')
}

export function readElfLayout(elf: Uint8Array): ElfLayout {
  const dv = new DataView(elf.buffer,elf.byteOffset,elf.byteLength)
  if (elf.length < 64 || dv.getUint32(0) !== 0x7f454c46 || elf[4] !== 2 || elf[5] !== 1 || dv.getUint16(18,true) !== 183) invalid()
  const u64 = (p:number) => Number(dv.getBigUint64(p,true))
  const entry=u64(24), headers=u64(40), stride=dv.getUint16(58,true), count=dv.getUint16(60,true), namesIndex=dv.getUint16(62,true)
  if (!count || namesIndex >= count || stride < 64 || headers + stride*count > elf.length) invalid()
  const section = (p:number):Section => {
    const offset=u64(p+24), length=u64(p+32)
    if (offset+length > elf.length) invalid()
    return {address:u64(p+16),offset,length}
  }
  const names=section(headers+stride*namesIndex)
  const strings=elf.subarray(names.offset, names.offset+names.length)
  const byName=new Map<string,Section>()
  for(let i=0;i<count;i++){
    const p=headers+stride*i, start=dv.getUint32(p,true), end=strings.indexOf(0,start)
    if (end < start) invalid()
    const name=new TextDecoder().decode(strings.subarray(start,end))
    if(name==='.text' || name==='.rodata') byName.set(name,section(p))
  }
  const text=byName.get('.text'),rodata=byName.get('.rodata')
  if (!text || !rodata || text.address!==entry || !text.length || text.length%4) return invalid()
  const instructions:Instruction[]=[]
  for(let delta=0;delta<text.length;delta+=4){
    const address=text.address+delta, offset=text.offset+delta
    const [mnemonic,operands]=decode(dv.getUint32(offset,true),address)
    const bytes=[...elf.subarray(offset,offset+4)].map(b=>b.toString(16).padStart(2,'0')).join(' ')
    instructions.push({address,mnemonic,operands,bytes,symbol:delta===0?'_start':undefined})
  }
  // ./nova loads the Linux AArch64 write syscall number into x8 immediately before svc.
  const write= instructions.find((row,i)=>row.mnemonic==='svc' && instructions[i-1]?.operands==='x8, #64')?.address
  if (write===undefined) return invalid()
  return {elf,instructions,write,rodata}
}

export function instructionIndex(layout:ElfLayout, frame:Stop) {
  const index=layout.instructions.findIndex(i=>i.address===Number(frame.pc))
  if(index<0 || layout.instructions[index].bytes.replaceAll(' ','')!==frame.bytes) throw Error('The stopped instruction differs from the ELF.')
  return index
}

export function viewFromElf(layout:ElfLayout, ctx:Context) {
  const {frame}=ctx, at=frame.registers, {instructions,rodata}=layout
  const notes:Record<string,string>={}
  const pointer=Number(at.x1)-rodata.address
  if(pointer>=0 && pointer<rodata.length){
    const data=layout.elf.subarray(rodata.offset+pointer,rodata.offset+Math.min(rodata.length,pointer+80))
    notes.x1='→ "'+new TextDecoder().decode(data).split('\n')[0]+'"'
  }
  if (Number(at.x8)===64) notes.x8='SYS_write'
  if (Number(at.x8)===93) notes.x8='SYS_exit'
  if (Number(frame.pc)===layout.write && Number(at.x0)===1) notes.x0='stdout'
  if (Number(frame.pc)===layout.write+4) notes.x0='bytes written'
  if (Number(at.x2)>0) notes.x2=Number(at.x2)+' bytes'
  return {
    instructions, registers: ctx.exited?[]:['pc','sp',...Array.from({length:31},(_,i)=>'x'+i),'pstate'].map(name=>({
      name,value:at[name],annotation:notes[name],changed:!!ctx.previous && ctx.previous.registers[name]!==at[name],
    })),
    stack:ctx.exited?[]:frame.stack.map((row,i)=>({...row,annotation:i===0?'argc':i===1?'argv[0]':BigInt(row.value)===0n?'NULL':undefined})),
    pc:ctx.exited?null:Number(frame.pc), position:Math.min(ctx.index+1,instructions.length), total:instructions.length,
    reason:ctx.reason,command:ctx.command,exitCode:ctx.exitCode,stdout:ctx.stdout,status:ctx.exited?'exited' as const:'paused' as const,
  }
}
