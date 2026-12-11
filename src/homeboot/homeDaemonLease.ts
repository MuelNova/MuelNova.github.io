import type {SiteDaemon} from './siteDaemon.ts'
import type {PaintDraft} from './displayFrameFs.ts'
type Start=(signal:AbortSignal,onFrame:(hex:string)=>void)=>Promise<SiteDaemon>
type View={frame(hex:string):void;ready(daemon:SiteDaemon):void;paint?(draft:PaintDraft):void}

// The page process and debugger have separate lifetimes. Suppress the prior
// PID's in-flight display writes between an explicit -S click and the genuine
// thread-group-started notification. Cancellation can restore that same PID.
export function createHomeDaemonLease(start:Start,view:View) {
  type Owner={controller:AbortController;daemon?:SiteDaemon;unsubscribe?:()=>void;opening:Promise<SiteDaemon>}
  let current:Owner|undefined
  let gate:{oldPid:number|null}|undefined
  function beginEntry(){
    gate={oldPid:current?.daemon?.pid??null}
    view.paint?.({stages:[],hex:''})
  }
  function allowed(owner:Owner){
    if(current!==owner)return false
    if(!gate)return true
    const pid=owner.daemon?.pid
    if(!pid||gate.oldPid===null||pid===gate.oldPid)return false
    gate=undefined
    return true
  }
  function latest(o:Owner){
    if(!o.daemon||!allowed(o))return
    if(o.daemon.frameHex)view.frame(o.daemon.frameHex)
    else if(o.daemon.paint)view.paint?.(o.daemon.paint)
  }
  function cancelEntry(token:typeof gate){
    if(!token||gate!==token)return
    gate=undefined
    if(current?.daemon)latest(current)
    else view.frame('') // runtime never started; normal static fallback
  }
  function acquire():Promise<SiteDaemon>{
    if(current)return current.opening
    const controller=new AbortController()
    const opening=Promise.resolve().then(()=>{
      controller.signal.throwIfAborted()
      return start(controller.signal,hex=>{
        if(!allowed(owner))return
        // PID invalidation is followed synchronously by the empty paint
        // notification. Never show the static fallback between those events.
        if(!hex&&owner.daemon?.paint&&view.paint)return
        view.frame(hex)
      })
    }).then(daemon=>{
      if(current!==owner){daemon.close();throw Error('The homepage was closed.')}
      owner.daemon=daemon
      if(gate&&gate.oldPid===null)gate.oldPid=daemon.pid
      owner.unsubscribe=daemon.subscribePaint?.(draft=>{if(allowed(owner))view.paint?.(draft)})
      view.ready(daemon);latest(owner)
      return daemon
    }).catch(error=>{if(current===owner){current=undefined;controller.abort()}throw error})
    const owner:Owner={controller,opening}
    current=owner
    return opening
  }
  function release(){
    const owner=current
    current=undefined;gate=undefined
    owner?.unsubscribe?.();owner?.controller.abort();owner?.daemon?.close()
  }
  return {acquire,release,beginEntry,cancelEntry,entryToken:()=>gate}
}
