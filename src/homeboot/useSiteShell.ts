import {useEffect,useMemo,useSyncExternalStore} from 'react'
import type {StartAt} from './gdbTypes'
import type {SiteDaemon} from './siteDaemon'
import {openSiteShell} from './siteShell'
import {createShellController,type ShellView} from './shellController'

export type SiteShellForPanel = ShellView & {run(line:string):Promise<void>;complete(prefix:string):Promise<string[]>;interrupt():void;restart():void}
export function useSiteShell(started:boolean,acquire:()=>Promise<SiteDaemon>,onDebugger:(mode:StartAt)=>void):SiteShellForPanel{
  const controller=useMemo(()=>createShellController(acquire,openSiteShell,onDebugger),[acquire,onDebugger])
  useEffect(()=>{if(started)controller.start();return controller.stop},[started,controller])
  const shell=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getSnapshot)
  return {...shell,run:controller.run,complete:controller.complete,interrupt:controller.interrupt,restart:controller.start}
}
