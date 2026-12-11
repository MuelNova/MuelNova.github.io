import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import {checkTrace,initial,replayAction,viewOf} from '../src/debugger/replay.ts'

const [trace,elf]=await Promise.all([
  readFile(new URL('../public/lab/nova-trace.json',import.meta.url),'utf8').then(JSON.parse),
  readFile(new URL('../public/lab/nova',import.meta.url)),
])
const spec={trace,elf,href:'/lab/nova'}
test('rejects mismatched machine code or a stale output buffer',()=>{
  checkTrace(trace,elf)
  for(const offset of [0xb4,0xd0]){
    const corrupted=Buffer.from(elf);corrupted[offset]^=1
    assert.throws(()=>checkTrace(trace,corrupted),/does not match/)
  }
})
test('run to a later breakpoint even if it crosses write and resets x0',()=>{
  const stop=replayAction(trace,initial(trace),'continue',[0x4000c8])
  assert.equal(stop.frame.pc,'0x4000c8')
  assert.equal(stop.frame.registers.x0,'0x0')
  assert.equal(stop.reason,'Breakpoint')
  assert.equal(stop.stdout,trace.stdout)
  const end=replayAction(trace,stop,'continue',[0x4000c8])
  assert.equal(end.exitCode,0)
  assert.equal(viewOf(spec,end).registers.length,0)
  assert.equal(viewOf(spec,end).pc,null)
})
