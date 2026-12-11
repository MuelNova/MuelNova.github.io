import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as tick} from 'node:timers/promises'
import {debuggerCommand} from '../src/homeboot/debuggerCommand.ts'
import {createShellController} from '../src/homeboot/shellController.ts'

function fixture(){
  const guest=new AbortController(), hosts=[],modes=[],input=[]
  const ctrl=createShellController(async()=>({signal:guest.signal}),async(_,signal,events)=>{
    const proc={signal,events,closed:0,interrupts:0};hosts.push(proc)
    events.output('$ ');events.ready()
    return {async send(raw){input.push(raw)},close(){proc.closed++},interrupt(){proc.interrupts++}}
  },mode=>modes.push(mode))
  return {guest,hosts,modes,input,ctrl}
}
test('shell dispatches only standalone debugger at a real primary prompt, including after interrupt',async()=>{
  const {ctrl,hosts,modes,input}=fixture()
  try{
    ctrl.start();await tick()
    const p=hosts[0];assert.equal(ctrl.getSnapshot().status,'ready')
    await ctrl.run('debugger')
    assert.equal(ctrl.getSnapshot().status,'busy')
    assert.deepEqual(ctrl.getSnapshot().log,['$ debugger'])
    p.events.output('\r\n$ ');p.events.ready()
    await ctrl.run(' debugger  -S ')
    assert.deepEqual(ctrl.getSnapshot().log,['$ debugger','$  debugger  -S '])
    p.events.output('\r\n$ ');p.events.ready()
    assert.deepEqual(modes,['attach','entry'])
    await ctrl.run('read -r line');assert.equal(ctrl.getSnapshot().status,'busy')
    p.events.output('enter data> ')
    await ctrl.run('debugger -S');await ctrl.run('');await ctrl.run('  padded  ')
    assert.deepEqual(input,['','','read -r line','debugger -S','','  padded  '])
    assert.deepEqual(modes,['attach','entry'])
    ctrl.interrupt();assert.equal(p.interrupts,1)
    p.events.output('\r\n$ ');p.events.ready()
    await ctrl.run('echo debugger');assert.equal(input.at(-1),'echo debugger')
    p.events.ready();assert.deepEqual(ctrl.getSnapshot().log,['$ debugger','$  debugger  -S ','$ enter data> ','$ '])
  }finally{ctrl.stop()}
})
test('site shell caps output and ignores stale callbacks after a clean restart',async()=>{
  const {ctrl,hosts,guest}=fixture()
  ctrl.start();await tick()
  const a=hosts[0]
  a.events.output('record\n'.repeat(8000));a.events.output('tail');a.events.ready()
  assert.equal(ctrl.getSnapshot().log.length,350);assert.equal(ctrl.getSnapshot().log.at(-1),'tail')
  a.events.ended();assert.equal(ctrl.getSnapshot().error,'Shell exited.')
  ctrl.start();await tick()
  a.events.output('old');a.events.ready();a.events.ended(Error('Stale'))
  assert.deepEqual(ctrl.getSnapshot(),{status:'ready',log:['$ '],error:''})
  guest.abort();assert.equal(ctrl.getSnapshot().error,'Linux stopped.')
  assert.equal(hosts[1].closed,1);ctrl.stop()
})

test('only a complete site command is consumed by the debugger bridge',()=>{
  assert.equal(debuggerCommand(' debugger \t-S '),'entry')
  assert.equal(debuggerCommand('debugger'),'attach')
  for(const s of ['echo debugger','debugger; pwd','debugger | cat','debugger --help','debugger -s','debugger\n-S','debugger\n','debugger\0'])assert.equal(debuggerCommand(s),null,s)
})
