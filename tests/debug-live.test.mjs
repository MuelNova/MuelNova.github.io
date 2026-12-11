import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {openLiveDebugger, getLiveAvailability} from '../src/debugger/live.ts'

const asset = name => readFile(new URL('../public/lab/' + name, import.meta.url))
const trace = JSON.parse(await asset('nova-trace.json'))
const bytes = new TextEncoder()
const empty = () => new ReadableStream({start(c){c.close()}})
const emptyAsset = new Uint8Array()
const records = trace.frames.map(frame => ({frame})).concat({exited:true,exitCode:0,stdout:trace.stdout})

function harness(data = records) {
  let stopped = 0, commands = 0, output, ended, noCommands = false
  const child = {
    stdout:new ReadableStream({start(c){output=c}}),
    stderr:empty(),
    ended:new Promise(resolve=>{ended=resolve}),
    stdin:new WritableStream({write(value) {
      assert.equal(noCommands,false)
      assert.deepEqual([...value],[115])
      send(++commands)
    }}),
  }
  const send = i => {
    const buffer = bytes.encode(JSON.stringify(data[i])+'\n')
    output.enqueue(buffer.subarray(0,7))
    output.enqueue(buffer.subarray(7))
    if(i === data.length-1){output.close(); ended({type:'exit',code:0});noCommands=true}
  }
  const vm = {
    stop(){stopped++},
    async exec(cmd,args){assert.equal(cmd,'sh');assert.match(args[1],/cp \/assets\/nova \/tmp\/nova/);return {exitCode:0,stderr:''}},
    async spawn(cmd,args,opts){assert.equal(cmd,'/tmp/nova-observer');assert.deepEqual(args,[]);assert.deepEqual(opts,{pty:false});send(0);return child},
  }
  const sdk={async checkSupport(){return {ok:true,problems:[]}},async createKernel(opts){
    assert.deepEqual(opts.mounts,{'/assets':{nova:emptyAsset,observer:emptyAsset}});assert.equal(opts.net,undefined);return vm
  }}
  return {load:async()=>({sdk,nova:emptyAsset,observer:emptyAsset}),get stopped(){return stopped},get commands(){return commands}}
}

test('live adapter reads one guest stop for each step, including write and exit',async()=>{
  const h = harness()
  const session = await openLiveDebugger(undefined,h.load)
  assert.deepEqual(session.initial,trace.frames[0]);assert.equal(h.commands,0)
  for(let i=1;i<8;i++)assert.deepEqual(await session.step(),trace.frames[i])
  assert.deepEqual(await session.step(),records.at(-1))
  assert.equal(h.commands,8);assert.equal(h.stopped,1)
  await assert.rejects(session.step(),{name:'AbortError'})
  session.close();assert.equal(h.stopped,1)
})

test('unsupported ptrace and bad replies surface guest errors without a recorded substitute',async()=>{
  const unsupported=harness([{error:'operation not permitted'}])
  await assert.rejects(openLiveDebugger(undefined,unsupported.load),/operation not permitted/)
  assert.equal(unsupported.stopped,1)
  const invalid=harness([records[0],{frame:trace.frames[7]}])
  const session=await openLiveDebugger(undefined,invalid.load)
  await assert.rejects(session.step(),/does not match this ELF/)
  assert.equal(invalid.stopped,1)
})

test('cancelling closes the guest, including a VM that finishes booting late',async()=>{
  const h=harness(), a=new AbortController()
  const session=await openLiveDebugger(a.signal,h.load)
  a.abort();await assert.rejects(session.step(),{name:'AbortError'});assert.equal(h.stopped,1)
  let release,booted,stops=0
  const pending=new Promise(r=>{release=r}), boot=new Promise(r=>{booted=r}), b=new AbortController()
  const loading=openLiveDebugger(b.signal,async()=>({
    sdk:{checkSupport:async()=>({ok:true}),createKernel(){booted();return pending}},
    nova:emptyAsset,observer:emptyAsset,
  }))
  await boot;b.abort();await assert.rejects(loading,{name:'AbortError'})
  release({stop(){stops++}});await Promise.resolve();assert.equal(stops,1)
})

test('offline debugger reports replay mode without requesting any runtime files',async t=>{
  const prior=Object.getOwnPropertyDescriptor(globalThis,'document')
  Object.defineProperty(globalThis,'document',{configurable:true,value:{documentElement:{hasAttribute:k=>k==='data-offline-remix'}}})
  try{
    const fetch=t.mock.method(globalThis,'fetch',async()=>{throw new Error('unexpected fetch')})
    const result=await getLiveAvailability()
    assert.equal(result.available,false);assert.match(result.reason,/replay/i);assert.equal(fetch.mock.callCount(),0)
  }finally{if(prior)Object.defineProperty(globalThis,'document',prior);else delete globalThis.document}
})

let installed=true
try{createRequire(import.meta.url).resolve('unkernel/node')}
catch(error){
  if(error.code!=='MODULE_NOT_FOUND'||process.env.REQUIRE_KERNEL==='1'||process.env.npm_lifecycle_event==='test:linux:required') throw error
  installed=false
}
test('the packaged unkernel guest actually single-steps the checked-in nova and observer',{skip:!installed},async()=>{
  const [sdk,nova,observer]=await Promise.all([import('unkernel/node'),asset('nova'),asset('nova-observer')])
  const session=await openLiveDebugger(undefined,async()=>({sdk,nova,observer}))
  try{
    let frame=session.initial
    for(let i=0;i<8;i++){
      assert.equal(frame.pc,trace.frames[i].pc)
      assert.equal(frame.bytes,trace.frames[i].bytes)
      assert.equal(frame.stdout,i<5?'':trace.stdout)
      if(i===5) assert.equal(Number(frame.registers.x0),154)
      frame=await session.step()
    }
    assert.deepEqual(frame,{exited:true,exitCode:0,stdout:trace.stdout})
  }finally{session.close()}
})
