// Store one bit, never a PID, command, edited frame or information from Linux.
const usedKey='zm.md:debugger-used'

export function dataSaverEnabled(navigator: Navigator | undefined) {
  return (navigator as (Navigator & {connection?: {saveData?: boolean}}) | undefined)?.connection?.saveData === true
}
export function canSpeculate(win:Window) {
  const nav=win.navigator as Navigator & {deviceMemory?:number;connection?:{effectiveType?:string}}
  return !dataSaverEnabled(nav) && (nav.deviceMemory??Infinity)>4 &&
    !['slow-2g','2g','3g'].includes(nav.connection?.effectiveType??'') &&
    !win.matchMedia?.('(pointer: coarse)').matches
}
export function rememberDebuggerUse(win:Window){
  try{win.localStorage.setItem(usedKey,'1')}catch{ /* storage can be disabled, particularly on file: */ }
}
function usedBefore(win:Window){
  try{return win.localStorage.getItem(usedKey)==='1'}catch{return false}
}

// A returning visitor can warm up at idle. Selecting a debugger action can
// start preparation immediately. Opening an ordinary shell is not that action.
export function scheduleDebuggerPrewarm(win:Window,signal:AbortSignal,immediate:boolean,prepare:()=>Promise<void>){
  const doc=win.document
  if(signal.aborted||doc.documentElement.hasAttribute('data-local-runtime')||(!immediate&&!usedBefore(win)))return
  let done=false, idle:number|undefined,timer:number|undefined
  function cancel(){
    if(idle!==undefined){win.cancelIdleCallback(idle);idle=undefined}
    if(timer!==undefined){win.clearTimeout(timer);timer=undefined}
  }
  function stop(){
    done=true;cancel()
    doc.removeEventListener('visibilitychange',schedule)
    signal.removeEventListener('abort',stop)
  }
  function start(){
    idle=timer=undefined
    if(done||signal.aborted||doc.hidden)return
    stop()
    // Respect the user's data preference even if it changed while waiting
    // for idle time. An explicit debugger command starts its normal loader.
    if(!canSpeculate(win))return
    void prepare().catch(()=>{}) // Explicit startup still reports its own errors.
  }
  function schedule(){
    cancel()
    if(done||signal.aborted||doc.hidden)return
    if(immediate)start()
    else if(typeof win.requestIdleCallback==='function')idle=win.requestIdleCallback(start,{timeout:2500})
    else timer=win.setTimeout(start,500)
  }
  signal.addEventListener('abort',stop,{once:true})
  doc.addEventListener('visibilitychange',schedule)
  schedule()
  return stop
}
