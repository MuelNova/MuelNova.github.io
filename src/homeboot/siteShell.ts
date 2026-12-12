// One interactive BusyBox ash on a PTY in the already running site kernel.
// Its foreground process group, working directory and environment belong to Linux.
import type {KernelHandle,Pty} from 'unkernel'
import type {SiteDaemon} from './siteDaemon.ts'
import {bounded} from '../lib/guestRuntime.ts'
import {completeShell} from './shellCompletion.ts'

type Terminal=Pick<Pty,'output'|'write'|'close'|'ended'>
export type SiteShellEvents={output(text:string):void;ready():void;ended(error?:Error):void}
export type SiteShell={send(line:string):Promise<void>;complete(prefix:string):Promise<string[]>;interrupt():void;close():void}
const asError=(e:unknown)=>e instanceof Error?e:Error(String(e))

export async function openSiteShell(daemon:SiteDaemon,external:AbortSignal,events:SiteShellEvents):Promise<SiteShell>{
  external.throwIfAborted();daemon.signal.throwIfAborted()
  const controller=new AbortController(),signal=controller.signal
  // The literal PS1 value contains printable printf source. "env", "set" or
  // printing "$PS1" therefore cannot be mistaken for a prompt. Only ash's
  // primary prompt expansion produces this session's actual control bytes.
  const nonce=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join(''),marker=String.fromCharCode(30)+nonce+String.fromCharCode(31)
  const primary="$ $(printf '\\036%s\\037' "+nonce+")"
  let tty:Terminal|undefined,reader:ReadableStreamDefaultReader<Uint8Array>|undefined,closed=false,tail=''
  let resolvePrompt!:()=>void,rejectPrompt!:(e:Error)=>void
  const first=new Promise<void>((resolve,reject)=>{resolvePrompt=resolve;rejectPrompt=reject})
  void first.catch(()=>{})
  function finish(error?:Error,hangup=false){
    if(closed)return
    closed=true
    external.removeEventListener('abort',abort);daemon.signal.removeEventListener('abort',abort)
    controller.abort(error)
    rejectPrompt(error??Error('Shell closed before its first prompt.'))
    if(hangup&&tty){void tty.close().catch(()=>{});void reader?.cancel().catch(()=>{})}
    events.ended(error)
  }
  function abort(){finish(undefined,true)}
  external.addEventListener('abort',abort,{once:true});daemon.signal.addEventListener('abort',abort,{once:true})
  function output(raw:string){
    if(!raw||closed)return
    let s=tail+raw;tail=''
    for(let at=s.indexOf(marker);at!==-1;at=s.indexOf(marker)){
      if(at)events.output(s.slice(0,at))
      if(closed)return
      events.ready();resolvePrompt()
      if(closed)return
      s=s.slice(at+marker.length)
    }
    // PTY DATA frames and UTF-8 boundaries are independent of prompt records.
    const at=s.lastIndexOf(marker[0])
    if(at!==-1&&marker.startsWith(s.slice(at))){tail=s.slice(at);s=s.slice(0,at)}
    if(s)events.output(s)
  }
  try{
    // The shared VM interface also serves GDB's pipe-only transport. Select
    // the SDK's PTY overload here, with its actual write/output/hangup methods.
    const vm=daemon.vm as typeof daemon.vm & Pick<KernelHandle,'spawn'>
    const spawning=vm.spawn('/bin/sh',['-i'],{pty:true,cwd:'/root',cols:100,rows:24,term:'dumb',
      env:{PS1:primary,PS2:'> ',ENV:''},signal}).then(child=>{
      if(closed){void child.ended.catch(()=>{});void child.close().catch(()=>{});throw Error('Shell closed.')}
      return tty=child
    })
    const child=await bounded(spawning,signal,30_000,'The site shell did not start.')
    reader=child.output.getReader()
    const stream=reader
    const pump=(async()=>{
      const decoder=new TextDecoder()
      try{
        for(;;){const {value,done}=await stream.read();if(done)break;output(decoder.decode(value,{stream:true}))}
        output(decoder.decode());if(!closed&&tail)events.output(tail)
      }finally{stream.releaseLock()}
    })()
    void Promise.all([pump,child.ended]).then(([,end])=>{
      if(end.type==='lost')finish(Error('The site shell disconnected.'))
      else if(end.type==='signal')finish(Error('The site shell ended with signal '+end.signal+'.'))
      else if(end.type==='exit'&&end.code!==0)finish(Error('The site shell exited with status '+end.code+'.'))
      else finish()
    },e=>finish(asError(e),true))
    await bounded(first,signal,30_000,'BusyBox did not report its primary prompt.')
    return {
      complete:prefix=>closed?Promise.resolve([]):completeShell(vm,child.pid,prefix),
      async send(line){
        if(closed)throw Error('Shell closed.')
        // No command wrapper or host side interpolation. The PTY receives the
        // visitor's input, including continuation lines and foreground stdin.
        await child.write(/[\r\n]$/.test(line)?line:line+'\n')
      },
      interrupt(){if(!closed)void child.write('\x03').catch(e=>finish(asError(e),true))},
      close:abort,
    }
  }catch(e){finish(asError(e),true);throw e}
}
