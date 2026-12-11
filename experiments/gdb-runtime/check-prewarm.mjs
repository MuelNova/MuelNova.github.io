// Run one real Linux guest. The optional --entry flag measures a first
// foreground "debugger -S" instead of the default attach to the resident PID.
// --write-startup-profile records page reads for attach and -S, through the first register and symbol queries.
// stdout is a single JSON report. Byte counts include the compressed index and
// actual compressed blob reads from local disk, not simulated HTTP transfers.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {readFile,writeFile} from 'node:fs/promises'
import {gunzipSync} from 'node:zlib'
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
const pageSize=32*1024
const file=path=>new URL('../../public/lab/'+path,import.meta.url)

if(args.length===1&&args[0]==='--write-startup-profile'){
  // Each mode needs a fresh guest. Keep first-use order from normal attach and
  // append only the extra pages needed when stopping at the program entry.
  function capture(flags){
    const result=execFileSync(process.execPath,[fileURLToPath(import.meta.url),'--capture-reads',...flags],
      {encoding:'utf8',stdio:['ignore','pipe','inherit']})
    return JSON.parse(result).profile
  }
  const attach=capture([]),entry=capture(['--entry'])
  assert.equal(attach.indexSha256,entry.indexSha256)
  await writeProfiles(attach,entry)
  process.exit(0)
}

const recordProfile=args.includes('--capture-reads')
assert.ok(args.length===new Set(args).size&&args.every(arg=>arg==='--entry'||arg==='--capture-reads'),
  'Usage: node experiments/gdb-runtime/check-prewarm.mjs [--entry | --write-startup-profile]')
const mode=args.includes('--entry')?'entry':'attach'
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
const startupReads=new Set()
const startupPages=new Set()
function recordRange(offset,length){
  const last=Math.floor((offset+length-1)/pageSize)
  for(let page=Math.floor(offset/pageSize);page<=last;page++)startupPages.add(page)
}
let indexDigest
// During a cold streamed launch Linux may extend a long sequential read of
// the GDB executable by up to 64 KiB beyond the pages observed on local disk.
function includeGdbReadAhead(pages,index){
  const gdb=Object.entries(index.entries).find(([name,item])=>
    name.endsWith('/gdb_for_pwndbg/_vendor/bin/gdb')&&item[0]==='f')?.[1]
  if(!gdb)return pages
  const first=Math.floor(gdb[2]/pageSize),last=Math.floor((gdb[2]+gdb[3]-1)/pageSize)
  const filePages=pages.filter(page=>page>=first&&page<=last).sort((a,b)=>a-b)
  const extra=new Set()
  let run=0
  for(let i=0;i<filePages.length;i++){
    const end=filePages[i],next=filePages[i+1]??last+1
    run=filePages[i-1]===end-1?run+1:1
    if(run*pageSize<index.chunkSize||next===end+1)continue
    for(let page=end+1;page<next&&page<=end+2;page++)extra.add(page)
  }
  // Insert on the first nearby access so a demand read can reuse an early pack.
  const combined=[]
  for(const page of pages){
    combined.push(page)
    for(const nearby of [page+1,page+2,page-1,page-2]){
      if(extra.delete(nearby))combined.push(nearby)
    }
  }
  return combined
}
async function writeProfiles(attach,entry){
  const indexDigest=attach.indexSha256
  const index=JSON.parse(gunzipSync(await readFile(file('gdb-runtime/indexed/'+indexDigest+'.gz.bin'))))
  const positions=new Map()
  for(const [i,chunk] of index.chunks.entries())if(!positions.has(chunk.sha256))positions.set(chunk.sha256,i)
  // Older published manifests still use the original 1 MiB chunks up to the attached prompt.
  const order=attach.promptChunks.map(sha=>{
    assert.ok(positions.has(sha),'Startup read was absent from the runtime index')
    return positions.get(sha)
  })
  assert.ok(order.length>0)
  const rows=[]
  for(let i=0;i<order.length;i+=16)rows.push('    '+order.slice(i,i+16).join(', ')+',')
  const source=[
    '// Generated by node experiments/gdb-runtime/check-prewarm.mjs --write-startup-profile',
    'export const gdbStartupProfile = {',
    "  indexSha256: '"+indexDigest+"',",
    '  chunks: [',...rows,'  ],','} as const','',
  ].join('\n')
  const observed=Array.from(new Set([...attach.pages,...entry.pages]))
  const pages=includeGdbReadAhead(observed,index)
  assert.ok(attach.pages.length>0&&entry.pages.length>0)
  const lines=[]
  for(let i=0;i<pages.length;i+=16)lines.push('    '+pages.slice(i,i+16).join(', '))
  const profile=`{\n  "indexSha256": "${indexDigest}",\n  "pageSize": ${pageSize},\n  "pages": [\n${lines.join(',\n')}\n  ]\n}\n`
  await writeFile(new URL('../../src/homeboot/gdbStartupProfile.ts',import.meta.url),source)
  await writeFile(new URL('./startup-pages.json',import.meta.url),profile)
  console.log(JSON.stringify({indexSha256:indexDigest,chunks:order.length,pages:pages.length,
    attachPages:attach.pages.length,entryPages:entry.pages.length,readAheadPages:pages.length-observed.length}))
}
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
  indexDigest=manifest.indexed.index.sha256
  const runtime=await openIndexedRuntime(manifest.indexed,async(ref,abort)=>{
    if(recordProfile&&ref.sha256!==indexDigest)startupReads.add(ref.sha256)
    const data=await readFile(file('gdb-runtime/indexed/'+ref.sha256+'.gz.bin'),{signal:abort})
    counts.compressedReadBytes+=data.byteLength
    counts.blobReads++
    return data
  },signal,recordProfile?{onReadRange:recordRange}:undefined)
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

  const promptChunks=recordProfile?[...startupReads]:undefined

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
  if(recordProfile){
    await lifecycle.run(client=>client.command('info functions draw_title'))
    const command=state.log.lastIndexOf(state.prompt+' info functions draw_title')
    assert.ok(command>=0)
    assert.match(plain(state.log.slice(command+1).join('\n')),/\bdraw_title\s*\(/)
    metrics.profile={indexSha256:indexDigest,promptChunks,pages:[...startupPages]}
  }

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
