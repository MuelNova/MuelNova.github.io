import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import type {PaintDraft} from './displayFrameFs'
import type {Miss} from './presentation.ts'
import {decodeSiteFrame,readSiteSnapshot} from './siteFrame'
import {publicPageBytes,siteFieldRange} from './siteLayout'
import {emptyGdbState,updateStartup,type GdbActions,type GdbDesk,type GdbState} from './gdbTypes'
import type {SiteDaemon} from './siteDaemon'
import {createHomeDaemonLease} from './homeDaemonLease'
import {createHomeDebuggerLifecycle} from './homeDebuggerLifecycle'
import {canSpeculate,rememberDebuggerUse,scheduleDebuggerPrewarm} from './debuggerPrewarm'

const starsAt = 2 * siteFieldRange('page.stars')!.offset
type Display = {committed:string|null;paint:PaintDraft|null;take?:number;miss?:Miss}

export function useHomeBoot(){
  const [state,setState]=useState<GdbState|null>(null)
  const [display,setDisplay]=useState<Display>({committed:null,paint:null})
  const sawExposure=useRef(false)
  const nextSuggestion=useRef(0)
  const [suggestedCommand,setSuggested]=useState<{id:number;text:string}>()
  const [minimized,setMinimized]=useState(false)
  const [consoleOpen,setConsoleOpen]=useState(false)
  const [consoleStarted,setConsoleStarted]=useState(false)
  const openConsole=useCallback(()=>{
    performance.mark?.('zm:console-open')
    setConsoleStarted(true);setConsoleOpen(true);setMinimized(false)
  },[])
  const closeConsole=useCallback(()=>{setConsoleOpen(false);setMinimized(false)},[])
  const [resident,setResident]=useState<SiteDaemon|null>(null)
  const [daemon]=useState(()=>createHomeDaemonLease(async(signal,onFrame)=>{
    const {startSiteDaemon}=await import('./siteDaemon')
    return startSiteDaemon(signal,onFrame)
  },{
    frame(hex){
      // A paused edit isn't a new photograph. Only a completed redraw can
      // miss, even if it publishes exactly the same bytes as the last one.
      const exposed=sawExposure.current
      sawExposure.current=false
      setDisplay(old=>{
        const same=old.committed===(hex||null)
        if (hex.startsWith('00',starsAt) && (old.paint || old.committed) && (!same || old.take || exposed))
          return {committed:hex,paint:null,take:(old.take??0)+1,miss:exposed?'almost':'late'}
        return !old.paint&&same ? old : {committed:hex||null,paint:null}
      })
    },
    paint(draft){sawExposure.current=false;setDisplay({committed:null,paint:draft})},
    ready(daemon){performance.mark?.('zm:page-live');setResident(daemon)},
  }))
  const [lifecycle]=useState(()=>createHomeDebuggerLifecycle(async(signal,update,_loader,startAt,standby)=>{
    const [process, {openGdbSession}] = await Promise.all([
      daemon.acquire(),
      import('./gdbSession'),
    ])
    signal.throwIfAborted()
    return openGdbSession(signal,update,undefined,startAt,process,standby)
  },{
    begin(startAt,warm){
      performance.mark?.('zm:debug-request')
      if(startAt==='entry')daemon.beginEntry()
      setConsoleOpen(true);setSuggested(undefined);setMinimized(false)
      const initial=emptyGdbState()
      if(warm)initial.startup=updateStartup(initial.startup,startAt==='entry'
        ?{stage:'restart',detail:'Restarting the page process with the existing debugger'}
        :{stage:'attach',detail:'Reattaching the existing debugger'})
      setState({...initial,startAt})
    },
    update:setState,
    error(e){daemon.cancelEntry(daemon.entryToken());setState(s=>({...s??emptyGdbState(),status:'error',busy:false,error:e instanceof Error?e.message:'Could not start Pwndbg.'}))},
  }))
  const remembered=useRef(false)
  const atPrompt=state?.status==='stopped'&&state.pluginStatus==='ready'&&!!state.inferiorPid&&!state.busy
  const startupStage=state?.status==='loading'?state.startup.stage:null
  useEffect(()=>{
    if(startupStage)performance.mark?.('zm:startup:'+startupStage)
  },[startupStage])
  useEffect(()=>{
    if(atPrompt&&!remembered.current){
      performance.mark?.('zm:prompt-ready')
      remembered.current=true
      rememberDebuggerUse(window)
    }
  },[atPrompt])
  const previewConsole=useCallback(()=>{
    if(!document.hidden&&canSpeculate(window))void daemon.acquire().catch(()=>{})
  },[daemon])
  const previewDebugger=useCallback(()=>{
    if(resident&&!document.hidden)scheduleDebuggerPrewarm(window,resident.signal,true,lifecycle.prewarm)
  },[resident,lifecycle])
  useEffect(()=>{
    let visit:AbortController|undefined
    const showPage=()=>{
      if(visit)return
      visit=new AbortController()
      const {signal}=visit
      // The single-file demos ship Linux inline and deliberately start live.
      if(location.protocol==='file:'){
        void daemon.acquire().catch(()=>{})
        return
      }
      scheduleDebuggerPrewarm(window,signal,false,async()=>{
        const process=await daemon.acquire()
        if(!signal.aborted&&!process.signal.aborted&&!document.hidden&&canSpeculate(window))
          await lifecycle.prewarm()
      })
    }
    const release=()=>{
      visit?.abort();visit=undefined
      lifecycle.release();daemon.release()
    }
    const hidePage=()=>{
      release();remembered.current=false
      sawExposure.current=false
      setConsoleStarted(false);setConsoleOpen(false);setMinimized(false)
      setResident(null);setDisplay({committed:null,paint:null});setState(null)
    }
    showPage()
    window.addEventListener('pagehide',hidePage)
    window.addEventListener('pageshow',showPage)
    return ()=>{
      window.removeEventListener('pagehide',hidePage)
      window.removeEventListener('pageshow',showPage)
      release()
    }
  },[lifecycle,daemon])
  useEffect(()=>{
    if(resident&&consoleOpen&&location.protocol==='file:')
      return scheduleDebuggerPrewarm(window,resident.signal,true,lifecycle.prewarm)
  },[resident,consoleOpen,lifecycle])
  function close(){
    const entry=daemon.entryToken()
    void lifecycle.detach().then(()=>daemon.cancelEntry(entry));setState(null)
  }
  const actions=useMemo<GdbActions>(()=>({
    complete:lifecycle.complete,
    command:s=>lifecycle.run(guest=>guest.command(s)),
    toggleBreak:n=>lifecycle.run(guest=>guest.toggleBreak(n)),
    inspect:s=>lifecycle.run(guest=>guest.inspect(s)),
    resume:k=>lifecycle.run(guest=>guest.resume(k)),
    pause:lifecycle.pause,
    writePage:(field,hex)=>lifecycle.run(guest=>guest.writePage(field,hex),true),
  }),[lifecycle])
  function suggestCommand(text:string){setMinimized(false);setSuggested({id:++nextSuggestion.current,text})}
  const desk:GdbDesk|null=state&&{...state,...actions,close,restart:lifecycle.restart,suggestedCommand,suggestCommand}
  const stopped=state?.status==='stopped'&&resident?.pid===Number(state.inferiorPid)?state.livePageHex:null
  const frame = useMemo(()=>readSiteSnapshot(display.committed),[display.committed])
  const live = useMemo(()=>stopped === frame?.hex ? frame : readSiteSnapshot(stopped),[stopped,frame])
  const committedPage = useMemo(()=>frame && decodeSiteFrame(frame),[frame])
  const paint = display.paint
  const paintHex = paint?.hex
  const painted = useMemo(()=>readSiteSnapshot(paintHex),[paintHex])
  // Before this PID publishes a complete frame, only its staged draws are visible.
  const visible = paint ? painted : frame && (live ?? frame)
  const displayHex = visible?.hex ?? null
  const page = useMemo(()=>visible === frame ? committedPage : visible && decodeSiteFrame(visible),[visible,frame,committedPage])
  // The static homepage doesn't need the guest's labels, graphics or CSS.
  const presentation=resident?.presentation
  const scene=presentation?.selectScene({stars:page?.dust,committed:committedPage?.extension,miss:display.miss,
    stopped:!daemon.entryToken()?live?.bytes.subarray(publicPageBytes):null,func:state?.func})
  useLayoutEffect(()=>{if(scene?.exposure)sawExposure.current=true},[scene])
  // Yield the screen once. Expanding the same session must not hide it again.
  const ending=!!scene?.replace
  const [wasEnding,setWasEnding]=useState(false)
  if(ending!==wasEnding){
    setWasEnding(ending)
    if(ending && consoleOpen)setMinimized(true)
  }
  const source=paint?(paint.stages.length?'paint':'empty'):frame?(live?'memory':'frame'):'static'
  return {page,displayHex,source,paint,scene,sceneCss:presentation?.css,take:!ending&&page?.dust===0?display.take:undefined,committedPage,pid:state?.inferiorPid??resident?.pid,
    acquireDaemon:daemon.acquire,consoleStarted,consoleOpen,openConsole,closeConsole,previewConsole,previewDebugger,desk,restart:lifecycle.restart,close,minimized,setMinimized}
}
export type HomeBoot=ReturnType<typeof useHomeBoot>
