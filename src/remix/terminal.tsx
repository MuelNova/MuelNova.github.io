import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import cv from '../../public/cv.md?raw'
import { projects, sideProjects } from '@/data/content'
import type { ShellSession, ProcessStar, FileMap } from './shell'
import RemixCard from './RemixCard'
import './terminal.css'

export interface RemixTerminalProps {
  files: FileMap
  write(path:string,value:string):void
  onProcesses?(stars:ProcessStar[]):void
  allowLinux?:boolean
}
const portfolio:FileMap=Object.freeze(Object.fromEntries([
  ['/nova/cv.md',cv],
  ['/nova/README.md', [
    '# /nova', '', 'cat /nova/cv.md                       阅读简历',
    'ls /nova/projects                     查看项目文档',
    'nova                                  运行 ARM64 ELF 名片',
    'sleep 30 &                            在星空中看见这个进程的 PID',
    "printf 'dawn' > /site/sky/phase.txt   把自己看到的主页切到黎明",
    'sh /nova/labs/unlinked.sh             读取一个已经删除的文件', '',
  ].join('\n')],
  ['/nova/labs/unlinked.sh', [
    '#!/bin/sh', 'set -eu', 'f=$(mktemp /tmp/remix-note.XXXXXX)', 'trap \'rm -f "$f"\' EXIT',
    'echo "Nova 在文件描述符 3 里留了一句：星星还在。" > "$f"',
    'exec 3<"$f"', 'rm "$f"', 'test ! -e "$f"',
    'echo "目录中的文件已删除。/proc/$$/fd/3 仍然指向："', 'readlink "/proc/$$/fd/3"',
    'cat <&3', 'exec 3<&-', '',
  ].join('\n')],
  ...[...projects,...sideProjects].map(p=>['/nova/projects/'+p.name+'.md','# '+p.name+'\n\n'+p.desc+'\n\n'+p.url+'\n']),
]))
const maxLog=70000
/* eslint-disable no-control-regex -- Strip terminal OSC/CSI/backspace control sequences before plain text rendering. */
function appendOutput(text:string,chunk:string) {
  return (text+chunk).slice(-maxLog)
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/gu,'')
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/gu,'')
    .replace(/[^\n]\u0008/gu,'').replace(/\r\n?/gu,'\n')
}
/* eslint-enable no-control-regex */
const displayError=(e:unknown)=>e instanceof Error?e.message:String(e)

const examples = ['nova', 'sleep 30 &', 'sh /nova/labs/unlinked.sh'] as const

export default function RemixTerminal(props:RemixTerminalProps) {
  const [mode,setMode]=useState<'idle'|'booting'|'linux'>('idle')
  const [status,setStatus]=useState(''), [log,setLog]=useState(''), [input,setInput]=useState('')
  const [card,setCard]=useState<Awaited<ReturnType<ShellSession['readCard']>>|null>(null), [reading,setReading]=useState(false)
  const current=useRef(props), session=useRef<ShellSession|null>(null), boot=useRef<AbortController|null>(null)
  const output=useRef<HTMLPreElement>(null), field=useRef<HTMLInputElement>(null)
  const history=useRef<string[]>([]), pos=useRef(0), draft=useRef('')

  useEffect(()=>{current.current=props},[props])
  useEffect(()=>{
    const vm=session.current
    if(vm)void vm.sync(props.files).catch(e=>{if(vm===session.current)setStatus(displayError(e))})
  },[props.files])
  useEffect(()=>{const out=output.current;if(out)out.scrollTop=out.scrollHeight},[log])
  useEffect(()=>()=>{
    const ctrl=boot.current
    boot.current=null
    ctrl?.abort()
    session.current?.close()
    session.current=null
  },[])

  function finish(message:string) {
    const ctrl=boot.current
    boot.current=null
    ctrl?.abort()
    session.current?.close()
    session.current=null
    setCard(null);setReading(false);setInput('');setLog('')
    setMode('idle');setStatus(message)
  }

  async function activate() {
    if(boot.current||props.allowLinux===false)return
    const ctrl=new AbortController()
    boot.current=ctrl;setMode('booting');setStatus('正在启动访客 Linux…')
    history.current=[];pos.current=0;draft.current=''
    try {
      const {openRemixShell}=await import('./shell')
      const vm=await openRemixShell({
        current:()=>({files:current.current.files,readOnly:portfolio,write:current.current.write}),
        text(s){if(!ctrl.signal.aborted)setLog(t=>appendOutput(t,s))},
        notice(s){if(!ctrl.signal.aborted)setStatus(s)},
        processes(p){current.current.onProcesses?.(p)},
        ended(){if(boot.current===ctrl)finish('Linux 会话已结束。')},
      },ctrl.signal)
      if(ctrl.signal.aborted||boot.current!==ctrl){vm.close();return}
      session.current=vm
      await vm.sync(current.current.files)
      if(boot.current===ctrl){setMode('linux');setStatus('')}
    }catch(e){
      if(boot.current===ctrl)finish(displayError(e))
    }
  }

  function writePty(data:string) {
    const vm=session.current
    if(vm)void vm.write(data).catch(e=>{if(session.current===vm)setStatus(displayError(e))})
  }

  function submit(line:string) {
    if(!session.current||mode!=='linux')return
    if(line.trim())history.current=[...history.current.slice(-39),line]
    pos.current=history.current.length;draft.current=''
    setInput('');writePty(line+'\n')
  }

  function onKey(e:KeyboardEvent<HTMLInputElement>) {
    if(e.nativeEvent.isComposing)return
    if(e.key==='ArrowUp'||e.key==='ArrowDown'){
      e.preventDefault()
      if(pos.current===history.current.length)draft.current=input
      pos.current=Math.max(0,Math.min(history.current.length,pos.current+(e.key==='ArrowUp'?-1:1)))
      setInput(history.current[pos.current]??draft.current)
    }else if ((e.key==='c'||e.key==='d')&&e.ctrlKey){
      e.preventDefault();setInput('');writePty(e.key==='c'?'\u0003':'\u0004')
    }
  }

  async function fetchCard() {
    const vm=session.current
    if(!vm||reading)return
    setReading(true);setCard(null);setStatus('正在读取访客机的 HTTP 响应…')
    try {
      await vm.sync(current.current.files)
      const page=await vm.readCard()
      if(session.current===vm){setCard(page);setStatus('')}
    }catch(e){if(session.current===vm)setStatus(displayError(e))}
    finally{if(session.current===vm)setReading(false)}
  }

  const formSubmit=(e:FormEvent)=>{e.preventDefault();submit(input)}
  const available=props.allowLinux!==false
  return <section className="rx-terminal" aria-label="访客 Linux">
    <div className="rx-terminal-head">
      <strong>{mode==='linux'?'BusyBox shell':'Linux / unkernel'}</strong>
      {available && <button type="button" onClick={mode==='idle'?()=>void activate():()=>finish(mode==='booting'?'已取消启动。':'Linux 会话已结束。')}>
        {mode==='linux'?'退出 Linux':mode==='booting'?'取消启动':'启动 Linux'}
      </button>}
    </div>
    {mode==='idle' && <p className="rx-terminal-hint">{available?'按需启动。/site 里是你当前看到的主页文件。':'离线预览未包含 Linux 运行时。'}</p>}
    {status && <p className="rx-terminal-hint" role="status">{status}</p>}
    {mode==='linux' && <>
      <p className="rx-terminal-hint">在 /site 修改文件，主页就会更新。运行 cat /nova/README.md 查看可玩的内容。</p>
      <pre className="rx-terminal-log" tabIndex={0} aria-label="终端输出" ref={output}>{log}</pre>
      <form className="rx-terminal-input" onSubmit={formSubmit}>
        <input ref={field} value={input} onChange={e=>setInput(e.target.value)} onKeyDown={onKey} aria-label="输入终端命令" maxLength={8192} spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off" placeholder="输入 BusyBox 命令" />
        <button type="submit" aria-label="运行命令">↵</button>
      </form>
      <div className="rx-terminal-eg">
        {examples.map(line=><button key={line} type="button" onClick={()=>{submit(line);field.current?.focus()}}>{line}</button>)}
        <button type="button" disabled={reading} onClick={()=>void fetchCard()}>从 Linux 读取卡片</button>
      </div>
      {card && <figure><figcaption className="rx-terminal-hint">{card.origin}</figcaption><RemixCard html={card.html} css={card.css} /></figure>}
    </>}
  </section>
}
