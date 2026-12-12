import assert from 'node:assert/strict'
import test from 'node:test'
import {rememberDebuggerUse,scheduleDebuggerPrewarm} from '../src/homeboot/debuggerPrewarm.ts'

// The clock moves only on flush(). In particular no test sleeps for the idle
// deadline or opens a browser, a package picker or the Linux runtime.
function page({stored=new Map(),hidden=false,local=false,idle=true,blocked=false}={}){
  const jobs=new Map(),listeners=new Set(),controller=new AbortController()
  let id=0,reads=0,storageAccess=0
  const document={
    hidden,documentElement:{hasAttribute:name=>local&&name==='data-local-runtime'},
    addEventListener(type,fn){assert.equal(type,'visibilitychange');listeners.add(fn)},
    removeEventListener(type,fn){assert.equal(type,'visibilitychange');listeners.delete(fn)},
  }
  function queue(kind,callback,delay){
    const handle=id++ // zero is also a valid scheduler handle
    jobs.set(handle,{kind,callback,delay})
    return handle
  }
  const win={
    document,navigator:{connection:{saveData:false}},
    get localStorage(){
      storageAccess++
      if(blocked)throw Error('Storage is disabled')
      return {getItem:key=>stored.get(key)??null,setItem:(key,value)=>stored.set(key,value)}
    },
    requestIdleCallback:idle?(fn,opts)=>queue('idle',fn,opts.timeout):undefined,
    cancelIdleCallback:handle=>jobs.delete(handle),
    setTimeout:(fn,ms)=>queue('timer',fn,ms),
    clearTimeout:handle=>jobs.delete(handle),
  }
  return {
    win,jobs,stored,controller,
    get reads(){return reads},get listeners(){return listeners.size},get storageAccess(){return storageAccess},
    schedule(immediate=false,prepare=async()=>{reads++}){return scheduleDebuggerPrewarm(win,controller.signal,immediate,prepare)},
    visibility(hidden){document.hidden=hidden;for(const fn of [...listeners])fn()},
    flush(){for(const [handle,job] of [...jobs]){jobs.delete(handle);job.callback()}},
  }
}

test('a first visit never prepares the debugger; only the one-bit marker makes the next visit eligible at idle',()=>{
  const first=page()
  assert.equal(first.schedule(),undefined)
  first.visibility(true);first.visibility(false);first.flush()
  assert.equal(first.reads,0);assert.equal(first.listeners,0);assert.equal(first.stored.size,0)
  rememberDebuggerUse(first.win);rememberDebuggerUse(first.win)
  assert.deepEqual([...first.stored],[['zm.md:debugger-used','1']])
  assert.equal(first.jobs.size,0,'writing the marker does not boot a second debugger')
  const next=page({stored:first.stored})
  const stop=next.schedule()
  assert.equal(next.reads,0);assert.equal(next.jobs.size,1)
  const {kind,delay}=next.jobs.values().next().value
  assert.equal(kind,'idle');assert.equal(delay,2500)
  next.flush();assert.equal(next.reads,1);assert.equal(next.listeners,0)
  next.visibility(true);next.visibility(false);next.flush();stop();stop()
  assert.equal(next.reads,1)
})

test('selecting a debugger action can start preparation immediately without checking past use',()=>{
  const p=page();rememberDebuggerUse(p.win)
  const stop=p.schedule(),stale=p.jobs.get(0).callback
  const before=p.storageAccess
  stop()
  p.schedule(true)
  assert.equal(p.reads,1);assert.equal(p.storageAccess,before)
  assert.equal(p.jobs.size,0);assert.equal(p.listeners,0)
  stale();assert.equal(p.reads,1)
  const first=page()
  first.schedule(true)
  assert.equal(first.reads,1);assert.equal(first.storageAccess,0)
  assert.equal(first.stored.size,0,'preparing the debugger alone is not past debugger use')
})

test('background tabs cancel idle work and start once after returning to visibility',()=>{
  const p=page({hidden:true});rememberDebuggerUse(p.win)
  p.schedule();assert.equal(p.jobs.size,0);assert.equal(p.listeners,1)
  p.visibility(false);const stale=p.jobs.get(0).callback
  p.visibility(true);assert.equal(p.jobs.size,0)
  stale();assert.equal(p.reads,0,'already dequeued callbacks check actual tab visibility')
  p.visibility(false);p.visibility(false)
  assert.equal(p.jobs.size,1);p.flush()
  assert.equal(p.reads,1);assert.equal(p.listeners,0)
  const shell=page({hidden:true})
  shell.schedule(true);assert.equal(shell.reads,0);assert.equal(shell.jobs.size,0)
  shell.visibility(false);assert.equal(shell.reads,1);assert.equal(shell.listeners,0)
})

test('without requestIdleCallback a single cancellable 500 ms timer is used',()=>{
  const p=page({idle:false});rememberDebuggerUse(p.win)
  p.schedule()
  assert.equal(p.jobs.size,1);assert.equal(p.jobs.get(0).kind,'timer');assert.equal(p.jobs.get(0).delay,500)
  p.visibility(true);p.flush();assert.equal(p.jobs.size,0);assert.equal(p.reads,0)
  p.visibility(false);p.flush();assert.equal(p.reads,1);assert.equal(p.listeners,0)
})

test('abort and teardown invalidate queued work in both scheduling paths, even when a callback was dequeued',()=>{
  for(const idle of [true,false]){
    const p=page({idle});rememberDebuggerUse(p.win)
    const stop=p.schedule(),queued=p.jobs.get(0).callback
    p.controller.abort();stop();stop()
    assert.equal(p.listeners,0);assert.equal(p.jobs.size,0)
    p.visibility(false);queued();assert.equal(p.reads,0)
    const before=p.storageAccess
    assert.equal(p.schedule(),undefined);assert.equal(p.schedule(true),undefined)
    assert.equal(p.storageAccess,before);assert.equal(p.reads,0)
  }
})

test('invalid or blocked persistence never enables an idle import, but the console still works',()=>{
  for(const value of ['true','0','debugger','']){
    const p=page({stored:new Map([['zm.md:debugger-used',value]])})
    assert.equal(p.schedule(),undefined);assert.equal(p.jobs.size,0)
  }
  const p=page({blocked:true})
  assert.doesNotThrow(()=>rememberDebuggerUse(p.win))
  assert.equal(p.schedule(),undefined);assert.equal(p.jobs.size,0);assert.equal(p.reads,0)
  p.schedule(true);assert.equal(p.reads,1)
})

test('external archive selection is only possible in a foreground debugger request',()=>{
  const p=page({local:true,stored:new Map([['zm.md:debugger-used','1']])})
  assert.equal(p.schedule(),undefined);assert.equal(p.schedule(true),undefined)
  p.visibility(false);p.flush()
  assert.equal(p.storageAccess,0);assert.equal(p.jobs.size,0);assert.equal(p.listeners,0);assert.equal(p.reads,0)
})

test('a failed prewarm is handled once without leaking listeners or retrying on every visibility change',async()=>{
  const p=page();rememberDebuggerUse(p.win)
  let calls=0
  p.schedule(false,async()=>{calls++;throw Error('network offline')})
  p.flush();await new Promise(resolve=>setImmediate(resolve))
  p.visibility(true);p.visibility(false);p.flush()
  assert.equal(calls,1);assert.equal(p.listeners,0);assert.equal(p.jobs.size,0)
  p.schedule(true);assert.equal(p.reads,1,'a later explicit console action remains possible')
})

test('data saver defers speculation at idle and when prefilling a debugger command',()=>{
  const p=page()
  rememberDebuggerUse(p.win)
  p.schedule()
  p.win.navigator.connection.saveData=true
  p.flush()
  p.schedule(true)
  assert.equal(p.reads,0)
  assert.equal(p.listeners,0)
  p.win.navigator.connection.saveData=false
  p.schedule(true)
  assert.equal(p.reads,1)
})

test('limited memory, slow connections and coarse pointers skip both prewarm paths',()=>{
  for(const constraints of [
    {deviceMemory:4}, {deviceMemory:2},
    ...['slow-2g','2g','3g'].map(effectiveType=>({connection:{effectiveType}})),
    {coarse:true},
  ]){
    const p=page()
    rememberDebuggerUse(p.win)
    const {coarse,...navigator}=constraints
    Object.assign(p.win.navigator,navigator)
    p.win.matchMedia=query=>({matches:!!coarse&&query==='(pointer: coarse)'})
    p.schedule();p.flush();p.schedule(true)
    assert.equal(p.reads,0,JSON.stringify(constraints))
    assert.equal(p.listeners,0)
    assert.equal(p.jobs.size,0)
  }
})
