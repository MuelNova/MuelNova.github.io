import type {StartupUpdate} from '../../src/homeboot/gdbTypes'

type Report = (event:StartupUpdate)=>void
type Load<T> = (signal:AbortSignal,report:Report)=>Promise<T>

// SiteDaemon passes its lifetime signal both on boot and on Debug via
// getAssets(). Distinct daemons have independent kernels and cancellation.
export function offlineLoaders<Base extends object,Runtime extends object>(readBase:Load<Base>,readRuntime:Load<Runtime>) {
  const cache=new WeakMap<AbortSignal,Promise<Base>>()
  function loadDaemonAssets(signal:AbortSignal,report:Report=()=>{}):Promise<Base>{
    signal.throwIfAborted()
    const prior=cache.get(signal)
    if(prior)return prior
    const value=readBase(signal,report)
    cache.set(signal,value)
    const clear=()=>{signal.removeEventListener('abort',clear);cache.delete(signal)}
    signal.addEventListener('abort',clear,{once:true})
    void value.catch(clear)
    return value
  }
  async function loadGdbAssets(signal:AbortSignal,report:Report=()=>{}){
    signal.throwIfAborted()
    // In the external launcher this invokes the file picker. Only the
    // explicit debugger action is allowed to request it.
    const runtime=await readRuntime(signal,report)
    return {...await loadDaemonAssets(signal,report),...runtime}
  }
  return {loadDaemonAssets,loadGdbAssets}
}
