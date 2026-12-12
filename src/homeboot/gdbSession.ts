// GNU GDB controls one native process inside one private unkernel guest.
// Pwndbg produces the context/console text. MI records drive the source gutter.
import {bounded,shut,type SDK,type VM} from '../lib/guestRuntime.ts'
import {loadGdbAssets,type GdbAssets} from './gdbAssets.ts'
import {createMi,type MiRecord,type MiValue} from './gdbMi.ts'
import type {SiteDaemon} from './siteDaemon.ts'
import {sitePaths,siteSetupCommands} from './sitePaths.ts'
import {displayFrameFs} from './displayFrameFs.ts'
import {SITE_FRAME_BYTES,decodeSiteTitle,readSiteSnapshot} from './siteFrame.ts'
import {siteFieldRange} from './siteLayout.ts'
import {titleCapacity} from './titleField.ts'
import {normalizeGdbPrompt} from './terminalColors.ts'
import {refreshForCommand,isPageWrite} from './gdbRefresh.ts'
import {nextGdbCommand} from './gdbRepeat.ts'
import {pwndbgBootstrap} from './pwndbgBootstrap.ts'
import {auditedGdbIndex,gdbLaunchCommand,guestConsoleLines,kernelProgress,miConsoleAdapter} from './guestBoot.ts'
import {createFileTimeEstimate,emptyGdbState,emptyStartup,updateStartup,type StartupUpdate,type GdbState,type ResumeKind,type StartAt,type GdbActions} from './gdbTypes.ts'

const obj=(v:MiValue|undefined):Record<string,MiValue>=> v && typeof v==='object' && !Array.isArray(v)? v:{}
const arr=(v:MiValue|undefined):MiValue[]=>Array.isArray(v)?v:[]
const str=(v:MiValue|undefined)=>typeof v==='string'?v:''
const msg=(e:unknown)=> e instanceof Error?e.message:String(e)
const quote=(s:string)=>JSON.stringify(s)
const countLog=650
// Three small fields retained by the original editor API. They form the ABI prefix.
const pageFields={title:siteFieldRange('page.title')!,tint:siteFieldRange('page.tint')!,stars:siteFieldRange('page.stars')!}
const execNames:Record<ResumeKind,string>={step:'-exec-step',next:'-exec-next',stepi:'-exec-step-instruction',continue:'-exec-continue'}
const validText=(s:string,limit:number)=>s.length>0&&s.length<=limit&&!/[\r\n\0]/.test(s)
const opPattern=/^(?:pwndbg|help|show|version|context|ctx|regs|telescope|hexdump|nearpc|vmmap|disasm|disassemble|bt|backtrace|frame|up|down|info|i|list|l|print|p|x|whatis|ptype|break|b|tbreak|clear|delete|d|disable|enable|watch|condition|continue|c|step|s|next|n|stepi|si|nexti|ni|finish|until|advance)(?:\s|\/|$)/i
const execPattern=/^(?:continue|c|step|s|next|n|stepi|si|nexti|ni|finish|until|advance)(?:\s|$)/i
export type {StartAt} from './gdbTypes.ts'
export type GdbSession=GdbActions & {close():Promise<void>;detach():Promise<void>;restart(startAt?:StartAt):Promise<void>}

export async function openGdbSession(external:AbortSignal, onState:(s:GdbState)=>void,
  load:(s:AbortSignal,report?:(event:StartupUpdate)=>void)=>Promise<GdbAssets>=loadGdbAssets,startAt:StartAt='attach',daemon?:SiteDaemon,standby=false):Promise<GdbSession>{
  external.throwIfAborted()
  if(standby&&!daemon)throw Error('Prewarming requires a running site.')
  const life=new AbortController(),signal=life.signal
  let pendingFiles:Promise<void>|undefined,guestStage:StartupUpdate|undefined
  function wait<T>(p:Promise<T>,ms=60_000){
    if(!pendingFiles)return bounded(p,signal,ms,'Debugger timed out.')
    // HTTP requests own their stall timeouts. Guest work may be blocked on
    // an active download; start its ordinary deadline once the files are ready.
    const deadline=pendingFiles.then(()=>bounded(p,signal,ms,'Debugger timed out.'))
    return bounded(Promise.race([p,deadline]),signal)
  }
  let vm:VM|undefined,mi:ReturnType<typeof createMi>|undefined,state=emptyGdbState()
  let memoryExpr='&page',regNames:string[]=[],ready=false,refreshId=0,seenStop=0
  const listeners=new Set<{stopOnly:boolean;resolve:()=>void;reject:(e:unknown)=>void}>()
  function outcome(stopOnly=false){
    let item!: {stopOnly:boolean;resolve:()=>void;reject:(e:unknown)=>void}
    const promise=new Promise<void>((resolve,reject)=>{item={stopOnly,resolve,reject};listeners.add(item)})
    void promise.catch(()=>{})
    return {promise,off:()=>listeners.delete(item)}
  }
  function announce(stopped:boolean){
    for(const item of listeners)if(stopped||!item.stopOnly){listeners.delete(item);item.resolve()}
  }
  let targetReady=false,wakeOnResume=false,stopping=false,pauseTask:Promise<void>|undefined,detaching:Promise<void>|undefined
  let unsubscribe:(()=>void)|undefined, parked=false,muting=false,attached=false,retiring=false
  let lastPid:number|undefined,localFrame:string|null=null,expectedPid:number|null=null
  let closing:Promise<void>|undefined,restarting:Promise<void>|undefined,activeAction:Promise<void>|undefined


  // On -S the old daemon is briefly stopped only so GDB can replace it.
  // Never expose that transient stop as the new program's first prompt.
  let replacing=false
  let pendingLog:string[]=[],logTimer:ReturnType<typeof setTimeout>|undefined
  function clearLogTimer(){if(logTimer!==undefined)clearTimeout(logTimer);logTimer=undefined}
  signal.addEventListener('abort',()=>{clearLogTimer();pendingLog=[]},{once:true})
  function patch(delta:Partial<GdbState>){
    if(signal.aborted)return
    if(pendingLog.length){
      clearLogTimer()
      delta={...delta,log:[...state.log,...pendingLog].slice(-countLog)}
      pendingLog=[]
    }
    if(Object.keys(delta).length){state={...state,...delta};if(!replacing||state.status==='error')onState(state)}
  }
  function log(s:string){
    if(!s||signal.aborted)return
    const lines=s.replace(/\r\n?/g,'\n').replace(/\n$/,'').split('\n').slice(-countLog)
    pendingLog.push(...lines)
    if(pendingLog.length>countLog)pendingLog.splice(0,pendingLog.length-countLog)
    // Console output can arrive as hundreds of MI stream records in one
    // response. Flush accumulated lines with the next state change or frame.
    logTimer??=setTimeout(()=>{logTimer=undefined;patch({})},32)
  }
  function stopTransport(reason?:unknown){if(signal.aborted)return;life.abort(reason);external.removeEventListener('abort',close);unsubscribe?.();for(const l of listeners)l.reject(signal.reason);listeners.clear();mi?.close();if(vm&&!daemon)shut(vm)}
  function fail(e:unknown){if(!signal.aborted){if(!parked)patch({status:'error',error:msg(e),busy:false,livePageHex:null});stopTransport(e)}}
  // Final disposal is distinct from the panel's normal Detach. No restart is
  // allowed after this point, and a borrowed site kernel remains alive.
  function close():Promise<void>{
    if(closing)return closing
    if(signal.aborted)return Promise.resolve()
    if(!mi||(!ready&&!parked&&!detaching&&!restarting)){stopTransport();return Promise.resolve()}
    closing=Promise.resolve().then(async()=>{
      try{await detach()}catch{ /* Retry a detach before asking GDB to quit. */ }
      if(attached&&!signal.aborted){
        muting=true
        try{await ask('-target-detach');attached=false}catch{ /* Broken transport. */ }
      }
      if(!signal.aborted)await ask('-gdb-exit')
    }).catch(()=>{}).finally(stopTransport)
    return closing
  }
  external.addEventListener('abort',close,{once:true})
  const ask=(cmd:string)=>mi!.request(cmd,90_000,pendingFiles)
  const cli=(cmd:string,timeoutMs=90_000)=>mi!.request('-interpreter-exec console '+quote(cmd),timeoutMs,pendingFiles)
  const readPrompt=async()=>normalizeGdbPrompt(str((await ask('-gdb-show prompt')).data.value)).trimEnd()
  let pointsRevision=0,pointsReadRevision=-1,mutationRevision=0,cachedPoints:GdbState['breakpoints']=[]
  let registerIds:number[]=[]
  function resetInspection(){
    pointsRevision++;pointsReadRevision=-1;cachedPoints=[]
    replacing=false;targetReady=false;wakeOnResume=false;memoryExpr='&page';refreshId++;seenStop=0
    pendingLog=[];clearLogTimer()
  }
  async function points(){
    const revision=pointsRevision
    if(pointsReadRevision===revision)return cachedPoints
    const r=await ask('-break-list')
    const result=arr(obj(r.data.BreakpointTable).body).map(v=>{
      const b=obj(obj(v).bkpt??v)
      const file=str(b.fullname)||str(b.file)
      return {id:str(b.number),line:/(?:^|\/)zm\.c$/.test(file)?Number(str(b.line))||null:null,address:str(b.addr)}
    }).filter(b=>!!b.id)
    if(revision===pointsRevision){cachedPoints=result;pointsReadRevision=revision}
    return result
  }
  async function memory(expr:string,size=expr==='&page'?titleCapacity:32){
    const r=await ask('-data-read-memory-bytes '+quote(expr)+' '+size)
    const b=obj(arr(r.data.memory)[0]),hex=str(b.contents),address=str(b.begin)
    if(!address||hex.length % 2 !== 0||!/^[\da-f]+$/i.test(hex))throw Error('No readable memory at '+expr+'.')
    return {expr,hex,address}
  }
  async function regs(){
    if(!regNames.length){
      regNames=arr((await ask('-data-list-register-names')).data['register-names']).map(str)
      registerIds=regNames.map((n,i)=>/^(?:x(?:[0-9]|[12][0-9]|30)|fp|lr|sp|pc|cpsr)$/.test(n)?i:-1).filter(i=>i>=0)
    }
    if(!registerIds.length)return []
    const r=await ask('-data-list-register-values x '+registerIds.join(' '))
    return arr(r.data['register-values']).map(v=>{const n=obj(v);return {name:regNames[Number(str(n.number))],value:str(n.value)}})
  }
  async function readMemory(){
    try{return await memory(memoryExpr)}catch(e){log(msg(e));return null}
  }
  async function readPageMemory(){
    try{
      const m=await memory('&page',SITE_FRAME_BYTES)
      if(m.hex.length !== SITE_FRAME_BYTES*2)throw Error('Incomplete read of the live site.')
      return m
    }catch(e){log(msg(e));return null}
  }
  async function readViews(){
    // One read supplies both the site preview and the raw title byte window.
    if(memoryExpr==='&page'){
      const live=await readPageMemory()
      return {livePageHex:live?.hex??null,memory:live?{...live,hex:live.hex.slice(0,titleCapacity*2)}:null}
    }
    const [live,inspected]=await Promise.all([readPageMemory(),readMemory()])
    return {livePageHex:live?.hex??null,memory:inspected}
  }
  async function sync(frame?:MiValue){
    const id=++refreshId
    const [f,breaks,registers,views]=await Promise.all([
      frame?obj(frame):ask('-stack-info-frame').then(r=>obj(r.data.frame)),
      points(),regs(),readViews(),
    ])
    if(id!==refreshId||signal.aborted)return
    patch({status:'stopped',func:str(f.func),address:str(f.addr),line:/zm\.c$/.test(str(f.file)||str(f.fullname))?Number(str(f.line))||null:null,
      registers,breakpoints:breaks,...views,busy:!!activeAction})
  }
  async function onStop(r:MiRecord){
    const reason=str(r.data.reason)
    if(reason.startsWith('exited')){
      if(reason!=='exited-normally')throw Error('zm.md exited abnormally: '+reason)
      targetReady=false;attached=false
      patch({status:'exited',busy:false,repeatCommand:'',line:null,address:'',func:'',registers:[],memory:null,livePageHex:null})
    }else await sync(r.data.frame)
  }
  // This callback runs when a complete frame has actually crossed the guest
  // mount. It is independent of MI and can arrive before a CLI command replies.
  function acceptFrame(hex:string){
    if(signal.aborted||killing)return
    const changed = hex !== state.frameHex
    const snapshot = changed ? readSiteSnapshot(hex) : null
    if(changed && !snapshot)return
    if(!daemon)localFrame=hex
    if(parked||muting)return
    targetReady=true
    const delta:Partial<GdbState>={}
    if(snapshot){delta.frameHex=hex;delta.title=decodeSiteTitle(snapshot)}
    if(state.status==='running'&&state.busy!==!!pauseTask)delta.busy=!!pauseTask
    patch(delta)
    announce(false)
  }
  const display=displayFrameFs(acceptFrame,signal)
  function record(r:MiRecord){
    if(parked||muting||(killing&&r.kind==='*'))return
    if(r.text){log(r.text);return}
    if(r.kind==='='&&r.cls==='thread-group-started'){
      const pid=Number(str(r.data.pid))
      if(Number.isSafeInteger(pid)&&pid>0&&(expectedPid===null||pid===expectedPid)){
        if(!daemon&&lastPid!==pid){display.reset();localFrame=null}
        attached=true;lastPid=pid;expectedPid=null;daemon?.setPid(pid);patch({inferiorPid:String(pid),repeatCommand:''})
      }
    }
    // An earlier inferior's async records cannot complete a new attachment.
    if(r.kind==='*'&&expectedPid!==null)return
    if(r.kind==='=' && /^breakpoint-(created|modified|deleted)$/.test(r.cls))pointsRevision++
    if(r.kind==='=' && /^(?:memory|register)-changed$/.test(r.cls))mutationRevision++
    if(r.kind==='*'&&r.cls==='running'){
      patch({status:'running',busy:!!pauseTask,line:null,func:'',address:'',memory:null,registers:[],livePageHex:null})
      if((detaching||restarting)&&activeAction)void pause().catch(()=>{})
    }
    if(r.kind==='*'&&r.cls==='stopped'){
      seenStop++;stopping=true
      void onStop(r).then(()=>{stopping=false;announce(true)},fail)
    }
  }
  async function sendEvent(event:'r'|'p'){
    const r=await wait(vm!.exec('sh',['-c','printf '+event+' > '+sitePaths.events]))
    if(r.exitCode!==0)throw Error(r.stderr||'Could not wake zm.md.')
  }
  async function execute(command:string,initial=false){
    if(!initial&&wakeOnResume){
      // An attached process may already be blocked in a FIFO read. Queue one
      // redraw before resuming, and let Linux choose the next real stop.
      await sendEvent('r');wakeOnResume=false
    }
    const result=outcome(initial)
    try {
      // CLI continue may not acknowledge until the *next stop*. The frame
      // publication also completes the UI action and leaves Pause available.
      const accepted=ask(command).then(()=>result.promise)
      const finished=Promise.race([accepted,result.promise])
      if(initial)await wait(finished,120_000)
      else await finished
    }finally{result.off()}
  }
  function pause():Promise<void>{
    if(pauseTask)return pauseTask
    if(!ready||signal.aborted||state.status!=='running')return Promise.resolve()
    const stopped=outcome(true),first=!targetReady?outcome():undefined
    pauseTask=Promise.resolve().then(async()=>{
      // A click on the first *running record may precede opening the FIFO.
      // First frame proves the target holds its O_RDWR descriptor; a real
      // breakpoint can instead satisfy the request without sending a byte.
      if(first){
        // In advanced entry mode the target may not even have opened the
        // event FIFO yet. A native MI interrupt can stop it at any instruction.
        if(!stopping&&state.status==='running')void ask('-exec-interrupt').catch(e=>{if(!signal.aborted)log(msg(e))})
        await first.promise
      }
      if(stopping||state.status!=='running'){await stopped.promise;return}
      const sent=sendEvent('p').then(()=>stopped.promise)
      await wait(Promise.race([sent,stopped.promise]),60_000)
    }).finally(()=>{
      first?.off();stopped.off();pauseTask=undefined
      if(!signal.aborted && state.status==='running')patch({busy:false})
    })
    patch({busy:true})
    return pauseTask
  }
  function detach():Promise<void>{
    if(detaching)return detaching
    if(signal.aborted||parked&&!restarting)return Promise.resolve()
    const previous=restarting,operation=activeAction
    detaching=Promise.resolve().then(async()=>{
      if(previous)await previous
      if(parked||signal.aborted)return
      if(state.status==='running')await pause()
      if(operation)await operation
      if(state.status==='running')await pause()
      if(attached){
        if(wakeOnResume){await sendEvent('r');wakeOnResume=false}
        // GDB may report a final group-exited/running record for detach.
        // The daemon still exists and controls its own event loop.
        muting=true
        try{await ask('-target-detach');attached=false}
        catch(error){muting=false;throw error}
      }
      parked=true;ready=false;muting=false
      unsubscribe?.();unsubscribe=undefined
      resetInspection()
    }).finally(()=>{detaching=undefined})
    return detaching
  }
  // Only an accepted action can arm Enter. Publish its continuation together
  // with the ready prompt, never while the previous stop is being refreshed.
  function action(fn:()=>Promise<string|void>,strict=false):Promise<void>{
    if(!ready||detaching||closing||restarting||activeAction||signal.aborted||state.status!=='stopped'||state.busy){
      return strict?Promise.reject(Error('Wait for the debugger to stop before editing the page.')):Promise.resolve()
    }
    const pid=state.inferiorPid
    let repeatCommand=''
    patch({busy:true,repeatCommand:''})
    const work=Promise.resolve().then(fn).then(next=>{
      if(next&&pid&&pid===state.inferiorPid)repeatCommand=next
    },e=>{if(!signal.aborted)log(msg(e));if(strict)throw e})
    activeAction=work.finally(()=>{
      activeAction=undefined
      if(parked)return
      if(detaching||restarting||closing)repeatCommand=''
      if(state.status==='stopped')patch({busy:false,repeatCommand})
      else if(state.status==='running'&&repeatCommand)patch({repeatCommand})
    })
    return activeAction
  }
  let killing=false
  let bootLog:string[]=[], bootTimer:ReturnType<typeof setTimeout>|undefined
  let startupStatsTimer:ReturnType<typeof setInterval>|undefined, lastByteUpdate=0
  function stopStartupStats(){clearInterval(startupStatsTimer);startupStatsTimer=undefined}
  const flushBoot=()=>{
    if(bootTimer!==undefined)clearTimeout(bootTimer)
    bootTimer=undefined
    if(!signal.aborted && bootLog.length){const lines=bootLog;bootLog=[];patch({startup:updateStartup(state.startup,{lines})})}
  }
  const estimateFiles=createFileTimeEstimate()
  function report(event:StartupUpdate){
    if(signal.aborted||state.status!=='loading')return
    if(pendingFiles&&event.stage&&event.stage!=='download'){
      guestStage=event
      event={lines:event.lines}
    }
    if(event.lines?.length){bootLog=bootLog.concat(event.lines).slice(-48)}
    if(event.stage!==undefined||event.detail!==undefined||event.loadedBytes!==undefined){
      // Byte callbacks can arrive many times in one paint. Always publish a
      // stage change and a completed transfer immediately.
      if(event.loadedBytes!==undefined){
        const now=performance.now()
        if(event.stage===state.startup.stage && event.detail===state.startup.detail &&
          event.loadedBytes!==event.totalBytes && now-lastByteUpdate<100)return
        lastByteUpdate=now
        if(event.stage==='download'&&event.totalBytes){
          event={...event,estimatedFileFinish:estimateFiles(Date.now(),event.loadedBytes,event.totalBytes,event.persistentBytesRead)}
        }
      }
      const lines=bootLog;bootLog=[]
      const startup=updateStartup(state.startup,{...event,lines})
      if(startup!==state.startup)patch({startup})
    }else if(bootLog.length && bootTimer===undefined)bootTimer=setTimeout(flushBoot,100)
  }
  signal.addEventListener('abort',()=>{stopStartupStats();clearTimeout(bootTimer);bootLog=[]},{once:true})
  const serial=guestConsoleLines(lines=>report({lines}))
  const entry=async()=>{
    // At the very first instruction the ELF's own unlink calls have not yet
    // run. Remove only this target's previous outputs before starting it.
    if(sitePaths.sessionFiles.length){
      const cleaned=await wait(vm!.exec('rm',['-f',...sitePaths.sessionFiles]))
      if(cleaned.exitCode!==0)throw Error(cleaned.stderr||'Could not reset site output.')
    }
    await ask('-break-insert -t *_start')
    await execute('-exec-run',true)
  }
  const attach=async(pid:number,forReplacement=false)=>{
    if(!Number.isSafeInteger(pid)||pid<1)throw Error('Missing resident zm.md PID.')
    expectedPid=pid;replacing=forReplacement
    try{await execute('-target-attach '+pid,true)}finally{expectedPid=null}
    if(state.inferiorPid!==String(pid))throw Error('GDB attached to an unexpected process.')
    wakeOnResume=true
  }
  try{
    // The loader times out stalled HTTP requests; active transfers can take minutes.
    const assets=await bounded(daemon?daemon.getAssets(load,report):load(signal,report),signal),{sdk,elf,source}=assets
    const indexed=assets.variant==='indexed',portable=assets.variant==='portable'
    if(assets.variant==='indexed'&&assets.startupReady){
      pendingFiles=assets.startupReady
      void pendingFiles.then(()=>{
        pendingFiles=undefined
        if(guestStage)report(guestStage)
      },fail)
    }
    patch({source,startAt})
    if(!daemon){
      const support=await wait(sdk.checkSupport())
      if(!support.ok)throw Error(support.problems.join(' ')||'This browser cannot start Linux.')
    }
    report({stage:daemon?'connect':'boot',detail:daemon?'Connecting to the running site':'Starting Unkernel'})
    const sharedFiles:Record<string,Uint8Array>={'pwndbg-bootstrap.py':new TextEncoder().encode(pwndbgBootstrap),'mi-console.py':new TextEncoder().encode(miConsoleAdapter),'zm.md':elf,'zm.c':new TextEncoder().encode(source)}
    if(assets.variant!=='indexed')sharedFiles['root.tar.gz']=assets.overlay
    const mounts:NonNullable<Parameters<SDK['createKernel']>[0]['mounts']>={'/assets':sharedFiles,'/display':{fs:display,readOnly:false}}
    if(assets.variant==='indexed')mounts['/opt/pwndbg']={fs:assets.runtimeFs,readOnly:true}
    const startKernel=daemon?(async()=>{await daemon.attachRuntime(assets);return vm=daemon.vm})():sdk.createKernel({cpus:1,memoryMiB:indexed?768:2048,signal,mounts,
      worker:typeof window!=='undefined'&&typeof Worker==='function'&&/^https?:$/.test(window.location.protocol),
      onProgress:p=>{if(state.startup.stage==='boot')report(kernelProgress(p))},
      onOutput:bytes=>{if(state.status==='loading')serial(bytes)}
    }).then(k=>{if(signal.aborted){shut(k);signal.throwIfAborted()}return vm=k})
    const kernel=await wait(startKernel,120_000)
    if(daemon&&!standby){unsubscribe=daemon.subscribe(acceptFrame);acceptFrame(daemon.frameHex)}
    report({stage:'prepare',detail:indexed?'Mounting the read-only runtime': 'Unpacking Pwndbg in Linux'})
    const setupCommands=['set -e','umask 022']
    if(!daemon)setupCommands.push(...siteSetupCommands())
    const archive=(daemon?'/assets-pkg':'/assets')+'/root.tar.gz'
    if(assets.variant==='indexed'){
      setupCommands.push('mkdir -p /lib','test -e /lib/ld-linux-aarch64.so.1 || ln -s "$1" /lib/ld-linux-aarch64.so.1')
    }else if(portable){
      setupCommands.push('mkdir -p /opt /lib','if ! test -f /run/zm.md/.pwndbg-portable-ready; then tar -xJf '+archive+' -C /opt && test -x /opt/pwndbg/bin/gdb && touch /run/zm.md/.pwndbg-portable-ready; fi',
        'if ! test -e /lib/ld-linux-aarch64.so.1; then so=$(find /opt/pwndbg -name ld-linux-aarch64.so.1 | head -n 1); test -n "$so" && ln -s "$so" /lib/ld-linux-aarch64.so.1; fi')
    }else setupCommands.push('if ! test -f /run/zm.md/.pwndbg-overlay-ready; then tar -xzf '+archive+' -C / && test -x /opt/pwndbg/bin/gdb && touch /run/zm.md/.pwndbg-overlay-ready; fi')
    const root='/opt/pwndbg'
    setupCommands.push('test -e /usr/bin/env || ln -s /bin/busybox /usr/bin/env',
      'test -x '+root+'/bin/gdb','dmesg 2>/dev/null | tail -n 10')
    const setup=await wait(kernel.exec('sh',['-c',setupCommands.join('; '),'setup',assets.variant==='indexed'?assets.interp:'']),300_000)
    if(setup.exitCode!==0)throw Error(setup.stderr.trim()||'Could not prepare the Linux ARM64 Pwndbg package.')
    if(setup.stdout)report({lines:setup.stdout.trim().split('\n').filter(Boolean).map(line=>'[dmesg] '+line)})
    let existing=daemon?.pid
    if(!daemon&&startAt==='attach'){
      const frame=outcome()
      try{
        const resident=await wait(kernel.spawn(sitePaths.elf,[],{pty:false}))
        existing=resident.pid;lastPid=existing
        await wait(Promise.race([frame.promise,resident.ended.then(()=>{throw Error('zm.md exited before its first frame.')})]))
      }finally{frame.off()}
      if(!existing)throw Error('Linux did not return the resident zm.md PID.')
    }
    let startingPlugin=false
    const reportDebuggerProgress=()=>{
      const stage=startingPlugin?'pwndbg':'debugger'
      if(assets.variant!=='indexed'||assets.hasPreparedStartup){
        report({stage,detail:startingPlugin?'Initializing the Pwndbg plugin':'Launching the debugger in Linux'})
        return
      }
      const {bytesLoaded,chunksLoaded,persistentBytesRead}=assets.stats
      const previous=state.startup
      if(previous.stage===stage && previous.loadedBytes===bytesLoaded && previous.persistentBytesRead===persistentBytesRead)return
      report({stage,detail:`${chunksLoaded} runtime blocks read`,loadedBytes:bytesLoaded,persistentBytesRead})
    }
    reportDebuggerProgress()
    if(assets.variant==='indexed'&&!assets.hasPreparedStartup)startupStatsTimer=setInterval(reportDebuggerProgress,500)
    const {child,stopLaunch}=await wait(kernel.spawn('/bin/env',gdbLaunchCommand(root,assets.variant==='indexed'?assets.indexSha256:undefined),{pty:false}).then(child=>{
      const stopLaunch=()=>{try{child.kill?.()}catch{ /* The launcher may already have exited. */ }}
      if(signal.aborted){stopLaunch();signal.throwIfAborted()}
      signal.addEventListener('abort',stopLaunch,{once:true})
      return {child,stopLaunch}
    }),90_000)
    void child.ended.catch(()=>{})
    mi=createMi(child,{onRecord:r=>{
      if(r.text && state.status==='loading')report({lines:r.text.trimEnd().split('\n').filter(Boolean).map(v=>'[gdb] '+v)})
      record(r)
    },onClose:e=>{if(!closing&&!retiring)fail(e)}})
    // Initialize the real extension before GDB takes control of the site.
    // If it fails the page keeps running and no bare prompt is published.
    await mi.request('-gdb-set pagination off',300_000,pendingFiles);await ask('-gdb-set confirm off')
    startingPlugin=true
    reportDebuggerProgress()
    let prompt:string
    try{
      await cli('source /assets/pwndbg-bootstrap.py')
      await cli('python zm_load_pwndbg('+(assets.variant==='indexed'&&assets.indexSha256===auditedGdbIndex?'True':'False')+')',300_000)
      await cli("python import sys, gdb; assert 'pwndbg' in sys.modules, 'Pwndbg did not load'; gdb.execute('help telescope', to_string=True); gdb.execute('help context', to_string=True)")
      prompt=await readPrompt()
      if(!/pwndbg/i.test(prompt))throw Error('The Pwndbg prompt was not initialized.')
      if(pendingFiles)await bounded(pendingFiles,signal)
      patch({prompt,pluginStatus:'ready'})
    }catch(error){
      if(signal.aborted)throw error
      patch({pluginStatus:'failed'})
      retiring=true
      try{await mi.request('-gdb-exit',3000)}catch{ /* The child can close stdout before acknowledging exit. */ }
      throw Error('Pwndbg could not be loaded: '+msg(error))
    }
    await cli('handle SIGTRAP stop nopass')
    await ask('-gdb-set mi-async on')
    await ask('-gdb-set startup-with-shell off')
    await ask('-gdb-set disable-randomization off')
    stopStartupStats()
    signal.removeEventListener('abort',stopLaunch)
    if(standby){
      // No inferior has been selected. Leave the verified MI child asleep on
      // its input pipe. The first foreground request takes the existing
      // parked-session path and looks up the daemon's PID at that moment.
      parked=true
    }else{
      report({stage:startAt==='attach'?'attach':'entry',detail:startAt==='attach'?'Attaching to the running zm.md':'Running to the ELF entry point'})
      if(existing!==undefined){
        await attach(existing,startAt==='entry')
        if(startAt==='entry'){
          killing=true;try{await cli('kill')}finally{killing=false}
          resetInspection()
          patch({...emptyGdbState(),prompt,pluginStatus:'ready',source,startAt,startup:state.startup})
          await entry()
        }
      }else await entry()
    }
    flushBoot()
    ready=!parked
    const restart=(location:StartAt='attach'):Promise<void>=>{
      if(closing||signal.aborted)return Promise.reject(Error('This GDB session has closed.'))
      if(restarting)return restarting
      const previous=detaching,operation=activeAction
      restarting=Promise.resolve().then(async()=>{
        if(previous)await previous
        if(operation){
          if(state.status==='running')await pause()
          await operation
        }
        if(parked){
          const pid=daemon?.pid??lastPid
          if(!pid)throw Error('Missing resident zm.md PID.')
          // Fence any terminal MI records from the previous attach before
          // accepting notifications for this one. GDB itself stays asleep
          // between visits; its Pwndbg modules and user breakpoints persist.
          await ask('-list-thread-groups')
          resetInspection();parked=false;muting=false
          patch({...emptyGdbState(),prompt,pluginStatus:state.pluginStatus,source,startAt:location,startup:updateStartup(emptyStartup(),{stage:'attach',detail:'Reattaching Pwndbg to zm.md'})})
          if(daemon)unsubscribe=daemon.subscribe(acceptFrame)
          const frame=daemon?.frameHex??localFrame
          if(frame)acceptFrame(frame)
          await attach(pid,location==='entry');ready=true
        }
        if(state.status==='running')await pause()
        if(!ready||signal.aborted||state.busy||!['stopped','exited'].includes(state.status))throw Error('The debugger is busy.')
        if(location==='attach'){
          if(state.status!=='stopped')throw Error('The resident process has exited. Use -S to start it again.')
          patch({startAt:location,busy:false});return
        }
        const wasStopped=state.status==='stopped'
        ready=false
        resetInspection()
        patch({...emptyGdbState(),prompt,pluginStatus:state.pluginStatus,source,startAt:location,startup:updateStartup(emptyStartup(),{stage:'restart',detail:'Reusing Linux and Pwndbg'})})
        if(wasStopped){killing=true;try{await cli('kill');attached=false}finally{killing=false}}
        const old=await points()
        if(old.length)await ask('-break-delete '+old.map(b=>b.id).join(' '))
        pointsRevision++
        report({stage:'entry',detail:'Running to a fresh breakpoint'})
        await entry();flushBoot();ready=true
      }).catch(async error=>{
        // A failed attachment is not reusable. Release any ptrace ownership
        // before the supervisor attempts a new client on this same daemon.
        muting=true;retiring=true
        if(!signal.aborted&&attached){try{await ask('-target-detach');attached=false}catch{ /* MI may already be gone. */ }}
        if(!signal.aborted){try{await ask('-gdb-exit')}catch{ /* EOF may win. */ }}
        fail(error);throw error
      }).finally(()=>{restarting=undefined})
      return restarting
    }
    return {close,detach,pause,restart,
      async complete(prefix){
        if(!ready||parked||detaching||closing||restarting||state.status!=='stopped'||state.busy||
          !validText(prefix,512)||/[\p{Cc}]/u.test(prefix))return []
        const text=prefix.trimStart(),indent=prefix.slice(0,prefix.length-text.length)
        if(!text)return []
        // Use MI's completion request, not an interpreter command: no echo,
        // execution, value-history update or interruption of the prompt.
        const {data}=await ask('-complete '+quote(text))
        const results=arr(data.matches).map(str)
        if(!results.length&&data.completion)results.push(str(data.completion))
        return results.filter(line=>line.startsWith(text)&&(opPattern.test(line)||/^set(?:$| var)/.test(line)))
          .map(line=>indent+line)
      },
      resume(kind){return action(async()=>{await execute(execNames[kind]);return kind})},
      inspect(expr){return action(async()=>{if(!validText(expr,250))throw Error('Invalid address expression.');const m=await memory(expr);memoryExpr=expr;patch({memory:m})})},
      writePage(field,hex){return action(async()=>{
        if(!Object.hasOwn(pageFields,field))throw Error('Unknown page field.')
        const {offset,size:bytes}=pageFields[field]
        if(typeof hex!=='string'||hex.length!==bytes*2||!/^[\da-f]+$/i.test(hex))throw Error('Invalid bytes for page.'+field+'.')
        const values=hex.match(/../g)!.map(b=>parseInt(b,16))
        const rhs=values.length===1?String(values[0]):'{'+values.join(', ')+'}'
        const cmd='set var page.'+field+' = '+rhs
        log((state.prompt||'')+' '+cmd)
        await cli(cmd)
        const views=await readViews()
        patch(views)
        if(views.livePageHex?.slice(2*offset,2*(offset+bytes)).toLowerCase()!==hex.toLowerCase())
          throw Error('Could not verify the write to page.'+field+'.')
      },true)},
      toggleBreak(line){return action(async()=>{
        if(!Number.isInteger(line)||line<1||line>source.split('\n').length)throw Error('Invalid source line.')
        const existing=state.breakpoints.find(b=>b.line===line)
        await ask(existing?'-break-delete '+existing.id:'-break-insert '+quote('zm.c:'+line))
        pointsRevision++
        patch({breakpoints:await points()})
      })},
      command(input){
        const typed=input.trim(),text=typed||state.repeatCommand
        if(!text)return Promise.resolve()
        return action(async()=>{
          if(!validText(text,text.startsWith('set ')?49152:512))throw Error('Enter one GDB command within the input limit.')
          log((state.prompt||'')+(typed?' '+typed:''))
          if(!opPattern.test(text)&&!isPageWrite(text))throw Error('This session debugs zm.md. Use break, context, telescope, x, or set var page.')
          if(execPattern.test(text)){
            await execute('-interpreter-exec console '+quote(text))
            return nextGdbCommand(text)
          }
          const n=seenStop,mutation=mutationRevision,impact=refreshForCommand(text)
          try {await cli(text)}
          finally {
            // A compound GDB expression can have already changed memory when
            // its later evaluation fails. Reconcile even on an MI error.
            if(n===seenStop&&!signal.aborted){
              if(impact==='all'||(impact!=='memory'&&mutationRevision!==mutation)){
                pointsRevision++;await sync()
              }else if(impact==='breakpoints'){pointsRevision++;patch({breakpoints:await points()})}
              else if(impact==='memory')patch(await readViews())
              else if(impact==='frame')await sync()
              // Even read-only CLI commands can change GDB's value history.
              else if(/\$(?:_+|\$?\d*)(?![\w$])/.test(memoryExpr))patch({memory:await readMemory()})
            }
          }
          if(mutation===mutationRevision)return nextGdbCommand(text,impact)
        })
      }
    }
  }catch(e){if(!signal.aborted)fail(e);throw signal.reason??e}
}
