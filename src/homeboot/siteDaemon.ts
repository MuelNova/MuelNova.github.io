import type {Mount} from 'unkernel'
import {bounded,shut,type SDK,type VM} from '../lib/guestRuntime.ts'
import {loadDaemonAssets,type GdbAssets} from './gdbAssets.ts'
import type {StartupUpdate} from './gdbTypes.ts'
import {displayFrameFs,emptyPaint,type PaintDraft} from './displayFrameFs.ts'
import {sitePaths,siteSetupCommands} from './sitePaths.ts'
import {miConsoleAdapter} from './guestBoot.ts'
import {pwndbgBootstrap} from './pwndbgBootstrap.ts'
import {presentation} from './presentation.ts'

type Report=(update:StartupUpdate)=>void
type DaemonAssets={sdk:SDK;elf:Uint8Array;source:string}
type DebuggerLoader=(signal:AbortSignal,report?:Report,resident?:DaemonAssets)=>Promise<GdbAssets>
export interface SiteDaemon {
  readonly vm:VM;readonly pid:number;readonly frameHex:string;readonly signal:AbortSignal
  readonly presentation:typeof presentation
  readonly paint:PaintDraft|null
  subscribePaint(notify:(draft:PaintDraft)=>void):()=>void
  setPid(pid:number):void
  subscribe(notify:(hex:string)=>void):()=>void
  getAssets(load:DebuggerLoader,report?:Report):Promise<GdbAssets>
  attachRuntime(assets:GdbAssets):Promise<void>
  close():void
}

// The guest and its current page outlive any debugger that attaches to them.
// Creating the page VM alone never loads the debugger or its filesystem.
export async function startSiteDaemon(external:AbortSignal,onFrame:(hex:string)=>void,
  load:(signal:AbortSignal)=>Promise<DaemonAssets>=loadDaemonAssets):Promise<SiteDaemon>{
  external.throwIfAborted()
  const owner=new AbortController(),signal=owner.signal
  const subscribers=new Set([onFrame]),painters=new Set<(draft:PaintDraft)=>void>()
  let paint:PaintDraft|null=null
  let machine:VM|undefined, pid=0,frameHex='',initialComplete=false
  let firstFrame!:()=>void
  const first=new Promise<void>(r=>{firstFrame=r})
  const until=<T,>(p:Promise<T>)=>bounded(p,signal,120_000,'The page process did not start in time.')
  function close(){
    if(signal.aborted)return
    owner.abort();subscribers.clear();painters.clear();paint=null;external.removeEventListener('abort',close)
    if(machine)shut(machine)
  }
  external.addEventListener('abort',close,{once:true})
  try{
    const resident=await until(load(signal))
    const {sdk,elf,source}=resident
    const support=await until(sdk.checkSupport())
    if(!support.ok)throw Error(support.problems.join(' ')||'Unsupported Linux guest.')
    const display=displayFrameFs(hex=>{
      if(signal.aborted)return
      frameHex=hex;paint=null;initialComplete=true;firstFrame()
      for(const notify of subscribers)notify(hex)
    },signal,draft=>{
      if(signal.aborted)return
      paint=draft
      for(const notify of painters)notify(draft)
    },()=>initialComplete)
    const memoryMiB=typeof document!=='undefined'&&document.documentElement.hasAttribute('data-local-runtime')?2048:768
    const vm=await until(sdk.createKernel({cpus:1,memoryMiB,signal,
      worker:typeof window!=='undefined'&&typeof Worker==='function'&&/^https?:$/.test(window.location.protocol),
      mounts:{'/assets':{'zm.md':elf,'zm.c':new TextEncoder().encode(source),'mi-console.py':new TextEncoder().encode(miConsoleAdapter),'pwndbg-bootstrap.py':new TextEncoder().encode(pwndbgBootstrap)},'/display':{fs:display}}
    }).then(value=>{if(signal.aborted){shut(value);signal.throwIfAborted()}machine=value;return value}))
    const prep=await until(vm.exec('sh',['-ec',siteSetupCommands().join('; ')]))
    if(prep.exitCode)throw Error(prep.stderr||'Could not prepare zm.md.')
    const child=await until(vm.spawn(sitePaths.elf,[],{pty:false}))
    if(typeof child.pid!=='number'||!Number.isSafeInteger(child.pid)||child.pid<1)throw Error('Linux did not return a PID for zm.md.')
    pid=child.pid
    await until(Promise.race([first,child.ended.then(()=>{throw Error('zm.md exited before publishing a page.')})]))
    let assetTask:Promise<GdbAssets>|undefined
    let mounted:{assets:GdbAssets;handle:Mount}|undefined
    let mountQueue=Promise.resolve()
    const failedAssets=new WeakMap<GdbAssets,unknown>()
    function scheduleMount(operation:()=>Promise<void>){
      const task=mountQueue.then(operation)
      mountQueue=task.catch(()=>{})
      return task
    }
    async function unmount(){
      if(!mounted)return
      await mounted.handle.unmount()
      mounted=undefined
    }
    let assetProgress:{report?:Report;latest?:StartupUpdate}|undefined
    return {vm,signal,presentation,get pid(){return pid}, get frameHex(){return frameHex},get paint(){return paint},close,
      setPid(next){
        if(!Number.isSafeInteger(next)||next<1)throw Error('Invalid page PID.')
        if(next===pid)return
        pid=next
        // A new inferior has not published anything at _start. Invalidate
        // the previous PID's display before a user can detach at this stop.
        display.reset();frameHex='';paint=emptyPaint()
        onFrame('')
        for(const notify of painters)notify(paint)
      },
      subscribePaint(fn){painters.add(fn);return ()=>{painters.delete(fn)}},
      subscribe(fn){subscribers.add(fn);return ()=>{subscribers.delete(fn)}},
      getAssets(loader,report){
        signal.throwIfAborted()
        if(!assetTask){
          const pending:{report?:Report;latest?:StartupUpdate}={report}
          assetProgress=pending
          const finish=()=>{
            pending.report=undefined
            if(assetProgress===pending)assetProgress=undefined
          }
          assetTask=loader(signal,event=>{
            pending.latest=event
            pending.report?.(event)
          },resident).then(assets=>{
            if(assets.variant==='indexed'&&assets.startupReady){
              void assets.startupReady.then(finish,error=>{
                failedAssets.set(assets,error)
                assetTask=undefined
                finish()
                // A mount can be in flight while its remaining packs fail.
                void scheduleMount(async()=>{if(mounted?.assets===assets)await unmount()}).catch(()=>{})
              })
            }else finish()
            return assets
          },error=>{
            assetTask=undefined
            finish()
            throw error
          })
        }else if(assetProgress&&report){
          // The page owns the transfer across panels. A reopened session sees
          // completed bytes immediately and takes over the remaining updates.
          assetProgress.report=report
          if(assetProgress.latest)report(assetProgress.latest)
        }
        return assetTask
      },
      attachRuntime(assets){
        signal.throwIfAborted()
        return scheduleMount(async()=>{
          signal.throwIfAborted()
          if(failedAssets.has(assets))throw failedAssets.get(assets)
          if(mounted?.assets===assets)return
          if(!vm.mount)throw Error('This Unkernel build does not support mounting the debugger.')
          await unmount()
          const handle=assets.variant==='indexed'
            ?await vm.mount('/opt/pwndbg',assets.runtimeFs,{readOnly:true})
            :await vm.mount('/assets-pkg',{'root.tar.gz':assets.overlay},{readOnly:true})
          mounted={assets,handle}
        })
      },
    }
  }catch(e){close();throw e}
}
