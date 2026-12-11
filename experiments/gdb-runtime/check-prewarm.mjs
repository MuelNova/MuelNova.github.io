// Run one real Linux guest. The optional --entry flag measures a first
// foreground "debugger -S" instead of the default attach to the resident PID.
// stdout is a single JSON report. Byte counts include the compressed index and
// actual compressed blob reads from local disk, not simulated HTTP transfers.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {setTimeout as delay} from 'node:timers/promises'
import * as sdk from 'unkernel/node'
import {startSiteDaemon} from '../../src/homeboot/siteDaemon.ts'
import {openIndexedRuntime} from '../../src/homeboot/indexedRuntime.ts'
import {openGdbSession} from '../../src/homeboot/gdbSession.ts'
import {createHomeDebuggerLifecycle} from '../../src/homeboot/homeDebuggerLifecycle.ts'
import {terminalSpans} from '../../src/homeboot/terminalColors.ts'
import {SITE_FRAME_BYTES} from '../../src/homeboot/siteFrame.ts'
import {sitePaths} from '../../src/homeboot/sitePaths.ts'
import {bounded} from '../../src/lib/guestRuntime.ts'

const args=process.argv.slice(2)
assert.ok(!args.length||(args.length===1&&args[0]==='--entry'),'Usage: node experiments/gdb-runtime/check-prewarm.mjs [--entry]')
const mode=args.length?'entry':'attach'
const file=path=>new URL('../../public/lab/'+path,import.meta.url)
const plain=text=>terminalSpans(text??'').map(s=>s.text).join('')
const prompt=s=>{
  assert.equal(s?.pluginStatus,'ready')
  const value=plain(s.prompt)
  assert.match(value,/pwndbg\s*>/i)
  assert.doesNotMatch(value,/\(gdb\)/i)
  return value
}
const life=new AbortController()
const counts={kernels:0,sessions:0,debuggerSpawns:0,runtimeLoads:0,compressedReadBytes:0,blobReads:0}
const sample=()=>({started:performance.now(),bytes:counts.compressedReadBytes,blobs:counts.blobReads})
const delta=before=>({
  ms:Math.round(performance.now()-before.started),
  additionalCompressedReadBytes:counts.compressedReadBytes-before.bytes,
  additionalBlobReads:counts.blobReads-before.blobs,
})
const metrics={mode,node:process.version,host:process.platform+' '+process.arch,source:'local indexed ARM64 package',counts}
let daemon,lifecycle,session,raw,state,debuggerPid,openError
let frames=0,begins=0,updates=0
const errors=[],stops=[]
const measuredSdk={...sdk,async createKernel(options){
  counts.kernels++
  const vm=await sdk.createKernel(options)
  return new Proxy(vm,{get(target,key){
    if(key==='spawn')return async(file,argv,...rest)=>{
      const child=await target.spawn(file,argv,...rest)
      if(argv.includes('--interpreter=mi2')){
        counts.debuggerSpawns++
        assert.ok(Number.isSafeInteger(child.pid)&&child.pid>0,'Missing GNU GDB PID')
        debuggerPid=child.pid
      }
      return child
    }
    const value=Reflect.get(target,key,target)
    return typeof value==='function'?value.bind(target):value
  }})
}}

async function loadRuntime(signal,_report,resident){
  counts.runtimeLoads++
  const manifest=JSON.parse(await readFile(file('gdb-runtime/manifest.json'),{signal,encoding:'utf8'}))
  assert.ok(manifest.indexed,'Missing public/lab/gdb-runtime/indexed assets')
  const runtime=await openIndexedRuntime(manifest.indexed,async(ref,abort)=>{
    const data=await readFile(file('gdb-runtime/indexed/'+ref.sha256+'.gz.bin'),{signal:abort})
    counts.compressedReadBytes+=data.byteLength
    counts.blobReads++
    return data
  },signal)
  return {...resident,...runtime}
}
async function exec(program,argv){
  const r=await bounded(daemon.vm.exec(program,argv),life.signal,30_000,'Guest command timed out: '+program)
  assert.equal(r.exitCode,0,r.stderr||program+' failed')
  return r.stdout
}
async function tracerPid(pid){
  assert.ok(Number.isSafeInteger(pid)&&pid>0)
  const status=await exec('cat',['/proc/'+pid+'/status'])
  const tracer=/^TracerPid:[ \t]*(\d+)/m.exec(status)
  assert.ok(tracer,'Cannot independently verify tracing: /proc/'+pid+'/status lacks TracerPid')
  return Number(tracer[1])
}
async function nextFrame(previous){
  const deadline=performance.now()+30_000
  while(frames===previous){
    life.signal.throwIfAborted()
    assert.ok(performance.now()<deadline,'Timed out waiting for a new /display/frame publication')
    await delay(15)
  }
  assert.equal(daemon.frameHex.length,SITE_FRAME_BYTES*2)
}
async function redraw(){
  const previous=frames
  await exec('sh',['-ec','printf r > '+sitePaths.events])
  await nextFrame(previous)
}
function singleDebugger(){
  assert.equal(counts.kernels,1);assert.equal(counts.sessions,1)
  assert.equal(counts.debuggerSpawns,1);assert.equal(counts.runtimeLoads,1)
}
const timeout=setTimeout(()=>{
  process.exitCode=1
  lifecycle?.release()
  life.abort(Error('Prewarm verification timed out'))
},600_000)
try{
  const started=sample()
  const [elf,source]=await Promise.all([readFile(file('zm.md')),readFile(file('zm.c'),'utf8')])
  const entry=elf.readBigUInt64LE(24)
  daemon=await startSiteDaemon(life.signal,hex=>{if(hex)frames++},async()=>({sdk:measuredSdk,elf,source}))
  const initialPid=daemon.pid,initialFrame=daemon.frameHex
  metrics.page={...delta(started),pid:initialPid}
  assert.equal(initialFrame.length,SITE_FRAME_BYTES*2)
  assert.equal(counts.debuggerSpawns,0);assert.equal(counts.compressedReadBytes,0)
  assert.equal(await tracerPid(initialPid),0)

  lifecycle=createHomeDebuggerLifecycle(async(signal,update,_loader,startAt,standby)=>{
    counts.sessions++
    try{
      assert.equal(standby,true,'Foreground startup must reuse the standby client')
      session=await openGdbSession(signal,s=>{raw=s;update(s)},loadRuntime,startAt,daemon,standby)
      return session
    }catch(error){openError=error;throw error}
  },{
    begin(){begins++},
    update(s){
      state=s;updates++
      if(s.status==='stopped'&&!s.busy)stops.push({pid:Number(s.inferiorPid),address:s.address,plugin:s.pluginStatus,prompt:plain(s.prompt)})
    },
    error(e){errors.push(String(e))},
  })

  const warm=sample(),first=lifecycle.prewarm()
  assert.equal(lifecycle.prewarm(),first,'Both callers must join the same initialization')
  await first
  metrics.prewarm={...delta(warm),debuggerPid}
  if(openError)throw openError
  singleDebugger()
  assert.ok(counts.compressedReadBytes>0)
  assert.equal(raw.inferiorPid,null)
  metrics.prewarm.prompt=prompt(raw)
  metrics.prewarm.tracerPid=await tracerPid(initialPid)
  assert.equal(metrics.prewarm.tracerPid,0,'A standby Pwndbg must not attach to zm.md')
  await redraw()
  assert.equal(daemon.pid,initialPid)
  assert.ok(daemon.frameHex===initialFrame,'Prewarming must not edit the displayed document')
  assert.deepEqual([begins,updates,errors.length],[0,0,0],'Standby must not publish UI callbacks')
  metrics.prewarm.redrawn=true
  metrics.prewarm.viewUpdates=updates

  const attach=sample()
  await lifecycle.restart(mode)
  metrics.attach=delta(attach)
  if(openError)throw openError
  assert.deepEqual(errors,[]);singleDebugger()
  assert.equal(begins,1);assert.equal(state?.status,'stopped');assert.equal(state.busy,false)
  const pid=Number(state.inferiorPid)
  assert.equal(pid,daemon.pid)
  assert.equal(state.livePageHex?.length,SITE_FRAME_BYTES*2)
  assert.ok(stops.length>0&&stops.every(s=>s.plugin==='ready'&&/pwndbg\s*>/i.test(s.prompt)&&s.pid===pid))
  assert.equal(state.startAt,mode)
  if(mode==='entry'){
    assert.notEqual(pid,initialPid)
    assert.equal(BigInt(state.address),entry,'The very first PC must equal ELF e_entry')
    assert.equal(state.frameHex,null);assert.equal(daemon.frameHex,'')
  }else{
    assert.equal(pid,initialPid)
    assert.ok(state.frameHex===initialFrame)
  }
  Object.assign(metrics.attach,{pid,pc:state.address,func:state.func,prompt:prompt(state),tracerPid:await tracerPid(pid)})
  assert.equal(metrics.attach.tracerPid,debuggerPid,'The existing standby GDB must be the Linux tracer')

  const context=sample()
  await lifecycle.run(client=>client.command('context regs'))
  metrics.context=delta(context)
  assert.deepEqual(errors,[])
  const command=state.log.lastIndexOf(state.prompt+' context regs')
  assert.ok(command>=0,'Missing submitted Pwndbg command')
  const output=plain(state.log.slice(command+1).join('\n'))
  assert.match(output,/REGISTERS/i)
  assert.doesNotMatch(output,/undefined command|traceback|not initialized/i)
  const pc=/\bPC\b[^\n]*?(0x[0-9a-f]+)/i.exec(output)
  assert.ok(pc,'No register PC from Pwndbg')
  assert.equal(BigInt(pc[1]),BigInt(metrics.attach.pc),'MI and Pwndbg must inspect the same stopped instruction')
  metrics.context.pc=pc[1]

  const previous=frames,detach=sample()
  await lifecycle.detach()
  metrics.detach={...delta(detach),tracerPid:await tracerPid(pid)}
  assert.equal(metrics.detach.tracerPid,0,'Detach must release ptrace ownership')
  // Both detach from attach and detach at _start produce a real frame: the
  // former wakes the existing FIFO reader, the latter lets the ELF draw.
  await nextFrame(previous)
  await redraw()
  assert.equal(daemon.pid,pid);singleDebugger()
  metrics.detach.redrawn=true
  metrics.frames=frames
  console.log(JSON.stringify(metrics,null,2))
}finally{
  clearTimeout(timeout)
  try{await session?.close()}finally{lifecycle?.release();life.abort();daemon?.close()}
}
