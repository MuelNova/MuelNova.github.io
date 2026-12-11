import test from 'node:test'
import assert from 'node:assert/strict'
import {createHomeDaemonLease} from '../src/homeboot/homeDaemonLease.ts'
const tick=()=>new Promise(res=>setImmediate(res))
const until=()=>{let end;return{wait:new Promise(r=>{end=r}),release:()=>end()}}
test('a page preload and multiple debugger clicks share one process even while it boots',async()=>{
  const gate=until(),events=[],controller=[]
  let closed=0
  const lease=createHomeDaemonLease(async(signal,frame)=>{controller.push(signal);await gate.wait;frame('ELF frame');return{pid:21,frameHex:'ELF frame',close(){closed++}}},{frame:v=>events.push(v),ready:d=>events.push(d.pid)})
  const preload=lease.acquire();assert.equal(preload,lease.acquire());await tick();assert.equal(controller.length,1)
  gate.release();const daemon=await preload
  assert.equal(daemon.pid,21);assert.equal(daemon,await lease.acquire())
  assert.ok(events.includes('ELF frame'));lease.release();lease.release()
  assert.equal(closed,1);assert.ok(controller[0].aborted)
})
test('an unavailable automatic boot can be retried by an explicit command',async()=>{
  let attempts=0
  const lease=createHomeDaemonLease(async()=>{if(++attempts===1)throw Error('Could not start');return{pid:22,frameHex:'retried',close(){}}},{ready(){},frame(){}})
  await assert.rejects(lease.acquire(),/Could not start/);assert.equal((await lease.acquire()).pid,22)
  assert.equal(attempts,2);lease.release()
})
test('strict mode cleans up pending work without leaking a late frame into a new page',async()=>{
  const gate=until(),updates=[]
  let started=0,closes=0
  const lease=createHomeDaemonLease(async(signal,frame)=>{const pid=++started;if(pid===1)await gate.wait;frame(String(pid));return{pid,frameHex:String(pid),close(){closes++}}},{frame:v=>updates.push(v),ready(){}})
  const old=lease.acquire();await tick();lease.release();const fresh=await lease.acquire()
  gate.release();await assert.rejects(old,/closed/);assert.equal(fresh.pid,2);assert.equal(closes,1)
  assert.ok(!updates.includes('1'));lease.release();assert.equal(closes,2)
})

function controlled(){
  const updates=[],starting=until()
  let emit,emitPaint,closed=0,unsubscribed=0
  const daemon={pid:7,frameHex:'initial',paint:null,close(){closed++},subscribePaint(fn){emitPaint=fn;return()=>{unsubscribed++}}}
  const lease=createHomeDaemonLease(async(_signal,onFrame)=>{
    emit=onFrame
    onFrame('initial')
    await starting.wait
    return daemon
  },{
    ready(){},frame(hex){updates.push(['frame',hex])},paint(draft){updates.push(['paint',draft.stages.join(',')])},
  })
  return {lease,daemon,updates,finish:starting.release,
    frame(hex){daemon.frameHex=hex;daemon.paint=null;emit(hex)},
    replace(){daemon.pid++;daemon.frameHex='';daemon.paint={stages:[],hex:''};emit('');emitPaint(daemon.paint)},
    paint(){daemon.paint={stages:['title'],hex:'draft title'};emitPaint(daemon.paint)},
    get cleanup(){return{closed,unsubscribed}}}
}

test('entry hides the old PID immediately, admits only native new-PID output and never flashes a static page',async()=>{
  const c=controlled(),p=c.lease.acquire();c.finish();await p;c.updates.length=0
  c.lease.beginEntry();const token=c.lease.entryToken()
  c.frame('old PID wrote after -S');c.paint()
  assert.deepEqual(c.updates,[['paint','']])
  c.replace();c.paint()
  c.lease.cancelEntry(token)
  assert.deepEqual(c.updates,[['paint',''],['paint',''],['paint','title']])
  c.frame('replacement');assert.deepEqual(c.updates.at(-1),['frame','replacement'])
  c.lease.release();const count=c.updates.length;c.paint();c.frame('late')
  assert.equal(c.updates.length,count);assert.deepEqual(c.cleanup,{closed:1,unsubscribed:1})
})

test('a pending restart before cold boot cannot leak its initial full frame, and old cancellations cannot undo a newer restart',async()=>{
  const c=controlled()
  c.lease.beginEntry();const old=c.lease.entryToken()
  const p=c.lease.acquire();await tick()
  c.lease.beginEntry();const latest=c.lease.entryToken()
  c.finish();await p
  c.lease.cancelEntry(old)
  assert.deepEqual(c.updates,[['paint',''],['paint','']])
  c.lease.cancelEntry(latest)
  assert.deepEqual(c.updates.at(-1),['frame','initial'])
  c.lease.release()
})
