import { memo, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { FormEvent, KeyboardEvent, RefObject } from 'react'
import type { GdbDesk, GdbStartup, StartupStage } from './gdbTypes'
import {repeatableGdbCommand} from './gdbRepeat'
import {usePromptCompletion} from './usePromptCompletion'
import {debuggerCommand} from './debuggerCommand'
import { colorCommand, multilineField, siteSections, textCommand, type ColorField, type TextField } from './liveEdits'
import TitleMemory from './TitleMemory'
import {titleCapacity} from './titleField'
import {decodeSiteControls} from './siteFrame'
import { terminalSpans } from './terminalColors'
import type { SiteShellForPanel } from './useSiteShell'
import './gdb.css'
import {usePanelWindow} from './usePanelWindow'

type Props = { desk: GdbDesk }
type PanelProps = ({desk:GdbDesk;shell?:never} | {desk?:null;shell:SiteShellForPanel}) & {
  fullscreen?:{active:boolean;set:(active:boolean)=>void}
  previewDebugger?:()=>void
  pageLive?:boolean
}
type ConsoleMode='shell'|'gdb'
type Tab = 'Memory' | 'Registers' | 'Breakpoints'
const tabs: Tab[] = ['Memory', 'Registers', 'Breakpoints']
const actions = [
  { key: 'continue', name: 'Continue', title: 'Continue (F5)' },
  { key: 'next', name: 'Next', title: 'Step over (F10)' },
  { key: 'step', name: 'Step', title: 'Step into (F11)' },
  { key: 'stepi', name: 'Step i', title: 'Step one instruction' },
] as const
const splitHex = (hex: string) => hex.match(/[0-9a-f]{2}/gi) ?? []
const hexAddress = (address: string, offset: number) => {
  try { return '0x' + (BigInt(address) + BigInt(offset)).toString(16) }
  catch { return offset === 0 ? address : '+' + offset.toString(16) }
}

const SourceText = memo(function SourceText({ text }: { text: string }) {
  // Preserve every character, including whitespaces and string literals.
  const parts = text.split(/(\/\/.*$|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|^\s*#\s*\w+|\b(?:void|return|char|int|long|struct|unsigned|static|const|volatile|if|else|while|for|typedef|sizeof|__attribute__)\b|\b(?:0x[\da-fA-F]+|\d+)\b)/g)
  return <>{parts.map((s, i) => {
    if (i % 2 === 0) return s
    const c = s.startsWith('//') ? 'comment' : /^["']/.test(s) ? 'string' : /^\d/.test(s) ? 'number' : 'keyword'
    return <span key={i} className={'gd-' + c}>{s}</span>
  })}</>
})

function centerLine(box: HTMLElement | null, target: HTMLElement | null) {
  if (!box || !target) return
  const top = target.offsetTop, bottom = top + target.offsetHeight, margin = Math.min(3 * target.offsetHeight, box.clientHeight / 3)
  if (top < box.scrollTop + margin || bottom > box.scrollTop + box.clientHeight - margin) {
    box.scrollTop = Math.max(0, top - (box.clientHeight - target.offsetHeight) / 2)
  }
}

const SourceRows = memo(function SourceRows({ source, line, breakpoints, stopped }: Pick<GdbDesk, 'source'|'line'|'breakpoints'> & {stopped: boolean}) {
  const rows = useMemo(() => source ? source.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n') : [], [source])
  const marks = useMemo(() => new Set(breakpoints.map(b => b.line)), [breakpoints])
  return <div className="gd-code">{rows.map((text, i) => {
    const n = i + 1, isHere = line === n, bp = marks.has(n)
    const label = (bp ? 'Remove breakpoint on line ' : 'Set breakpoint on line ') + n
    return <div key={n} className="gd-code-line" data-current={isHere || undefined}>
      <button className="gd-gutter" type="button" data-line={n} disabled={!stopped} aria-label={label} title={label} aria-pressed={bp}>
        <span className="gd-break-mark" aria-hidden="true" /><span className="gd-lineno">{n}</span>
      </button>
      <span className="gd-arrow" aria-hidden="true">{isHere ? '▸' : ''}</span>
      <code aria-current={isHere ? 'step' : undefined}><SourceText text={text} /></code>
    </div>
  })}</div>
})

function Source({ desk, stopped }: Props & { stopped: boolean }) {
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    centerLine(list.current, list.current?.querySelector('[data-current]') ?? null)
  }, [desk.line, desk.source])
  return <section className="gd-source" aria-label="Source code">
    <div className="gd-section-bar">
      <b>zm.c</b>
      {desk.func && <span className="gd-function">{desk.func}</span>}
      {desk.address && <code className="gd-pc">{desk.address}</code>}
    </div>
    <div className="gd-list" ref={list} aria-label="Source lines" tabIndex={0} onClick={e => {
      const button = (e.target as Element).closest<HTMLButtonElement>('button[data-line]')
      if (stopped && button && !button.disabled) desk.toggleBreak(Number(button.dataset.line))
    }}>
      <SourceRows source={desk.source} line={desk.line} breakpoints={desk.breakpoints} stopped={stopped}/>
    </div>
  </section>
}

function Memory({ desk, stopped }: Props & { stopped: boolean }) {
  const [expression, setExpression] = useState(desk.memory?.expr ?? '&page')
  const [edited, setEdited] = useState(false)
  const value = edited ? expression : desk.memory?.expr ?? expression
  function read(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!stopped || !value.trim()) return
    desk.inspect(value.trim())
    setExpression(value.trim())
    setEdited(false)
  }
  const mem = desk.memory, bytes = mem ? splitHex(mem.hex) : []
  return <>
    <form className="gd-watch" onSubmit={read}>
      <span className="gd-address-icon" aria-hidden="true">@</span>
      <input type="text" aria-label="Memory address or expression" spellCheck={false} autoCapitalize="off" autoComplete="off" disabled={!stopped} value={value}
        onChange={e => { setEdited(true); setExpression(e.target.value) }} />
      <button type="submit" disabled={!stopped || !value.trim()}>Read</button>
    </form>
    <div className="gd-dump" aria-label="Memory bytes" tabIndex={0}>
      {mem && Array.from({ length: Math.ceil(bytes.length / 8) }, (_, i) => {
        const offset = i * 8, row = bytes.slice(offset, offset + 8)
        const ascii = row.map(pair => {
          const value = parseInt(pair, 16)
          return value >= 32 && value <= 126 ? String.fromCharCode(value) : '·'
        }).join('')
        return <div className="gd-dump-row" key={offset}>
          <code className="gd-addr">{hexAddress(mem.address, offset)}</code>
          <span className="gd-byte-group">{row.map((pair, j) => <code key={j} className={pair === '00' ? 'gd-zero' : undefined}>{pair}</code>)}</span>
          <samp>{ascii}</samp>
        </div>
      })}
    </div>
  </>
}

function Inspector({ desk, stopped }: Props & { stopped: boolean }) {
  const [tab, setTab] = useState<Tab>('Memory')
  const id = useId()
  function tabKey(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const idx = e.key === 'ArrowRight' ? (i + 1) % 3 : e.key === 'ArrowLeft' ? (i + 2) % 3 : e.key === 'Home' ? 0 : e.key === 'End' ? 2 : -1
    if (idx < 0) return
    e.preventDefault()
    setTab(tabs[idx])
    e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role=tab]')[idx]?.focus({ preventScroll: true })
  }
  return <section className="gd-inspector" aria-label="Inspector">
    <div role="tablist" aria-label="Inspector" className="gd-tabs">{tabs.map((name, i) =>
      <button id={id + i} aria-controls={id + '-panel'} type="button" key={name} role="tab" tabIndex={tab === name ? 0 : -1} aria-selected={tab === name}
        onKeyDown={e => tabKey(e, i)} onClick={() => setTab(name)}>{name}
        {name === 'Breakpoints' && desk.breakpoints.length > 0 && <span className="gd-count">{desk.breakpoints.length}</span>}
      </button>)}</div>
    <div className="gd-inspect-body" role="tabpanel" id={id + '-panel'} aria-labelledby={id + tabs.indexOf(tab)}>
      {tab === 'Memory' && <Memory desk={desk} stopped={stopped} />}
      {tab === 'Registers' && <dl className="gd-regs">{desk.registers.map(r =>
        <div key={r.name}><dt>{r.name}</dt><dd>{r.value}</dd></div>)}</dl>}
      {tab === 'Breakpoints' && (desk.breakpoints.length ?
        <ul className="gd-breaks">{desk.breakpoints.map(b =>
          <li key={b.id}><span className="gd-bp-id">#{b.id}</span><b>{b.line ? 'zm.c:' + b.line : b.address || 'Pending'}</b>
            {b.line && b.address && <code>{b.address}</code>}
            <button type="button" disabled={!stopped} aria-label={'Delete breakpoint ' + b.id} title="Delete breakpoint"
              onClick={() => desk.command('delete ' + b.id)}>×</button>
          </li>)}</ul> : <p className="gd-empty">No breakpoints</p>)}
    </div>
  </section>
}

const Transcript = memo(function Transcript({ lines, followRef, label }: { lines: string[]; followRef: RefObject<boolean>; label:string }) {
  const log = useRef<HTMLPreElement>(null)
  const spans = useMemo(() => terminalSpans(lines.join('\n')), [lines])
  useLayoutEffect(() => {
    if (followRef.current && log.current) log.current.scrollTop = log.current.scrollHeight
  }, [lines, followRef])
  return <pre className="gd-transcript" ref={log} role="log" aria-label={label} aria-live="off" tabIndex={0}
    onScroll={e => { const el = e.currentTarget; followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 12 }}>{spans.map((span, i) => <span key={i} style={span.style}>{span.text}</span>)}</pre>
})

function ShellStartup({stage}:{stage:'linux'|'shell'}) {
  const [startedAt]=useState(Date.now)
  return <div className="gd-startup">
    <div className="gd-boot-head">
      <strong role="status">{stage==='linux'?'Starting Linux in this tab…':'Page live. Connecting shell…'}</strong>
      <Elapsed startedAt={startedAt} running/>
    </div>
    <p className="gd-boot-detail">You can minimize the console and keep browsing.</p>
  </div>
}

type CommandBox = {insert(text:string):void;focusWhenReady():void;rememberStep(line:string):void}
function Console({mode,lines,promptText,enabled,showPrompt,rawInput,run,complete,box,covered,pid,suggest,starting}:{
  mode:ConsoleMode;lines:string[];promptText:string;enabled:boolean;showPrompt:boolean;rawInput:boolean;
  complete:(prefix:string)=>Promise<string[]>
  run:(input:string)=>Promise<void>;box:RefObject<CommandBox|null>;covered:boolean;pid?:string|null;suggest:Suggest
  starting?:'linux'|'shell'
}) {
  const [inputs,setInputs]=useState({shell:'',gdb:''})
  const [welcome,setWelcome]=useState(true)
  const input=inputs[mode], setInput=(s:string)=>setInputs(v=>({...v,[mode]:s}))
  const field=useRef<HTMLInputElement>(null),pendingFocus=useRef(false)
  const terminal=useRef<HTMLElement>(null),wantsFocus=useRef(false),sending=useRef(false)
  const owner=mode==='gdb'&&pid?pid:null
  const [last,setLast]=useState<{pid:string|null;line:string}>({pid:owner,line:''})
  // Detach and -S reset only re-execution. Arrow-key history and drafts survive.
  if(last.pid!==owner)setLast({pid:owner,line:''})
  const repeat=owner&&last.pid===owner?last.line:''
  const histories=useRef({shell:{lines:[] as string[],pos:0,draft:''},gdb:{lines:[] as string[],pos:0,draft:''}})
  const history=histories.current[mode], follow=useRef(true)
  const prompt=useMemo(()=>terminalSpans(promptText),[promptText])
  const name=mode==='shell'?'Shell':'GDB'
  const {matches,tab,cancel}=usePromptCompletion(field,mode+owner,enabled&&!rawInput&&!covered,complete,setInput)
  useImperativeHandle(box,()=>({focusWhenReady(){pendingFocus.current=true},rememberStep(line){
    setLast({pid:owner,line})
    pendingFocus.current=true
  },insert(text){
    setInputs(v=>({...v,[mode]:text}))
    const h=histories.current[mode];h.draft=text;h.pos=h.lines.length
    if(field.current?.closest('[hidden]'))return
    if(field.current?.closest('[inert]'))pendingFocus.current=true
    else field.current?.focus({preventScroll:true})
  }}),[mode,owner])
  useEffect(()=>{
    const doc=terminal.current?.ownerDocument
    function moved(e:Event){
      const el=e.target
      if(el instanceof Element && (e.type==='pointerdown'||el!==doc?.body) && (!terminal.current?.contains(el)||el.closest('.gd-transcript'))){
        wantsFocus.current=false;pendingFocus.current=false
      }
    }
    doc?.addEventListener('focusin',moved,true);doc?.addEventListener('pointerdown',moved,true)
    return ()=>{doc?.removeEventListener('focusin',moved,true);doc?.removeEventListener('pointerdown',moved,true)}
  },[])
  useLayoutEffect(()=>{
    const el=field.current, surface=terminal.current,doc=surface?.ownerDocument
    if(surface?.closest('.gdb-dock')?.closest('[hidden]')||doc?.visibilityState==='hidden'||doc?.getSelection()?.toString()){
      pendingFocus.current=false;wantsFocus.current=false;return
    }
    if(!el||!showPrompt||!enabled||covered||surface?.closest('[hidden]'))return
    const active=doc?.activeElement
    if(pendingFocus.current||active===surface?.closest('.gdb-dock')||
      (wantsFocus.current&&(!active||active===doc?.body||surface?.contains(active)))){
      pendingFocus.current=false;el.focus({preventScroll:true})
    }
  },[covered,enabled,showPrompt,mode,pid])
  function send(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    if(!enabled||covered||terminal.current?.closest('[hidden],[inert]')||(mode==='gdb'&&sending.current))return
    const line=mode==='gdb'?input.trim()||repeat:input
    if(!rawInput&&!line.trim())return
    cancel()
    if(mode==='shell')setWelcome(false)
    if(mode==='gdb'){
      sending.current=true
      setLast({pid:owner,line:owner&&repeatableGdbCommand(line)?line:''})
    }
    if(!rawInput&&history.lines.at(-1)!==line)history.lines=[...history.lines.slice(-99),line]
    history.pos=history.lines.length; history.draft=''; follow.current=true
    if(e.currentTarget.contains(document.activeElement))wantsFocus.current=true
    setInput('')
    const finished=()=>{if(mode==='gdb')sending.current=false}
    void run(line).then(finished,finished)
  }
  function keys(e:KeyboardEvent<HTMLInputElement>){
    if(e.key==='Escape'&&matches){e.preventDefault();e.stopPropagation();cancel();return}
    if(e.key==='Tab'){
      const el=e.currentTarget
      if(!rawInput&&enabled&&!covered&&!e.nativeEvent.isComposing&&!e.shiftKey&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&el.selectionStart&&input.trim()){
        e.preventDefault()
        if(!e.repeat)void tab(el)
      }else wantsFocus.current=false
      return
    }
    if(matches)cancel()
    if(e.key==='Enter'&&(e.nativeEvent.isComposing||e.nativeEvent.keyCode===229||(mode==='gdb'&&e.repeat))){e.preventDefault();return}
    if(rawInput || !enabled || e.nativeEvent.isComposing || (e.key!=='ArrowUp' && e.key!=='ArrowDown') || !history.lines.length)return
    e.preventDefault()
    if(history.pos===history.lines.length)history.draft=input
    history.pos=Math.max(0,Math.min(history.lines.length,history.pos+(e.key==='ArrowUp'?-1:1)))
    setInput(history.lines[history.pos]??history.draft)
  }
  return <section className="gd-terminal" ref={terminal} aria-label={name+' console'} inert={covered} onClick={e=>{
    if(covered||e.button!==0||e.detail>1||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey||window.getSelection()?.toString())return
    const target=e.target
    if(!(target instanceof Element)||target.closest('input,button,textarea,select,a,summary,[contenteditable=true]'))return
    if(terminal.current?.closest('[hidden],[inert]'))return
    wantsFocus.current=true
    if(enabled)field.current?.focus({preventScroll:true})
  }}>
    {starting&&<ShellStartup stage={starting}/>}
    {mode==='shell' && showPrompt && !rawInput && welcome && <div className="gd-shell-welcome">
      <span>This page runs in your tab’s Linux guest.</span>
      <button type="button" onClick={()=>{setWelcome(false);field.current?.focus({preventScroll:true})}}>Explore shell</button>
      <button type="button" disabled={!enabled||!!input} onClick={()=>suggest('debugger')}
        title="Insert debugger into the prompt. Press Enter to start.">Debug this page ↵</button>
    </div>}
    <Transcript lines={lines} followRef={follow} label={name+' output'}/>
    {matches&&matches.values.length!==1&&<div className="gd-matches" role="status">
      {matches.values.length?matches.values.slice(Math.max(0,matches.index-3),Math.max(0,matches.index-3)+8)
        .map(text=><span key={text} aria-current={text===matches.values[matches.index]||undefined}>{text}</span>):'No matches'}
    </div>}
    {showPrompt && <form className="gd-command" onSubmit={send}>
      <span aria-hidden="true">{prompt.map((part,i)=><span key={i} style={part.style}>{part.text}</span>)}</span>
      <input ref={field} type="text" aria-label={name+' command'} disabled={mode==='gdb'&&!enabled} readOnly={!enabled} value={input} placeholder={rawInput?'Send input to the running command':mode==='shell'?'Enter a Linux command':'Enter a GDB command'} spellCheck={false} autoCapitalize="off" autoComplete="off"
        onFocus={()=>{wantsFocus.current=true}} onBlur={cancel} onChange={e=>{cancel();setInput(e.target.value);history.pos=history.lines.length}} onKeyDown={keys}/>
      <button type="submit" aria-label="Run command" title={!input.trim()&&repeat?'Repeat '+repeat+' (Enter)':'Run command (Enter)'} disabled={!enabled||(!rawInput&&!input.trim()&&!repeat)}>{rawInput?'Send':'Run'} ↵</button>
    </form>}
  </section>
}

const stageNames: Record<StartupStage, string> = {
  check: 'Checking browser support', assets: 'Loading runtime files', download: 'Downloading runtime',
  verify: 'Verifying runtime files', boot: 'Booting Linux', connect: 'Using the running Linux guest', prepare: 'Preparing the guest',
  debugger: 'Starting GNU GDB', pwndbg: 'Loading Pwndbg', attach: 'Attaching to zm.md', entry: 'Waiting for the first instruction', restart: 'Restarting zm.md',
}
function formatBytes(n: number) {
  if (n < 1024) return n + ' B'
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KiB'
  return (n / (1024 * 1024)).toFixed(1) + ' MiB'
}
function Elapsed({ startedAt, running, fileFinish }: { startedAt: number; running: boolean; fileFinish?: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!running) return
    // Only the clock rerenders on a tick. Skip background tabs completely.
    let timer: number | undefined
    const tick = () => setNow(Date.now())
    const visibility = () => {
      window.clearInterval(timer)
      if (!document.hidden) { tick(); timer = window.setInterval(tick, 1000) }
    }
    visibility()
    document.addEventListener('visibilitychange', visibility)
    return () => {window.clearInterval(timer); document.removeEventListener('visibilitychange', visibility)}
  }, [startedAt, running])
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000))
  const left = running && fileFinish ? Math.ceil((fileFinish - now) / 1000) : 0
  const remaining = left >= 60 ? Math.ceil(left / 60) + ' min' : left + ' s'
  return <span className="gd-boot-time" aria-live="off">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')} elapsed
    {left > 0 && ' · ~' + remaining + ' left for files'}</span>
}
const BootLog = memo(function BootLog({ lines, preview, failed=false }: { lines:string[];preview:boolean;failed?:boolean }) {
  const text = useMemo(() => lines.join('\n'), [lines])
  return <div className="gd-boot-lines">
    <details key={String(failed)} className="gd-boot-log" open={failed||undefined}><summary>{failed?'Boot log':'Diagnostics'}</summary>
      {!failed&&<p className="gd-diagnostic-label">Boot log</p>}
      <pre tabIndex={0} aria-label="Boot log output" aria-live="off">{text}</pre>
    </details>
    {preview&&!failed&&<pre className="gd-boot-tail" aria-label="Latest boot messages" aria-live="off">{lines.slice(-3).join('\n')}</pre>}
  </div>
})
function StartupPanel({ startup, loading }: { startup: GdbStartup; loading: boolean }) {
  const { stage, detail, loadedBytes, totalBytes, persistentBytesRead, startedAt } = startup
  const transfer = loadedBytes !== undefined
  const known = totalBytes !== undefined && totalBytes > 0
  const heading = stage==='download' && known && detail ? detail : stageNames[stage]
  const step = ['attach','entry','restart'].includes(stage) ? 2 :
    ['boot','connect','prepare','debugger','pwndbg'].includes(stage) ? 1 : 0
  return <section className="gd-startup" aria-label="Startup progress">
    <ol className="gd-phases" aria-label="Startup stages">
      {['Files','Initialize','Connect'].map((name,i)=>
        <li key={name} aria-current={step===i?'step':undefined}>{name}</li>)}
    </ol>
    <div className="gd-boot-head"><strong role="status">{heading}</strong><Elapsed startedAt={startedAt} running={loading} fileFinish={startup.estimatedFileFinish}/></div>
    {detail && detail!==heading && <div className="gd-boot-detail">{detail}</div>}
    {transfer && <div className="gd-boot-transfer">
      {known && <progress aria-label={heading} value={Math.min(loadedBytes, totalBytes)} max={totalBytes}/>}
      <span>{known && stage==='download' && <strong>{Math.min(100,Math.floor(100 * loadedBytes / totalBytes))}% · </strong>}
        {formatBytes(loadedBytes)}{known && ' / ' + formatBytes(totalBytes)}
        {(stage==='debugger'||stage==='pwndbg') && ' read'}
        {!!persistentBytesRead && ' · ' + formatBytes(persistentBytesRead) + ' from browser cache'}</span>
    </div>}
    {startup.lines.length > 0 && <BootLog lines={startup.lines} preview failed={!loading}/>}
  </section>
}

const tints = [
  ['Gold', 'ffe066'], ['Ice', '94dfff'], ['Rose', 'ff95b3'], ['Mint', '8df0bc'],
] as const
type Suggest = (cmd:string)=>void
function SessionActions({shell,enabled,suggest}:{shell:boolean;enabled:boolean;suggest:Suggest}){
  const id=useId()
  if(shell)return <div className="gd-action-list">
    <button type="button" aria-label="debugger" aria-describedby={id+'-attach'} disabled={!enabled} onClick={()=>suggest('debugger')}>
      <code>debugger</code><span id={id+'-attach'}>Attach to the running page.</span>
    </button>
    <button type="button" aria-label="debugger -S" aria-describedby={id+'-entry'} disabled={!enabled} onClick={()=>suggest('debugger -S')}>
      <code>debugger -S</code><span id={id+'-entry'}>Restart the page and stop at the first instruction.</span>
    </button>
  </div>
  return <section className="gd-session-actions" aria-label="Session">
    <h3>Session</h3>
    <div className="gd-action-list"><button type="button" aria-label="debugger -S" aria-describedby={id+'-restart'} disabled={!enabled} onClick={()=>suggest('debugger -S')}>
      <span id={id+'-restart'}>Restart at entry</span><code>debugger -S</code>
    </button></div>
  </section>
}
const names = {title:'Page title',subtitle:'Subtitle',tagline:'Tagline',cv_title:'CV heading',cv_text:'CV text',cv_markdown:'CV Markdown'}
const projectText = ['name','desc','url','lang','tag'] as const
const projectNames = {name:'Project name',desc:'Description',url:'Project URL',lang:'Language',tag:'Tag'}
const guide = [
  ['Inspect fields','ptype page'], ['Read title bytes',`x/${titleCapacity}cb page.title`], ['Read stars','p page.stars'],
  ['List breakpoints','info breakpoints'], ['Step one instruction','si'],
] as const
const drawPoints = ['draw_page','draw_title','paint_sky','draw_sky','draw_hero','draw_theme','draw_about','draw_journey','draw_project','draw_skills','draw_cv','draw_contact','draw_navigation','draw_css']
const quickCommands = [
  ['Page fields','ptype page'],
  ['Break at title','break draw_title'],
  ['Break at CV','break draw_cv'],
  ['Break at project','break draw_project'],
  ['Break at theme','break draw_theme'],
  ['Break at sky','break paint_sky'],
  ['Rename to Nova','set var page.title = "Nova"'],
  ['Pwndbg registers','context regs'],
  ['Breakpoints','info breakpoints'],
] as const
const narrowQuery = '(max-width: 740px)'
const isNarrow = () => typeof window !== 'undefined' && (window.matchMedia?.(narrowQuery).matches ?? window.innerWidth <= 740)
function watchWidth(listener:()=>void) {
  const mq=window.matchMedia?.(narrowQuery)
  if(mq){mq.addEventListener('change', listener);return ()=>mq.removeEventListener('change', listener)}
  window.addEventListener('resize',listener);return ()=>window.removeEventListener('resize',listener)
}
const wideServer=()=>false
const editable=(node:EventTarget|null) => node instanceof Element && !!node.closest('input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=textbox],[role=combobox],[role=spinbutton]')

function QuickCommands({stopped,suggest}:{stopped:boolean;suggest:Suggest}){
  return <div className="gd-quick" aria-label="Number shortcuts">
    <p><b>Shortcuts</b> <span>1–9 · Enter to run</span></p>
    <div className="gd-quick-keys">{quickCommands.map(([name,cmd],i)=>
      <button type="button" key={cmd} aria-keyshortcuts={String(i+1)} disabled={!stopped}
        title={cmd} onClick={()=>suggest(cmd)}><kbd>{i+1}</kbd>{name}</button>)}</div>
  </div>
}

function TextDraft({field,label,initial='',disabled,suggest}:{field:TextField;label:string;initial?:string;disabled:boolean;suggest:Suggest}) {
  const [draft,setDraft] = useState(initial)
  const result = useMemo(() => textCommand(field,draft),[field,draft]), hint = useId()
  const multiline=multilineField(field)
  const props={'aria-label':label,'aria-describedby':hint,'aria-invalid':!!result.error,
    maxLength:Math.max(128,result.limit*2),value:draft,disabled,spellCheck:false}
  return <form className="gd-live-title" data-multiline={multiline||undefined} onSubmit={e => {
    e.preventDefault()
    if (!disabled && result.command) suggest(result.command)
  }}>
    <label>{label}{multiline ?
      <textarea {...props} rows={field==='css'?5:3} onChange={e=>setDraft(e.target.value)}/> :
      <input type="text" {...props} onChange={e=>setDraft(e.target.value)}/>}</label>
    <button type="submit" aria-label={field==='title'?'Insert title command':'Insert '+label.toLowerCase()+' command'} disabled={disabled || !result.command}>Insert command</button>
    <small id={hint} className={result.error ? 'gd-live-invalid' : undefined}>{result.error || result.size+' / '+result.limit+' B'}</small>
  </form>
}
function SectionCommands({stopped,suggest}:{stopped:boolean;suggest:Suggest}){
  const [group,setGroup]=useState(0),[item,setItem]=useState(0)
  const [byte,setByte]=useState<'sky_seed'|'sky_phase'>('sky_seed'),[value,setValue]=useState('42')
  const byteOK=/^(0|[1-9]\d{0,2})$/.test(value)&&Number(value)<=255
  const section=siteSections[group],entry=section.items[item]
  return <div className="gd-site-fields" role="group" aria-label="Site content commands">
    <div className="gd-guide-line">
      <label>Section <select aria-label="Site section" value={section.name} onChange={e=>{setGroup(siteSections.findIndex(x=>x.name===e.target.value));setItem(0)}}>
        {siteSections.map(s=><option key={s.name}>{s.name}</option>)}
      </select></label>
      {section.items.length>1&&<select aria-label="Section field" value={entry.field} onChange={e=>setItem(section.items.findIndex(x=>x.field===e.target.value))}>
        {section.items.map(x=><option value={x.field} key={x.field}>{x.label}</option>)}
      </select>}
    </div>
    <div className="gd-field-expression"><code>page.{entry.field}</code>
      <button type="button" disabled={!stopped} title={'x/16cb &page.'+entry.field} onClick={()=>suggest('x/16cb &page.'+entry.field)}>Inspect bytes</button></div>
    {section.name==='Sky'&&<div className="gd-guide-line"><select aria-label="Sky byte field" value={byte} onChange={e=>setByte(e.target.value as typeof byte)}>
      <option value="sky_seed">Sky seed</option><option value="sky_phase">Sky phase</option></select>
      <input className="gd-field-byte" type="number" aria-label="Sky byte value" min={0} max={255} value={value} onChange={e=>setValue(e.target.value)}/>
      <button type="button" aria-label="Insert sky byte command" disabled={!stopped||!byteOK} onClick={()=>suggest('set var page.'+byte+' = '+Number(value))}>Insert command</button></div>}
    <TextDraft key={section.name+'.'+entry.field} field={entry.field} label="Section text" initial={entry.example} disabled={!stopped} suggest={suggest}/>
  </div>
}
function SiteCommands({stopped,suggest}:{stopped:boolean;suggest:Suggest}){
  const [cv,setCV]=useState<'cv_title'|'cv_text'|'cv_markdown'>('cv_title')
  const [project,setProject]=useState(0), [property,setProperty]=useState<typeof projectText[number]>('name')
  const [style,setStyle]=useState<ColorField>('accent'), [color,setColor]=useState('#94dfff')
  const pfield:TextField=`projects[${project}].${property}`
  return <div className="gd-site-commands">
    <SectionCommands stopped={stopped} suggest={suggest}/>
    <div className="gd-guide-line" role="group" aria-label="CV commands">
      <label>CV <select aria-label="CV field" value={cv} onChange={e=>setCV(e.target.value as typeof cv)}>
        {(['cv_title','cv_text','cv_markdown'] as const).map(v=><option key={v} value={v}>{names[v]}</option>)}
      </select></label>
      <TextDraft key={cv} field={cv} initial={cv==='cv_title'?'Field notes':'Edited in GDB'} label={names[cv]} disabled={!stopped} suggest={suggest}/>
    </div>
    <div className="gd-guide-line" role="group" aria-label="Project commands">
      <label>Project <select aria-label="Project number" value={project} onChange={e=>setProject(Number(e.target.value))}>
        {Array.from({length:12},(_,i)=><option key={i} value={i}>{i < 6 ? 'Featured ' : 'Side '}{i%6+1}</option>)}
      </select></label>
      <select aria-label="Project field" value={property} onChange={e=>setProperty(e.target.value as typeof property)}>
        {projectText.map(v=><option key={v} value={v}>{projectNames[v]}</option>)}
      </select>
      <TextDraft key={pfield} field={pfield} label={projectNames[property]} initial={property==='name'?'Night sky':''} disabled={!stopped} suggest={suggest}/>
    </div>
    <div className="gd-guide-line" role="group" aria-label="Theme color commands">
      <label>Theme <select aria-label="Theme color field" value={style} onChange={e=>setStyle(e.target.value as ColorField)}>
        <option value="accent">Accent</option><option value="bg">Background</option><option value="ink">Text</option>
      </select></label>
      <label>Color <input type="color" aria-label="Theme color" value={color} onChange={e=>setColor(e.target.value)}/></label>
      <code>{color}</code>
      <button type="button" aria-label="Insert theme color command" disabled={!stopped} onClick={()=>suggest(colorCommand(style,color.slice(1)))}>Insert command</button>
    </div>
  </div>
}

function LiveEdit({ desk, stopped, suggest }: Props & { stopped:boolean; suggest:Suggest }) {
  const output = desk.status === 'exited' || desk.status === 'running'
  const hex = (output ? desk.frameHex : desk.livePageHex) ?? ''
  const values = useMemo(()=>decodeSiteControls(hex),[hex])
  const [field,setField]=useState<'title'|'subtitle'|'tagline'>('title')
  const [draw,setDraw]=useState('draw_title')
  return <details className="gd-live-edit">
    <summary><span className="gd-disclosure" aria-hidden="true">▸</span> Command guide <small>{output ? hex?'Program output':'Awaiting frame' : 'Live memory'}</small></summary>
    <div className="gd-live-body">
      <div className="gd-live-choices gd-guide-actions" role="group" aria-label="First GDB commands">
        {guide.map(([name,cmd])=><button type="button" key={cmd} disabled={!stopped} title={cmd} onClick={()=>suggest(cmd)}>{name}</button>)}
      </div>
      <div className="gd-live-choices" role="group" aria-label="Drawing breakpoints"><label>Break on <select aria-label="Draw function" value={draw} onChange={e=>setDraw(e.target.value)}>
          {drawPoints.map(fn=><option key={fn}>{fn}</option>)}</select></label>
        <button type="button" disabled={!stopped} title={'break '+draw} onClick={()=>suggest('break '+draw)}>Insert breakpoint</button>
      </div>
      {values && <>
        <div className="gd-guide-line">
          <label>Hero <select aria-label="Hero text field" value={field} onChange={e=>setField(e.target.value as typeof field)}>
            {(['title','subtitle','tagline'] as const).map(v=><option key={v} value={v}>{names[v]}</option>)}
          </select></label>
          <TextDraft key={field} field={field} label={names[field]} initial={field==='title'?values.title:'From the debugger'} disabled={!stopped} suggest={suggest}/>
        </div>
        <div className="gd-live-choices" role="group" aria-label="Sky tint"><span>Tint</span>{tints.map(([name,data]) =>
          <button type="button" key={data} disabled={!stopped} aria-pressed={values.tint === '#'+data} onClick={()=>suggest(colorCommand('tint',data))}>
            <i aria-hidden="true" style={{backgroundColor:'#'+data}}/>{name}
          </button>
        )}<small>{values.tint}</small></div>
        <div className="gd-live-choices" role="group" aria-label="Star count"><span>Stars</span>{[3,5,7,120].map(n =>
          <button type="button" key={n} disabled={!stopped} aria-label={n+' stars'} aria-pressed={values.dust === n}
            onClick={()=>suggest('set var page.stars = '+n)}>{n}</button>
        )}<small>{values.dust} stars</small></div>
        <SiteCommands stopped={stopped} suggest={suggest}/>
        {stopped&&desk.livePageHex&&<TitleMemory hex={desk.livePageHex.slice(0,titleCapacity*2)} suggest={suggest}/>}
      </>}
    </div>
  </details>
}

export default function GdbPanel(props:PanelProps) {
  const {desk,shell}=props
  const mode:ConsoleMode=desk?'gdb':'shell'
  const root = useRef<HTMLElement>(null)
  const commandBox = useRef<CommandBox>(null), lastSuggestion = useRef<number|undefined>(undefined)
  const plugin=desk?.pluginStatus
  const promptText=desk?desk.prompt??'':'›'
  // Startup and recovery may expose intermediate GDB states. Never open a
  // command line until the guest reports both plugin readiness and its prompt.
  const verifiedPrompt=useMemo(()=>plugin==='ready'&&/pwndbg/i.test(terminalSpans(promptText).map(p=>p.text).join('')),[plugin,promptText])
  const active=!!desk&&verifiedPrompt&&['stopped','running','exited'].includes(desk.status)
  const stopped=active&&desk?.status==='stopped'&&!desk.busy
  const running=active&&desk?.status==='running'
  const [localFull,setLocalFull]=useState(false)
  const full=props.fullscreen?.active??localFull,setFull=props.fullscreen?.set??setLocalFull
  const panelWindow=usePanelWindow(root,full)
  const narrow=useSyncExternalStore(watchWidth,isNarrow,wideServer)||panelWindow.small
  const layout=narrow?(desk?'drawer':'strip'):'columns'
  const [sidebarPrefs,setPrefs]=useState<Partial<Record<typeof layout,boolean>>>({})
  const [inspectorVisited,setInspectorVisited]=useState(false)
  const sidebarOpen=sidebarPrefs[layout]??(layout!=='drawer')
  const drawerOpen=layout==='drawer'&&sidebarOpen
  const setSidebar=(open:boolean)=>setPrefs(p=>({...p,[layout]:open}))
  const sidebarId=useId()
  const sideToggle=useRef<HTMLButtonElement>(null), fullToggle=useRef<HTMLButtonElement>(null)
  const pendingSideFocus=useRef(false),sideClose=useRef<HTMLButtonElement>(null)
  function toggleSidebar(){
    pendingSideFocus.current=layout==='drawer'&&!sidebarOpen
    setSidebar(!sidebarOpen)
  }
  useLayoutEffect(()=>{
    if(drawerOpen&&pendingSideFocus.current)sideClose.current?.focus()
    pendingSideFocus.current=false
  },[drawerOpen])
  const [pausing,setPausing] = useState(false)
  const [pauseError,setPauseError] = useState('')
  useLayoutEffect(() => { root.current?.focus({ preventScroll: true }) }, [])
  useEffect(()=>{
    if(!full)return
    const onFullscreenKey=(e:globalThis.KeyboardEvent)=>{
      if(e.defaultPrevented||root.current?.closest('[hidden]'))return
      if(e.key==='Escape' && !e.isComposing){
        e.preventDefault();setFull(false);fullToggle.current?.focus({preventScroll:true});return
      }
      if(e.key!=='Tab')return
      const scope=root.current?.closest('.site-debug-dock')??root.current
      if(!scope)return
      const controls=Array.from(scope.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),summary,[tabindex="0"]'))
        .filter(el=>el.getClientRects().length>0)
      if(!controls.length)return
      const first=controls[0],last=controls[controls.length-1]
      if(e.shiftKey && document.activeElement===first){e.preventDefault();last.focus()}
      if(!e.shiftKey && (document.activeElement===last || !scope.contains(document.activeElement))){e.preventDefault();first.focus()}
    }
    document.addEventListener('keydown',onFullscreenKey)
    return ()=>document.removeEventListener('keydown',onFullscreenKey)
  },[full,setFull])
  const external = desk?.suggestedCommand
  useEffect(() => {
    if (!external || !stopped || lastSuggestion.current === external.id || !commandBox.current) return
    lastSuggestion.current = external.id
    if(narrow)setPrefs(p=>({...p,drawer:false}))
    commandBox.current.insert(external.text)
  },[external,stopped,narrow])
  const suggest = (cmd:string) => {
    if(!stopped && shell?.status!=='ready')return
    if(shell&&debuggerCommand(cmd))props.previewDebugger?.()
    if(drawerOpen)setSidebar(false)
    commandBox.current?.insert(cmd)
  }
  function submit(line:string):Promise<void>{
    if(!desk)return shell.run(line)
    if(debuggerCommand(line)==='entry'){
      return stopped?Promise.resolve(desk.restart('entry')):Promise.resolve()
    }
    return desk.command(line)
  }
  async function pause(){
    if (!desk || pausing || !running) return
    setPausing(true); setPauseError('')
    try {await desk.pause()} catch(e){setPauseError(e instanceof Error?e.message:'Could not pause zm.md.')} finally {setPausing(false)}
  }
  const error=desk?.error||shell?.error||(plugin==='failed'?'Pwndbg could not start.':
    plugin==='ready'&&desk?.status==='stopped'&&!verifiedPrompt?'Pwndbg prompt unavailable.':'')
  const loading=!!desk&&!active&&!error&&desk.status!=='error'
  const text=desk?(loading?'Starting':error?'Unavailable':{loading:'Starting',stopped:'Stopped',running:'Running',exited:'Exited',error:'Unavailable'}[desk.status]):
    {starting:'Starting shell',ready:'Ready',busy:'Running command',error:'Unavailable'}[shell.status]
  const toolsAvailable=!!shell||active
  function resume(kind:Parameters<GdbDesk['resume']>[0]){
    if(!stopped||!desk)return
    commandBox.current?.rememberStep(kind)
    void desk.resume(kind)
  }
  function shortcut(e: KeyboardEvent<HTMLElement>) {
    if(e.defaultPrevented || e.nativeEvent.isComposing)return
    if(e.key==='Escape' && !full && drawerOpen){e.preventDefault();e.stopPropagation();setSidebar(false);sideToggle.current?.focus();return}
    if(shell?.status==='busy' && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase()==='c' && !window.getSelection()?.toString()){
      e.preventDefault();shell.interrupt();return
    }
    if (!stopped || !desk || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat) return
    if(/^[1-9]$/.test(e.key) && !editable(e.target)){
      e.preventDefault();e.stopPropagation();suggest(quickCommands[Number(e.key)-1][1]);return
    }
    const kind = e.key === 'F5' ? 'continue' : e.key === 'F10' ? 'next' : e.key === 'F11' ? 'step' : null
    if (kind) { e.preventDefault(); resume(kind) }
  }
  return <section className="gdb-dock" data-mode={mode} data-status={desk?.status??shell?.status} data-plugin-status={desk?plugin:undefined} data-fullscreen={full||undefined}
    data-layout={layout} data-sidebar={toolsAvailable&&sidebarOpen?'open':'closed'}
    role={full?'dialog':undefined} aria-modal={full||undefined} aria-label={desk?'GDB debugger':'Linux shell'} onKeyDown={shortcut} tabIndex={-1} ref={root}>
    <header className="gd-header" {...panelWindow.header}>
      {panelWindow.grip}
      <div className="gd-identity"><b>{desk?'Pwndbg':'Linux shell'}</b><span>zm.md{desk?.inferiorPid&&<> · PID {desk.inferiorPid}</>}</span></div>
      <span className="gd-status" role="status"><i aria-hidden="true"/>{text}</span>
      <div className="gd-controls">
        {shell?.status==='error'&&<button type="button" onClick={shell.restart}>Reopen shell</button>}
        {shell?.status==='busy'&&<button type="button" aria-label="Interrupt command" title="Interrupt command (Ctrl+C)" onClick={shell.interrupt}>Interrupt</button>}
        {running&&<button type="button" className="gd-pause" aria-label="Pause program" disabled={pausing} onClick={()=>void pause()}>{pausing?'Pausing…':'Ⅱ Pause'}</button>}
        {active&&desk&&actions.filter(a=>!running||a.key!=='continue').map(a=><button className={a.key==='continue'?'gd-continue':undefined} type="button" key={a.key} title={a.title} disabled={!stopped} onClick={()=>resume(a.key)}>
          {a.key==='continue'&&<span aria-hidden="true">▸ </span>}{a.name}</button>)}
      </div>
      <div className="gd-window-actions">
        {toolsAvailable&&<button ref={sideToggle} type="button" aria-label="Actions" title="Show or hide actions" aria-controls={sidebarId} aria-expanded={sidebarOpen} onClick={toggleSidebar}>Actions</button>}
        <button ref={fullToggle} type="button" aria-label={full?'Exit full screen':'Enter full screen'}
          aria-pressed={full} title={full?'Exit full screen (Esc)':'Enter full screen'} onClick={()=>setFull(!full)}>{full?'Exit full screen':'Enter full screen'}</button>
        {desk&&<button type="button" onClick={()=>{commandBox.current?.focusWhenReady();if(narrow)setSidebar(false);desk.close()}} aria-label={active?'Detach to shell':'Back to shell'} title="Return to the same Linux shell without closing the console">{active?'Detach to shell':'Back to shell'}</button>}
      </div>
    </header>
    {desk&&!active&&desk.startup&&<StartupPanel startup={desk.startup} loading={loading}/>}
    {error&&<p role="alert" className="gd-error">{error}</p>}
    {running&&pauseError&&<p role="alert" className="gd-error">{pauseError}</p>}
    <div className="gd-workspace" hidden={!!desk&&!active&&!desk.log.length}>
      <Console mode={mode} pid={desk?.inferiorPid} lines={desk?.log??shell?.log??[]} promptText={promptText} rawInput={shell?.status==='busy'}
        starting={shell?.status==='starting'?(props.pageLive?'shell':'linux'):undefined}
        enabled={desk?stopped:shell.status==='ready'||shell.status==='busy'} showPrompt={desk?active&&desk.status==='stopped':shell.status==='ready'||shell.status==='busy'}
        run={submit} complete={desk?desk.complete:shell.complete} box={commandBox} covered={toolsAvailable&&drawerOpen} suggest={suggest}/>
      {toolsAvailable&&drawerOpen&&<button type="button" tabIndex={-1} className="gd-drawer-shade" aria-label="Close actions drawer"
        onClick={()=>{setSidebar(false);sideToggle.current?.focus()}}/>}
      {toolsAvailable&&<aside id={sidebarId} className="gd-sidebar" aria-label={desk?'Debugger actions':'Shell actions'} hidden={!sidebarOpen}>
        <div className="gd-side-heading"><strong>{desk?'Debugger actions':'Shell actions'}</strong>
          <button ref={sideClose} type="button" aria-label="Hide actions" onClick={()=>{setSidebar(false);sideToggle.current?.focus()}}>Hide ×</button></div>
        {active&&desk&&<>
          <QuickCommands stopped={stopped} suggest={suggest}/>
          <LiveEdit desk={desk} stopped={stopped} suggest={suggest}/>
          <details className="gd-inspect-tools" onToggle={e=>{
            const tools=e.currentTarget
            if(!tools.open)return
            if(inspectorVisited)centerLine(tools.querySelector('.gd-list'),tools.querySelector('[data-current]'))
            else setInspectorVisited(true)
          }}>
            <summary><span className="gd-disclosure" aria-hidden="true">▸</span> Inspect
              <code>{desk.line?'zm.c:'+desk.line:''}</code>
              {desk.func&&<span className="gd-summary-func">{desk.func}</span>}
              {desk.address&&<code className="gd-summary-pc">{desk.address}</code>}
            </summary>
            {inspectorVisited&&<div className="gd-panels"><Source desk={desk} stopped={stopped}/><Inspector desk={desk} stopped={stopped}/></div>}
          </details>
        </>}
        <SessionActions shell={!!shell} enabled={desk?stopped:shell.status==='ready'} suggest={suggest}/>
        {active&&desk&&desk.startup?.lines.length>0&&<BootLog lines={desk.startup.lines} preview={false}/>}
      </aside>}
    </div>
    {panelWindow.handles}
  </section>
}
