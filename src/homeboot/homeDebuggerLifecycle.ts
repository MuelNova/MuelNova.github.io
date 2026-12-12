import type {GdbSession} from './gdbSession.ts'
import type {GdbState,StartAt} from './gdbTypes.ts'

type OpenSession=(signal:AbortSignal,update:(state:GdbState)=>void,loader?:undefined,startAt?:StartAt,standby?:boolean)=>Promise<GdbSession>
type View={begin(mode:StartAt,warm:boolean):void;update(state:GdbState):void;error(reason:unknown):void}
type Owner={
  lifetime:number;controller:AbortController;session?:GdbSession;status?:GdbState['status'];failure?:string
  parked:boolean;publish:boolean;action?:Promise<void>;interruption?:Promise<void>;disposal?:Promise<void>
  progress?:GdbState;joined?:StartAt
}

// Attachment belongs to the open panel. The idle GDB transport and the page
// process can both survive a same-document Detach; only release ends ownership.
export function createHomeDebuggerLifecycle(open:OpenSession,view:View){
  let owner:Owner|undefined, visible=false, lifetime=0, intent=0
  let tail=Promise.resolve(), starting:Promise<void>|undefined, detaching:Promise<void>|undefined
  let warming:Promise<void>|undefined
  const retiring=new Set<Owner>()
  function enqueue(work:()=>Promise<void>){
    const task=tail.then(work)
    tail=task.catch(()=>{})
    return task
  }
  function dispose(o:Owner,immediate=false):Promise<void>{
    if(owner===o)owner=undefined
    o.publish=false
    if(immediate||!o.session)o.controller.abort()
    if(o.disposal)return o.disposal
    retiring.add(o)
    // A cold replacement waits for old GDB to release ptrace before opening
    // another client. Whole-page teardown also aborts an in-flight close.
    o.disposal=(async()=>{try{await o.session?.close()}finally{o.controller.abort();retiring.delete(o)}})()
    return o.disposal
  }
  function release(){
    lifetime++;intent++;visible=false;starting=undefined;detaching=undefined;warming=undefined;tail=Promise.resolve()
    for(const o of retiring)o.controller.abort()
    if(owner)void dispose(owner,true).catch(()=>{})
  }
  async function openClient(o:Owner,startAt:StartAt,standby=false){
    const session=await open(o.controller.signal,state=>{
      if(owner!==o)return
      o.status=state.status;o.failure=state.error
      if(standby&&!o.session){
        // A pending explicit request can join the real import, but no idle
        // frame, failure or stop may alter the page or open the debugger.
        if(state.status==='loading'&&state.pluginStatus!=='failed'){
          o.progress=state
          if(visible&&o.joined)view.update({...state,startAt:o.joined})
        }
      }else if(visible&&o.publish)view.update(state)
    },undefined,startAt,standby)
    if(owner!==o){await session.close();return}
    o.session=session;o.progress=undefined;o.joined=undefined
  }
  function prewarm():Promise<void>{
    if(warming)return warming
    if(visible||owner||starting||detaching||[...retiring].some(o=>o.lifetime===lifetime))return Promise.resolve()
    // Reserve the sole client before yielding. A command in this same turn
    // queues exactly one real restart behind the unattached import.
    const o:Owner={lifetime,controller:new AbortController(),parked:true,publish:false}
    owner=o
    const task=enqueue(async()=>{
      if(owner!==o)return
      try{
        await openClient(o,'attach',true)
        if(owner===o&&o.status==='error')await dispose(o)
      }catch{
        if(owner===o)await dispose(o).catch(()=>{})
      }
    })
    warming=task
    void task.finally(()=>{if(warming===task)warming=undefined})
    return task
  }
  function detach():Promise<void>{
    if(!visible)return detaching??Promise.resolve()
    const life=lifetime
    visible=false;intent++;starting=undefined
    if(owner){
      owner.publish=false;owner.joined=undefined
      // Cancel only the attach intent. No target has been acquired yet,
      // so the shell can return immediately without discarding the import.
      if(!owner.session&&owner.parked)return Promise.resolve()
      if(!owner.session)void dispose(owner,true).catch(()=>{}) // no reusable client yet
    }
    const task=enqueue(async()=>{
      if(lifetime!==life)return
      const o=owner
      if(!o||o.parked||!o.session)return
      try{
        if(o.status==='error'){await dispose(o);return}
        // A pending continue can need this very interrupt. Ordinary stopped
        // edits finish before we hand GDB the detach request.
        if(o.status!=='running'&&o.action)await o.action
        if(owner!==o)return
        await o.session.detach()
        if(owner===o)o.parked=true
      }catch{
        // No useful parked transport remains. The next explicit attach gets
        // a fresh debugger and still borrows the same Linux page process.
        await dispose(o).catch(()=>{})
      }
    })
    detaching=task
    void task.finally(()=>{if(detaching===task)detaching=undefined})
    return task
  }
  function restart(startAt:StartAt='attach'):Promise<void>{
    if(visible&&starting)return starting
    const request=++intent
    visible=true
    if(owner)owner.publish=false
    const active=()=>intent===request&&visible
    const task=enqueue(async()=>{
      if(!active())return
      let o=owner
      try{
        if(o?.action && o.status!=='running')await o.action
        if(!active())return
        if(o?.session){
          const recoverable=o.parked
          try{
            if(o.status==='error')throw Error(o.failure||'Pwndbg stopped.')
            o.publish=true
            // Gate MI callbacks against current ownership and intent before
            // this call allows them to reach the visible document.
            await o.session.restart(startAt)
            o.parked=false
            return
          }catch(error){
            await dispose(o).catch(()=>{})
            if(!active())return
            if(!recoverable)throw error
            view.begin(startAt,false) // exactly one cold recovery on this click
          }
        }
        if(!active())return
        const cleanup=[...retiring].filter(other=>other.lifetime===lifetime).map(other=>other.disposal)
        if(cleanup.length)await Promise.allSettled(cleanup)
        if(!active())return
        const fresh:Owner={lifetime,controller:new AbortController(),parked:false,publish:true}
        o=fresh;owner=fresh
        await openClient(fresh,startAt)
      }catch(reason){
        if(o&&owner===o)await dispose(o).catch(()=>{})
        if(active())view.error(reason)
      }
    })
    starting=task
    void task.finally(()=>{if(starting===task)starting=undefined})
    view.begin(startAt,!!owner?.session&&owner.status!=='error')
    if(active()&&owner?.parked&&!owner.session){
      owner.joined=startAt
      if(owner.progress)view.update({...owner.progress,startAt})
    }
    return task
  }
  function run(action:(session:GdbSession)=>Promise<void>,fieldEdit=false):Promise<void>{
    const o=owner,session=o?.session,request=intent
    if(!visible||starting||!o||!session||o.parked||o.action||o.status!=='stopped')
      return fieldEdit?Promise.reject(Error('Wait for the debugger to stop before editing the page.')):Promise.resolve()
    const task=Promise.resolve().then(()=>owner===o&&request===intent?action(session):undefined).catch(reason=>{
      if(owner!==o||!visible||request!==intent)return
      if(fieldEdit)throw reason
      o.status='error';o.failure=reason instanceof Error?reason.message:'Pwndbg stopped.'
      void dispose(o).catch(()=>{});view.error(reason)
    }).finally(()=>{if(o.action===task)o.action=undefined})
    o.action=task
    return task
  }
  function pause():Promise<void>{
    const o=owner,session=o?.session,request=intent
    if(!visible||starting||!o||!session||o.parked||o.status!=='running')return Promise.resolve()
    if(o.interruption)return o.interruption
    const task=Promise.resolve().then(()=>owner===o&&request===intent?session.pause():undefined).catch(reason=>{
      if(owner===o&&visible&&request===intent){void dispose(o).catch(()=>{});view.error(reason)}
    }).finally(()=>{o.interruption=undefined})
    o.interruption=task
    return task
  }
  async function complete(prefix:string){
    const o=owner,request=intent
    if(!visible||starting||!o?.session||o.parked||o.action||o.status!=='stopped')return []
    const matches=await o.session.complete(prefix)
    return owner===o&&request===intent&&visible&&!o.action?matches:[]
  }
  return {prewarm,restart,run,complete,pause,detach,release}
}
