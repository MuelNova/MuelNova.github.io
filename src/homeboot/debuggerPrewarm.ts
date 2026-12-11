// Store one bit, never a PID, command, edited frame or information from Linux.
const usedKey='zm.md:debugger-used'

export function dataSaverEnabled(navigator: Navigator | undefined) {
  return (navigator as (Navigator & {connection?: {saveData?: boolean}}) | undefined)?.connection?.saveData === true
}
export function rememberDebuggerUse(win:Window){
  try{win.localStorage.setItem(usedKey,'1')}catch{ /* storage can be disabled, particularly on file: */ }
}
function usedBefore(win:Window){
  try{return win.localStorage.getItem(usedKey)==='1'}catch{return false}
}

// Called only after this site's first published frame. Opening the console
// takes priority over waiting for idle time. The external archive picker must
// always be invoked by an explicit foreground debugger request.
export function scheduleDebuggerPrewarm(win:Window,signal:AbortSignal,consoleOpen:boolean,prepare:()=>Promise<void>){
  const doc=win.document
  if(signal.aborted||doc.documentElement.hasAttribute('data-local-runtime')||(!consoleOpen&&!usedBefore(win)))return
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
    if(dataSaverEnabled(win.navigator))return
    void prepare().catch(()=>{}) // Explicit startup still reports its own errors.
  }
  function schedule(){
    cancel()
    if(done||signal.aborted||doc.hidden)return
    if(consoleOpen)start()
    else if(typeof win.requestIdleCallback==='function')idle=win.requestIdleCallback(start,{timeout:2500})
    else timer=win.setTimeout(start,500)
  }
  signal.addEventListener('abort',stop,{once:true})
  doc.addEventListener('visibilitychange',schedule)
  schedule()
  return stop
}
