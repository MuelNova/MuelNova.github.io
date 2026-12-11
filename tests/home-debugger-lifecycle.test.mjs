import assert from 'node:assert/strict'
import test from 'node:test'
import {createHomeDebuggerLifecycle} from '../src/homeboot/homeDebuggerLifecycle.ts'
import {emptyGdbState} from '../src/homeboot/gdbTypes.ts'

const deferred=()=>{
  let resolve, reject
  const promise=new Promise((yes,no)=>{resolve=yes;reject=no})
  return {promise,resolve,reject}
}
const tick=()=>new Promise(resolve=>setImmediate(resolve))
const stop=(extra={})=>({...emptyGdbState(),status:'stopped',busy:false,...extra})
const exit=()=>({...emptyGdbState(),status:'exited',busy:false,frameHex:'4e'.padEnd(72,'0')})

function fixture() {
  let page=null, begin=0
  const guests=[],errors=[],states=[],begins=[]
  const boot=createHomeDebuggerLifecycle((signal,update,_loader,mode,standby=false)=>{
    const opening=deferred()
    const guest={signal,update,opening,mode,standby,locations:[],closed:0,restarts:0,detached:0,close(){this.closed++},async detach(){this.detached++},async restart(location){this.locations.push(location);this.restarts++;update(stop({startAt:location}))}}
    guests.push(guest)
    return opening.promise.then(()=>guest)
  },{
    begin(mode,warm){page=null;begin++;begins.push([mode,warm])},
    update(s){states.push(s);if(s.frameHex)page=s.frameHex},
    error:e=>errors.push(e.message),
  })
  async function ready(){
    const task=boot.restart()
    await tick()
    const guest=guests.at(-1)
    guest.update(stop());guest.opening.resolve();await task
    return guest
  }
  return {boot,guests,errors,states,ready,begins,get begin(){return begin},get page(){return page}}
}

test('double-clicks share one cold boot and one warm restart; old output is cleared', async()=>{
  const f=fixture(), a=f.boot.restart()
  assert.equal(a,f.boot.restart())
  await tick()
  const [g]=f.guests;g.update(stop());g.opening.resolve();await a
  g.update(exit())
  assert.ok(f.page)
  const b=f.boot.restart();assert.equal(f.page,null)
  assert.equal(b,f.boot.restart());await b
  assert.equal(f.guests.length,1);assert.equal(g.restarts,1);assert.equal(f.begin,2)
  assert.equal(f.states.at(-1).status,'stopped')
})

test('a warm restart waits for the accepted command and suppresses its late exit frame',async()=>{
  const f=fixture(),g=await f.ready(), gate=deferred()
  const action=f.boot.run(async()=>{await gate.promise;g.update(exit())})
  await tick()
  const reset=f.boot.restart()
  await f.boot.run(()=>assert.fail('command accepted during restart'))
  assert.equal(g.restarts,0)
  gate.resolve();await Promise.all([action,reset])
  assert.equal(g.restarts,1);assert.equal(f.page,null)
  assert.ok(f.states.every(s=>s.status!=='exited'))
})

test('Strict Mode cleanup, close and reopen abort old sessions and discard late completions',async()=>{
  const f=fixture()
  f.boot.release();f.boot.release()
  const first=f.boot.restart();await tick()
  const [old]=f.guests
  f.boot.release()
  assert.ok(old.signal.aborted)
  const fresh=await f.ready()
  old.update(exit());old.opening.resolve();await first
  assert.equal(old.closed,1);assert.equal(f.page,null)
  assert.ok(!fresh.signal.aborted)
  f.boot.release();f.boot.release()
  assert.equal(fresh.closed,1);assert.ok(fresh.signal.aborted)
})

test('failed warm restart releases the guest; an explicit retry can cold boot',async()=>{
  const f=fixture(),g=await f.ready()
  g.restart=async()=>{throw Error('Pwndbg exited')}
  await f.boot.restart()
  assert.equal(g.closed,1);assert.equal(g.signal.aborted,true)
  assert.deepEqual(f.errors,['Pwndbg exited'])
  assert.equal(f.guests.length,1)
  await f.ready();assert.equal(f.guests.length,2)
})

test('detaching parks the same debugger and keeps idle callbacks away from the page until real reattach',async()=>{
  const f=fixture(),g=await f.ready()
  await f.boot.detach();assert.equal(g.detached,1)
  for(let i=0;i<3;i++){
    g.update(exit());assert.equal(f.page,null)
    await f.boot.run(async()=>assert.fail('idle debugger accepted an action'))
    const a=f.boot.restart(i===1?'entry':'attach');assert.equal(a,f.boot.restart())
    await a;assert.equal(g.restarts,i+1);assert.equal(f.guests.length,1)
    const d=f.boot.detach();assert.equal(d,f.boot.detach());await d
  }
  assert.equal(g.closed,0);assert.equal(g.signal.aborted,false)
  assert.deepEqual(f.begins,[['attach',false],['attach',true],['entry',true],['attach',true]])
  f.boot.release();assert.equal(g.closed,1);assert.ok(g.signal.aborted)
})

test('an old command rejecting after close cannot overwrite the next session',async()=>{
  const f=fixture();await f.ready()
  const gate=deferred()
  const action=f.boot.run(()=>gate.promise)
  await tick();f.boot.release()
  const fresh=await f.ready()
  gate.reject(Error('old reply'));await action
  assert.deepEqual(f.errors,[]);assert.equal(fresh.signal.aborted,false)
})

test('rejected field writes surface to their current editor while the session remains usable',async()=>{
  const f=fixture(),g=await f.ready()
  await assert.rejects(f.boot.run(async()=>{throw Error('Readback mismatch')},true),/Readback mismatch/)
  await f.boot.run(async guest=>assert.equal(guest,g))
  assert.deepEqual(f.errors,[]);assert.equal(g.closed,0)
  const gate=deferred(),action=f.boot.run(()=>gate.promise,true)
  await assert.rejects(f.boot.run(async()=>assert.fail('busy write'),true),/Wait for the debugger/)
  await tick()
  const restarted=f.boot.restart()
  gate.reject(Error('old write'))
  await Promise.all([action,restarted])
  assert.equal(g.restarts,1);assert.equal(g.closed,0);assert.deepEqual(f.errors,[])
})

test('pause can interrupt a running target even while a prior resume is awaiting acknowledgement',async()=>{
  const f=fixture(),g=await f.ready(),ack=deferred(),stop=deferred()
  let interrupts=0
  const run=f.boot.run(async()=>{g.update({...emptyGdbState(),status:'running'});await ack.promise})
  g.pause=async()=>{interrupts++;await stop.promise;g.update({...emptyGdbState(),status:'stopped'})}
  await tick()
  const pausing=f.boot.pause()
  assert.equal(f.boot.pause(),pausing)
  await tick();assert.equal(interrupts,1)
  stop.resolve();await pausing
  ack.resolve();await run;assert.equal(f.states.at(-1).status,'stopped')
})

test('cold and warm restart pass through the requested breakpoint',async()=>{
  const locations=[]
  const lifecycle=createHomeDebuggerLifecycle(async(_signal,update,_loader,location)=>{
    locations.push(location);update(stop());return {close(){},restart:async value=>{locations.push(value);update(stop())}}
  },{update(){},begin(){},error:assert.fail,})
  await lifecycle.restart();await lifecycle.restart('entry');lifecycle.release();await lifecycle.restart('entry')
  assert.deepEqual(locations,['attach','entry','entry']);lifecycle.release()
})

test('rapid detach and open serializes true detach, then true reattach on the same client',async()=>{
  const f=fixture(),g=await f.ready(),gate=deferred()
  const calls=[]
  g.detach=async()=>{calls.push('detach');await gate.promise;calls.push('detached')}
  g.restart=async(mode)=>{calls.push(mode);g.update(stop())}
  const closing=f.boot.detach();const opening=f.boot.restart()
  await tick();assert.deepEqual(calls,['detach'])
  g.update(exit());assert.equal(f.page,null)
  gate.resolve();await Promise.all([closing,opening])
  assert.deepEqual(calls,['detach','detached','attach']);assert.equal(g.closed,0);assert.ok(!g.signal.aborted)
  assert.equal(f.guests.length,1);f.boot.release()
})
test('cancelling before the open microtask cannot deadlock the next attach',async()=>{
  const f=fixture(),opening=f.boot.restart(),closing=f.boot.detach()
  await Promise.all([opening,closing]);assert.equal(f.guests.length,0)
  await f.ready();assert.equal(f.guests.length,1);f.boot.release()
})

test('failed idle debugger is closed before a single cold recovery against the same page',async()=>{
  const f=fixture(),old=await f.ready(),cleanup=deferred()
  await f.boot.detach()
  old.restart=async()=>{throw Error('GDB disconnected')}
  old.close=async()=>{old.closed++;await cleanup.promise}
  const recovery=f.boot.restart('entry');await tick()
  assert.equal(old.closed,1);assert.ok(!old.signal.aborted);assert.equal(f.guests.length,1)
  cleanup.resolve();await tick();const replacement=f.guests[1]
  assert.equal(replacement.mode,'entry');assert.ok(old.signal.aborted)
  replacement.update(stop());replacement.opening.resolve();await recovery
  assert.deepEqual(f.errors,[]);assert.deepEqual(f.begins,[['attach',false],['entry',true],['entry',false]])
  f.boot.release()
})
test('a failed cold recovery exposes the error once and never loops',async()=>{
  const f=fixture(),old=await f.ready();await f.boot.detach()
  old.restart=async()=>{throw Error('Idle GDB unavailable')}
  const attempt=f.boot.restart();await tick()
  assert.equal(f.guests.length,2);f.guests[1].opening.reject(Error('Could not attach to PID'))
  await attempt;await tick()
  assert.equal(f.guests.length,2);assert.deepEqual(f.errors,['Could not attach to PID'])
})
test('detach error discards the unusable client before the next attach',async()=>{
  const f=fixture(),old=await f.ready()
  old.detach=async()=>{throw Error('Client is gone')}
  await f.boot.detach();assert.equal(old.closed,1);assert.ok(old.signal.aborted)
  const fresh=await f.ready();assert.notEqual(fresh,old);assert.deepEqual(f.errors,[])
  f.boot.release()
})
test('release during a pending detach cannot retain the old client or publish stale output',async()=>{
  const f=fixture(),old=await f.ready(),gate=deferred()
  old.detach=async()=>{await gate.promise;old.update(exit())}
  const closing=f.boot.detach();await tick();f.boot.release()
  const fresh=await f.ready();gate.resolve();await closing
  assert.equal(f.guests.length,2);assert.equal(old.closed,1);assert.ok(old.signal.aborted);assert.ok(!fresh.signal.aborted)
  assert.equal(f.page,null);f.boot.release();assert.equal(fresh.closed,1)
})
test('detach during a cold import aborts it and closes any subsequently delivered stale client',async()=>{
  const f=fixture(),opening=f.boot.restart();await tick();const old=f.guests[0]
  const close=f.boot.detach(),reopening=f.boot.restart()
  assert.ok(old.signal.aborted)
  old.update(exit());old.opening.resolve();await Promise.all([close,opening]);await tick()
  const fresh=f.guests[1];assert.equal(old.closed,1);assert.equal(f.page,null)
  fresh.update(stop());fresh.opening.resolve();await reopening;f.boot.release()
})
test('closing during recovery prevents a hidden cold import and suppresses stale error messages',async()=>{
  const f=fixture(),old=await f.ready(),cleanup=deferred()
  await f.boot.detach()
  old.restart=async()=>{throw Error('Old MI ended')}
  old.close=async()=>{old.closed++;await cleanup.promise;throw Error('Transport was already gone')}
  const recovery=f.boot.restart(),duplicate=f.boot.restart();assert.equal(duplicate,recovery)
  await tick();assert.equal(old.closed,1)
  const closing=f.boot.detach();cleanup.resolve()
  await Promise.all([closing,recovery]);assert.equal(f.guests.length,1);assert.deepEqual(f.errors,[])
  const fresh=await f.ready();assert.ok(!fresh.signal.aborted);assert.equal(f.guests.length,2);f.boot.release()
})


const progress=(bytes)=>{
  const s=emptyGdbState()
  return {...s,startup:{...s.startup,stage:'pwndbg',loadedBytes:bytes,lines:['guest output '+bytes]}}
}
test('idle prewarm shares one unattached client, does not publish and only an explicit command attaches',async()=>{
  for(const mode of ['attach','entry']){
    const f=fixture(),preparing=f.boot.prewarm()
    assert.equal(f.boot.prewarm(),preparing)
    await tick();assert.equal(f.guests.length,1)
    const [g]=f.guests
    assert.equal(g.standby,true);assert.equal(g.mode,'attach')
    g.update(progress(7));g.opening.resolve();await preparing
    await f.boot.prewarm();await f.boot.detach()
    await f.boot.run(()=>assert.fail('unattached GDB cannot accept commands'))
    assert.equal(g.restarts,0);assert.equal(g.detached,0);assert.equal(f.begin,0)
    assert.deepEqual(f.states,[]);assert.deepEqual(f.errors,[])
    await f.boot.restart(mode)
    assert.deepEqual(f.begins,[[mode,true]]);assert.deepEqual(g.locations,[mode])
    assert.equal(f.states.at(-1).status,'stopped')
    await f.boot.prewarm();await f.boot.detach();await f.boot.prewarm()
    assert.equal(g.detached,1);assert.equal(f.guests.length,1)
    f.boot.release();assert.equal(g.closed,1);assert.ok(g.signal.aborted)
  }
})

test('an explicit -S during import immediately joins the latest real progress and streams the rest',async()=>{
  const f=fixture(),warm=f.boot.prewarm();await tick()
  const [g]=f.guests
  g.update(progress(100));g.update(progress(350));assert.deepEqual(f.states,[])
  const job=f.boot.restart('entry');assert.equal(job,f.boot.restart())
  assert.equal(f.states.length,1);assert.equal(f.states[0].startup.loadedBytes,350)
  assert.equal(f.states[0].startAt,'entry')
  g.update(progress(510))
  assert.deepEqual(f.states.at(-1).startup.lines,['guest output 510'])
  assert.equal(f.states.at(-1).startAt,'entry');assert.deepEqual(g.locations,[])
  g.opening.resolve();await Promise.all([warm,job]);assert.deepEqual(g.locations,['entry'])
  assert.equal(f.guests.length,1);assert.equal(f.states.at(-1).status,'stopped')
  f.boot.release()
})

test('a failed background import is silent and explicit requests can make one clean attempt',async()=>{
  for(const join of [true,false]){
    const f=fixture(),warm=f.boot.prewarm();await tick()
    const [bad]=f.guests
    const pending=join?f.boot.restart('entry'):undefined
    bad.update({...emptyGdbState(),pluginStatus:'failed',status:'error',error:'missing package'})
    bad.opening.reject(Error('missing package'));await warm
    assert.ok(bad.signal.aborted)
    assert.equal(f.errors.length,0);assert.deepEqual(f.states,[])
    const attempt=pending??f.boot.restart('entry')
    await tick();assert.equal(f.guests.length,2)
    const fresh=f.guests[1]
    assert.equal(fresh.standby,false);assert.equal(fresh.mode,'entry')
    fresh.update(stop());fresh.opening.resolve();await attempt
    assert.deepEqual(f.errors,[]);assert.equal(f.states.at(-1).status,'stopped')
    f.boot.release()
  }
})

test('cancelling a join returns to the shell immediately, then reuses the pending unattached debugger',async()=>{
  const f=fixture(),warm=f.boot.prewarm(),first=f.boot.restart('entry')
  await tick()
  const [g]=f.guests;g.update(progress(10))
  await f.boot.detach()
  assert.equal(g.signal.aborted,false)
  g.update(progress(120))
  assert.equal(f.states.length,1,'hidden progress is retained without a render')
  const next=f.boot.restart('attach')
  assert.equal(f.states.at(-1).startAt,'attach');assert.equal(f.states.at(-1).startup.loadedBytes,120)
  g.opening.resolve();await Promise.all([first,warm,next])
  assert.deepEqual(g.locations,['attach']);assert.equal(g.detached,0);assert.equal(f.guests.length,1)
  f.boot.release()
})

test('no pending standby or cancelled join can attach after cancellation, release or Strict Mode replay',async()=>{
  const f=fixture(),neverOpened=f.boot.prewarm()
  f.boot.release();await neverOpened;assert.equal(f.guests.length,0)
  const warm=f.boot.prewarm(),join=f.boot.restart();await tick()
  const [old]=f.guests;await f.boot.detach()
  f.boot.release();assert.ok(old.signal.aborted)
  const fresh=await f.ready();old.update(progress(123));old.opening.resolve()
  await Promise.all([warm,join]);assert.deepEqual(old.locations,[]);assert.equal(old.closed,1)
  assert.equal(f.states.length,1);assert.equal(f.states[0].status,'stopped')
  assert.equal(fresh.signal.aborted,false);assert.equal(fresh.standby,false)
  f.boot.release()
})
