import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import DebugDesk, { type DebugAction } from '@/debugger/DebugDesk'
import { addr, checkTrace, initial, replayAction, stopReason, type Context, type Specimen } from '@/debugger/replay'
import { readElfLayout, instructionIndex, viewFromElf, type ElfLayout } from '@/debugger/elfLayout'
import type { LiveDebugger } from '@/debugger/live'
import './NovaDebugger.css'

const message = (e: unknown) => e instanceof Error ? e.message : String(e)
function toggle(points:readonly number[],address:number) {
  return points.includes(address)?points.filter(n=>n!==address):[...points,address]
}

function Details({source,href,size,write,hash}:{source:string;href:string;size:number;write:number;hash?:string}) {
  return <div className="nd-tools"><details><summary>Session</summary>
    <dl><dt>Source</dt><dd>{source}</dd>
      <dt>File</dt><dd><a href={href} download="nova">↓ nova</a> <small>{size.toLocaleString('en-US')} B</small></dd>
      {hash && <><dt>SHA-256</dt><dd className="nd-hash">{hash}</dd></>}
    </dl>
    <details><summary>Open in GDB</summary><pre>{'chmod +x nova\ngdb ./nova\n(gdb) break *'+addr(write)+'\n(gdb) run'}</pre></details>
  </details></div>
}

// Only an explicitly embedded, self-contained export can select this component.
function OfflineReplay({specimen}:{specimen:Specimen}) {
  const [prepared]=useState(()=>{
    try {checkTrace(specimen.trace,specimen.elf);return {layout:readElfLayout(specimen.elf),ctx:initial(specimen.trace)}}
    catch(e){return {error:message(e)}}
  })
  const [ctx,setCtx]=useState(prepared.ctx)
  const [points,setPoints]=useState<number[]>(prepared.layout?[prepared.layout.write]:[])
  if(!prepared.layout || !ctx) return <p className="nd-error" role="alert">{prepared.error}</p>
  return <>
    <DebugDesk {...viewFromElf(prepared.layout,ctx)} modeLabel="" breakpoints={points}
      onToggleBreakpoint={a=>setPoints(p=>toggle(p,a))}
      onAction={a=>setCtx(prev=>prev && replayAction(specimen.trace,prev,a,points))}/>
    <Details source={specimen.trace.source} href={specimen.href} size={specimen.elf.length} hash={specimen.trace.elfSha256} write={prepared.layout.write}/>
  </>
}

type State =
  | {phase:'starting'}
  | {phase:'failed';why:string}
  | {phase:'ready';layout:ElfLayout;ctx:Context}
type Owner = {control:AbortController;session?:LiveDebugger;busy:boolean}

function HostedDebugger() {
  const [state,setState]=useState<State>({phase:'starting'})
  const [request,setRequest]=useState({atWrite:true,revision:0})
  const [stepping,setStepping]=useState(false)
  const [points,setPoints]=useState<number[]|null>(null)
  const owner=useRef<Owner|null>(null)
  useEffect(()=>{
    const run:Owner={control:new AbortController(),busy:true}
    const {signal}=run.control
    owner.current=run
    // StrictMode can dispose its first effect before this microtask starts a VM.
    void Promise.resolve().then(async()=>{
      signal.throwIfAborted()
      const {openLiveDebugger}=await import('@/debugger/live')
      signal.throwIfAborted()
      const vm=await openLiveDebugger(signal)
      if(signal.aborted){vm.close();return}
      run.session=vm
      const layout=readElfLayout(vm.elf)
      let frame=vm.initial
      let index=instructionIndex(layout,frame)
      if(request.atWrite){
        for(let n=0; Number(frame.pc)!==layout.write; n++){
          if(n>=layout.instructions.length) throw Error('The process did not reach write.')
          const next=await vm.step()
          signal.throwIfAborted()
          if('exited' in next) throw Error('The process exited before write.')
          frame=next
          index=instructionIndex(layout,frame)
        }
      }
      signal.throwIfAborted()
      run.busy=false
      setState({phase:'ready',layout,ctx:{frame,index,exited:false,stdout:frame.stdout,
        reason:request.atWrite?'Breakpoint':'Entry',command:request.atWrite?'break *'+frame.pc:'starti'}})
    }).catch(e=>{
      if(!signal.aborted){run.session?.close();run.session=undefined;run.busy=false;setState({phase:'failed',why:message(e)})}
    })
    return ()=>{
      run.control.abort()
      run.session?.close()
      if(owner.current===run) owner.current=null
    }
  },[request])
  function reopen(atWrite:boolean){
    const run=owner.current
    if(!run || run.busy)return
    run.busy=true
    run.control.abort()
    run.session?.close()
    setStepping(false)
    setState({phase:'starting'})
    setRequest(prev=>({atWrite,revision:prev.revision+1}))
  }
  async function act(action:DebugAction){
    const run=owner.current
    if(!run || run.busy || state.phase!=='ready')return
    if(action==='restart'){reopen(false);return}
    const vm=run.session, {ctx,layout}=state
    if(!vm || ctx.exited)return
    const {signal}=run.control
    const breaks=points??[layout.write]
    const command=action==='continue'?'continue':'si'
    run.busy=true
    setStepping(true)
    try {
      let current=ctx
      for(let n=0;n<layout.instructions.length;n++){
        const next=await vm.step()
        signal.throwIfAborted()
        if('exited' in next){
          setState({...state,ctx:{...current,previous:undefined,exited:true,index:layout.instructions.length,
            exitCode:next.exitCode,stdout:next.stdout,reason:'Exited',command}})
          vm.close();run.session=undefined
          return
        }
        const index=instructionIndex(layout,next),hit=breaks.includes(Number(next.pc))
        current={frame:next,previous:ctx.frame,index,exited:false,stdout:next.stdout,reason:stopReason(ctx.frame,next,hit),command}
        if(action!=='continue'||hit){setState({...state,ctx:current});return}
      }
      throw Error('No exit status received.')
    } catch(e) {
      if(!signal.aborted){vm.close();run.session=undefined;setState({phase:'failed',why:message(e)})}
    } finally {if(!signal.aborted){run.busy=false;setStepping(false)}}
  }
  if(state.phase==='starting') return <p className="nd-starting" role="status" aria-live="polite">Starting unkernel…</p>
  if(state.phase==='failed') return <div className="nd-error" role="alert"><p>{state.why}</p><button type="button" onClick={()=>reopen(true)}>Try again</button></div>
  const {ctx,layout}=state
  return <>
    <DebugDesk {...viewFromElf(layout,ctx)} modeLabel="LIVE · unkernel" breakpoints={points??[layout.write]} busy={stepping}
      onToggleBreakpoint={a=>setPoints(p=>toggle(p??[layout.write],a))} onAction={a=>void act(a)}/>
    <Details source="unkernel / Linux" href="/lab/nova" size={layout.elf.length} write={layout.write}/>
  </>
}

export default function NovaDebugger({embedded}:{embedded?:Specimen}={}) {
  useEffect(()=>{
    const prev=document.title, lang=document.documentElement.lang
    document.title='./nova · zm.md'
    document.documentElement.lang='en'
    window.scrollTo({top:0,behavior:'instant'})
    return ()=>{document.title=prev;document.documentElement.lang=lang}
  },[])
  return <main className="nd-page" lang="en"><div className="nd-wrap">
    <header className="nd-mast">{embedded && document.documentElement.hasAttribute('data-debug-export') ?
      <a href="https://zm.md/">← zm.md</a> : <Link to="/">← zm.md</Link>}<h1>Debugger</h1></header>
    {embedded ? <OfflineReplay specimen={embedded}/> : <HostedDebugger/>}
  </div></main>
}
