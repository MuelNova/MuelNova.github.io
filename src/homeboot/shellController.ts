import type {StartAt} from './gdbTypes.ts'
import type {SiteDaemon} from './siteDaemon.ts'
import {debuggerCommand} from './debuggerCommand.ts'
import type {SiteShell as Shell, SiteShellEvents as Events} from './siteShell.ts'

type Open = (daemon:SiteDaemon,signal:AbortSignal,events:Events)=>Promise<Shell>
export type ShellView = {status:'starting'|'ready'|'busy'|'error';log:string[];error:string}
const initial = ():ShellView=>({status:'starting',log:[],error:''})
const maxScrollback=32_768, maxLines=350

export function createShellController(acquire:()=>Promise<SiteDaemon>,open:Open,debug:(mode:StartAt)=>void){
  let current:AbortController|undefined, child:Shell|undefined, ready=false
  let view=initial(), transcript='', timer:ReturnType<typeof setTimeout>|undefined
  const listeners=new Set<()=>void>()
  const cancelTimer=()=>{if(timer!==undefined)clearTimeout(timer);timer=undefined}
  function publish(status=view.status,error=view.error){
    cancelTimer()
    const log=transcript.replace(/\r\n/g,'\n').split('\n').slice(-maxLines)
    if(log.length===maxLines)transcript=log.join('\n')
    view={status,error,log:transcript?log:[]}
    for(const notify of listeners)notify()
  }
  function stop(){
    const old=current;current=undefined;old?.abort();child?.close();child=undefined;ready=false;cancelTimer()
  }
  function start(){
    stop();const owner=new AbortController();current=owner
    transcript='';publish('starting','')
    const active=()=>current===owner&&!owner.signal.aborted
    function ended(err?:Error){
      if(!active())return
      stop();publish('error',err?.message||'Shell exited.')
    }
    void (async()=>{
      const daemon=await acquire();owner.signal.throwIfAborted();daemon.signal.throwIfAborted()
      const guestGone=()=>ended(Error('Linux stopped.'))
      daemon.signal.addEventListener('abort',guestGone,{once:true})
      owner.signal.addEventListener('abort',()=>daemon.signal.removeEventListener('abort',guestGone),{once:true})
      const shell=await open(daemon,owner.signal,{
        output(text){if(!active()||!text)return;transcript=(transcript+text.slice(-maxScrollback)).slice(-maxScrollback);timer??=setTimeout(()=>publish(),32)},
        ready(){if(!active())return;ready=true;if(child)publish('ready','')},ended,
      })
      if(!active()){shell.close();return}
      child=shell;if(ready)publish('ready','')
    })().catch(e=>ended(e instanceof Error?e:Error('Could not open the Linux shell.')))
  }
  async function run(line:string){
    const target=child, owner=current
    if(!target||!owner||!['ready','busy'].includes(view.status))return
    // Only the primary prompt offers the console bridge. Strings passed to a
    // foreground program or continued shell commands go straight to its PTY.
    const mode=ready ? debuggerCommand(line) : null
    // The bridge consumes this command. Preserve the submitted text at the
    // existing prompt. ash supplies the newline and next PS1 from a blank PTY
    // submission, so detach returns to the very same shell and cwd.
    if(mode)transcript=(transcript+line).slice(-maxScrollback)
    ready=false;publish('busy','')
    try{
      await target.send(mode?'':line)
      if(mode&&current===owner)debug(mode)
    }catch(e){if(current===owner){stop();publish('error',e instanceof Error?e.message:'Shell input failed.')}}
  }
  async function complete(prefix:string){
    const target=child
    if(!ready||!target)return []
    const choices=await target.complete(prefix)
    return child===target&&ready?choices:[]
  }
  return {start,stop,run,complete,interrupt(){child?.interrupt()},getSnapshot:()=>view,
    subscribe(f:()=>void){listeners.add(f);return ()=>{listeners.delete(f)}},
  }
}
