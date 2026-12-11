// Measure one real packaged GDB attaching to the existing webpage process.
// Usage: node experiments/gdb-runtime/profile-startup.mjs [--stock|--optimized] [--imports] [--count-scans] [--no-command-cache] [report.json]
// Both explicit modes activate Pwndbg before attaching, as the page does.
// No mode flag reproduces the original import-before-attach split profile.
// --imports requests the CPython importtime diagnostic and perturbs timings.
// --count-scans counts real "help all" calls inside plugin initialization.
// --no-command-cache only disables the registration optimization, retaining
// the same native GDB launcher and bytecode path for an isolated comparison.
// Only file paths within the public read-only portable package are recorded.
import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {performance} from 'node:perf_hooks'
import * as sdk from 'unkernel/node'
import {openIndexedRuntime} from '../../src/homeboot/indexedRuntime.ts'
import {sitePaths} from '../../src/homeboot/sitePaths.ts'
import {startSiteDaemon} from '../../src/homeboot/siteDaemon.ts'
import {createMi} from '../../src/homeboot/gdbMi.ts'
import {auditedGdbIndex,gdbLaunchCommand} from '../../src/homeboot/guestBoot.ts'
import {SITE_FRAME_BYTES} from '../../src/homeboot/siteFrame.ts'
import {bounded} from '../../src/lib/guestRuntime.ts'
const args=process.argv.slice(2), imports=args.includes('--imports')
const countScans=args.includes('--count-scans'),disableCache=args.includes('--no-command-cache')
const switches=new Set(['--stock','--optimized','--imports','--count-scans','--no-command-cache'])
if(args.some(x=>x.startsWith('--')&&!switches.has(x))||args.filter(x=>!x.startsWith('--')).length>1||(args.includes('--stock')&&args.includes('--optimized')))throw Error('Usage: profile-startup.mjs [--stock|--optimized] [--imports] [--count-scans] [--no-command-cache] [report.json]')
const launchMode=args.includes('--stock')?'stock':args.includes('--optimized')?'optimized':'legacy'
if((countScans||disableCache)&&launchMode!=='optimized')throw Error('Use --optimized for registration profiling.')
const output=args.find(x=>!x.startsWith('--'))??'/tmp/zm-gdb-startup-profile.json'
const lab=new URL('../../public/lab/',import.meta.url)
const controller=new AbortController(), signal=controller.signal
const start=performance.now(), cpu=process.cpuUsage(), phases=[], byPhase=new Map(), imp=[]
let phase='site',daemon,runtime,child,mi,packedWaitMs=0,importTail='',stoppedResolve
const stopped=new Promise(resolve=>{stoppedResolve=resolve})
let readingContext=false, contextOutput='',scanOutput=''
const countProgram=`import gdb
_zm_original_execute = gdb.execute
_zm_scans = 0
def _zm_scan(command, *args, **kwargs):
    global _zm_scans
    if command == "help all": _zm_scans += 1
    return _zm_original_execute(command, *args, **kwargs)
gdb.execute = _zm_scan
try:
    zm_load_pwndbg(True)
finally:
    gdb.execute = _zm_original_execute
print("ZM_SCANS=%d" % _zm_scans)`
const ms=v=>Math.round(v*10)/10
const elapsed=()=>ms(performance.now()-start)
const snapshot=()=>{
  const use=process.cpuUsage(cpu)
  return {ms:elapsed(),hostCpuMs:ms((use.user+use.system)/1000),packedReadWaitMs:ms(packedWaitMs),
    compressedBytes:runtime?.stats.bytesLoaded??0,compressedBlockReads:runtime?.stats.chunksLoaded??0,inflations:runtime?.stats.inflations??0}
}
function mark(name,next){
  const current={name,...snapshot()};phases.push(current)
  console.log(JSON.stringify(current))
  phase=next??name
}
function pathInfo(path){
  if(!byPhase.has(phase))byPhase.set(phase,new Map())
  const group=byPhase.get(phase)
  if(!group.has(path))group.set(path,{path,attributes:0,open:0,readdir:0,readlink:0,reads:0,bytes:0,readWaitMs:0})
  return group.get(path)
}
function traceFs(fs){
  return {...fs,
    getattr(path){pathInfo(path).attributes++;return fs.getattr(path)},
    readdir(path){pathInfo(path).readdir++;return fs.readdir(path)},
    readlink(path){pathInfo(path).readlink++;return fs.readlink(path)},
    open(path,flags){pathInfo(path).open++;const ref=fs.open(path,flags)
      return {...ref,async read(...args){const row=pathInfo(path),ts=performance.now();row.reads++
        try{const bytes=await ref.read(...args);row.bytes+=bytes.byteLength;return bytes}
        finally{row.readWaitMs+=performance.now()-ts}}}
    }}
}
function records(record){
  if(record.kind==='*'&&record.cls==='stopped')stoppedResolve(record)
  if(readingContext&&record.text)contextOutput=(contextOutput+record.text).slice(-24000)
  if(countScans&&record.text&&phase==='Pwndbg import')scanOutput=(scanOutput+record.text).slice(-2048)
  if(!imports||!record.text)return
  const cleaned=record.text.replace(/\x1b\[[\d;]*[a-zA-Z]/g,'')
  const lines=(importTail+cleaned).split('\n')
  importTail=lines.pop().slice(-1024)
  for(const line of lines){
    const m=/import time:\s*(\d+)\s*\|\s*(\d+)\s*\|\s*([\w.]+)\s*$/.exec(line.trimEnd())
    if(m)imp.push({phase,module:m[3],selfUs:Number(m[1]),cumulativeUs:Number(m[2])})
  }
}
const checks=[],trace={}
async function guestTicks(){
  const r=await daemon.vm.exec('cat',['/proc/'+child.pid+'/stat'])
  if(r.exitCode!==0)return null
  const tail=r.stdout.slice(r.stdout.lastIndexOf(')')+2).trim().split(/\s+/)
  const user=Number(tail[11]),system=Number(tail[12])
  return Number.isFinite(user+system)?{userTicks:user,systemTicks:system}:null
}
const ask=s=>mi.request(s,240000)
const cli=s=>ask('-interpreter-exec console '+JSON.stringify(s))
async function cpuMark(name){checks.push({name,...await guestTicks()})}
let error=''
try{
  const [elf,source,manifest]=await Promise.all([readFile(new URL('zm.md',lab)),readFile(new URL('zm.c',lab),'utf8'),readFile(new URL('gdb-runtime/manifest.json',lab),'utf8').then(JSON.parse)])
  daemon=await startSiteDaemon(signal,()=>{},async()=>({sdk,elf,source}))
  mark('site already serving','index')
  runtime=await openIndexedRuntime(manifest.indexed,async(ref,abort)=>{
    const ts=performance.now()
    try{return await readFile(new URL('gdb-runtime/indexed/'+ref.sha256+'.gz.bin',lab),{signal:abort})}
    finally{packedWaitMs+=performance.now()-ts}
  },signal)
  await daemon.attachRuntime({...runtime,runtimeFs:traceFs(runtime.runtimeFs),sdk,elf,source})
  const setup=await daemon.vm.exec('sh',['-ec','mkdir -p /lib; test -e /lib/ld-linux-aarch64.so.1 || ln -s "$1" /lib/ld-linux-aarch64.so.1; test -e /usr/bin/env || ln -s /bin/busybox /usr/bin/env; test -x /opt/pwndbg/bin/gdb','setup',runtime.interp])
  assert.equal(setup.exitCode,0,setup.stderr)
  mark('indexed runtime prepared','plain GDB')
  if(launchMode==='optimized')assert.equal(runtime.indexSha256,auditedGdbIndex,'This build does not qualify for optimized verified startup')
  const launch=launchMode==='legacy'?['HOME=/root','TERM=xterm-256color','LANG=C.UTF-8','PYTHONDONTWRITEBYTECODE=1','PWNLIB_NOTERM=1','DEBUGINFOD_URLS=','PATH=/opt/pwndbg/bin:/bin:/usr/bin','/opt/pwndbg/bin/gdb','--quiet','-nx','--interpreter=mi2']:
    gdbLaunchCommand('/opt/pwndbg',runtime.indexSha256,launchMode==='optimized')
  child=await daemon.vm.spawn('/bin/env',[...(imports?['PYTHONPROFILEIMPORTTIME=1']:[]),...(disableCache?['ZM_PWNDBG_COMMAND_CACHE=0']:[]),...launch],{pty:false})
  void child.ended.catch(()=>{})
  mi=createMi(child,{onRecord:records})
  await ask('-gdb-set pagination off')
  mark('plain GDB answered MI',launchMode==='legacy'?'console adapter':'GDB settings')
  await cpuMark('plain GDB')
  if(launchMode==='legacy')await cli('source /assets/mi-console.py')
  await ask('-gdb-set confirm off')
  if(launchMode!=='legacy'){
    await cli('handle SIGTRAP stop nopass')
    await ask('-gdb-set mi-async on')
    await ask('-gdb-set startup-with-shell off')
    await ask('-gdb-set disable-randomization off')
  }
  async function attachAndInspect(){
    await ask('-target-attach '+daemon.pid)
    const stopRecord=await bounded(stopped,signal,45000,'No stopped MI record for the resident target')
    mark('actual target stopped','inspect')
    await Promise.all([ask('-stack-info-frame'),ask('-break-list'),ask('-data-list-register-names'),
      ask('-data-list-register-values x 0 1 29 30 31 32'),ask('-data-read-memory-bytes "&page" '+SITE_FRAME_BYTES).then(r=>assert.equal(r.data.memory[0].contents.length,SITE_FRAME_BYTES*2))])
    mark('first inspection complete','first Pwndbg command')
    await cpuMark('first inspection')
    trace.pid=daemon.pid
    trace.pc=stopRecord.data.frame?.addr
  }
  if(launchMode==='legacy'){
    mark('console adapter ready','Pwndbg import')
    await cli('python import pwndbginit.gdbinit; pwndbginit.gdbinit.main_try()')
  }else{
    mark('core configured with target symbols','Pwndbg import')
    await cli('source /assets/pwndbg-bootstrap.py')
    if(countScans){
      await cli('python exec('+JSON.stringify(countProgram)+')')
      const found=/ZM_SCANS=(\d+)/.exec(scanOutput)
      assert.ok(found,'No measured command enumeration count')
      trace.helpAllCalls=Number(found[1])
      assert.ok(trace.helpAllCalls>0)
    }else await cli('python zm_load_pwndbg('+(launchMode==='optimized'?'True':'False')+')')
  }
  await cli("python import sys; assert 'pwndbg' in sys.modules; gdb.execute('help telescope', to_string=True); gdb.execute('help context', to_string=True)")
  const prompt=(await ask('-gdb-show prompt')).data.value
  assert.match(prompt,/pwndbg/i)
  mark('Pwndbg loaded and command verified',launchMode==='legacy'?'symbols':'attach')
  await cpuMark('Pwndbg verified')
  if(launchMode==='legacy'){
    await ask('-file-exec-and-symbols '+sitePaths.elf)
    mark('target symbols loaded','attach')
    await attachAndInspect()
  }else{
    await attachAndInspect()
    readingContext=true
    await cli('context regs')
    readingContext=false
    const plain=contextOutput.replace(/\x1b\[[0-9;:?]*[ -/]*[@-~]/g,'')
    assert.match(plain,/REGISTERS/i)
    assert.match(plain,/\bPC\b[^\n]*0x[0-9a-f]+/i)
    assert.equal((await ask('-stack-info-frame')).data.frame.addr,trace.pc)
    mark('first real Pwndbg register output','done')
  }
  await ask('-target-detach')
  await ask('-gdb-exit')
}catch(e){error=String(e);console.error(error);process.exitCode=1}
finally{
  mi?.close();daemon?.close();controller.abort()
  const files=Object.fromEntries([...byPhase].map(([name,rows])=>{
    const a=[...rows.values()].map(r=>({...r,readWaitMs:ms(r.readWaitMs)}))
    return [name,{pathCount:a.length,fileReadCount:a.filter(r=>r.reads).length,
      totals:Object.fromEntries(['attributes','open','readdir','readlink','reads','bytes','readWaitMs'].map(k=>[k,ms(a.reduce((n,r)=>n+r[k],0))])),
      topByBytes:a.filter(r=>r.bytes).sort((x,y)=>y.bytes-x.bytes).slice(0,20), topByWait:a.filter(r=>r.reads).sort((x,y)=>y.readWaitMs-x.readWaitMs).slice(0,15)}]
  }))
  const phaseDeltas=phases.map((p,i)=>({name:p.name,...Object.fromEntries(['ms','hostCpuMs','packedReadWaitMs','compressedBytes','compressedBlockReads','inflations'].map(k=>[k,ms(p[k]-(phases[i-1]?.[k]??0))]))}))
  const families=new Map()
  for(const {phase:stage,module,selfUs} of imp){const name=module.startsWith('pwndbg.')?module.split('.').slice(0,2).join('.'):module.split('.')[0]
    const key=stage+'/'+name,group=families.get(key)??{stage,name,records:0,selfUs:0};group.records++;group.selfUs+=selfUs;families.set(key,group)}
  const pluginImports=imp.filter(row=>row.phase==='Pwndbg import')
  const report={launchMode,countScans,disableCache,pluginImports:{records:pluginImports.length,selfUs:pluginImports.reduce((total,row)=>total+row.selfUs,0)},node:process.version,platform:process.platform,architecture:process.arch,importtimeEnabled:imports,method:'Single fresh VM, indexed files on local disk; verify Pwndbg over MI before attaching to the live page; elapsed/CPU are cumulative and include instrumentation. Guest /proc values are raw process ticks. Summed read wait intervals may overlap.',phases,phaseDeltas,guestGdbCpu:checks,files,imports:{records:imp.length,byFamily:[...families.values()].sort((a,b)=>b.selfUs-a.selfUs),modules:imp,topBySelf:[...imp].sort((a,b)=>b.selfUs-a.selfUs).slice(0,30),topByCumulative:[...imp].sort((a,b)=>b.cumulativeUs-a.cumulativeUs).slice(0,20)},target:trace,error}
  await writeFile(output,JSON.stringify(report,null,2)+'\n')
  console.log('Report '+output)
}
