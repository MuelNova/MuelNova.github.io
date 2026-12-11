// Component wiring and ANSI handling only. The real guest test is home-gdb-live.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { terminalSpans } from '../src/homeboot/terminalColors.ts'

const require = createRequire(import.meta.url)
const esc = String.fromCharCode(27)
test('pwndbg console preserves SGR output and ignores terminal control and hyperlink actions', () => {
  const spans = terminalSpans('pc ' + esc+'[1;32m0x8' +esc+'[0m '+esc+'[38;5;196mred'+esc+'[39m '+esc+'[38;2;1;2;3mrgb'+esc+'[0m '+esc+']8;;https://example.invalid'+esc+'\\label'+esc+']8;;'+esc+'\\'+esc+'[2J\r\n')
  assert.equal(spans.map(s => s.text).join(''), 'pc 0x8 red rgb label\n')
  assert.equal(spans.find(s => s.text === '0x8').style.fontWeight, 700)
  assert.equal(spans.find(s => s.text === 'red').style.color, 'rgb(255,0,0)')
  assert.equal(spans.find(s => s.text === 'rgb').style.color, 'rgb(1,2,3)')
  assert.deepEqual(spans.find(s => s.text === 'label').style, {})
  const prompt = terminalSpans('\x01' + esc + '[33m\x02pwndbg>\x01' + esc + '[0m\x02 ')
  assert.equal(prompt.map(s => s.text).join(''), 'pwndbg> ')
})

let JSDOM
try { ({JSDOM} = require(process.env.ZM_JSDOM_PATH || 'jsdom')) }
catch(error) { if(error.code !== 'MODULE_NOT_FOUND' || process.env.ZM_JSDOM_PATH) throw error }
test('GDB panel sends actions and displays only state acknowledged by the debugger', {skip: !JSDOM}, async () => {
  const {build} = require('esbuild')
  const {outputFiles} = await build({
    stdin:{ resolveDir: process.cwd(),loader:'tsx',contents:`
      import {createRoot} from 'react-dom/client';
      import GdbPanel from './src/homeboot/GdbPanel';
      const root=createRoot(document.getElementById('root'));
      window.showDesk = desk => root.render(<GdbPanel desk={desk}/>)
    `}, bundle:true,write:false,platform:'browser',jsx:'automatic',format:'iife',target:'es2022',
    loader:{'.css':'empty'},define:{'process.env.NODE_ENV':'"production"'},
  })
  const dom=new JSDOM('<div id="root"></div>',{url:'https://example.invalid/',runScripts:'outside-only',pretendToBeVisual:true})
  const w=dom.window, d=w.document
  Object.assign(w,{TextEncoder,TextDecoder})
  const wait=ms => new Promise(resolve => setTimeout(resolve,ms))
  async function until(p) { for(let i=0; i<125; i++) {if(p())return; await wait(8)} throw Error('timeout: '+p) }
  const callLog=[]
  const fields = {
    status:'stopped', busy:false, log:['guest text <script>not markup</script>',esc+'[32mgreen'+esc+'[0m'],
    pluginStatus:'ready',prompt:'pwndbg> ', error:'', source:'void main(void) {\n  draw_title();\n}', line:2, func:'main',address:'0x200',
    breakpoints:[],registers:[{name:'pc',value:'0x200'}],memory:{expr:'&page',address:'0x12345678',hex:'4d75656c00'},
    close(){callLog.push(['close'])},restart(){callLog.push(['restart'])},
    ...Object.fromEntries(['resume','toggleBreak','inspect','command'].map(op=>[op,async arg=>{callLog.push([op,arg])}])),
  }
  try {
    w.eval(outputFiles[0].text)
    w.showDesk({...fields,status:'loading',pluginStatus:'loading',busy:true,log:[],prompt:undefined});await until(()=>d.querySelector('.gdb-dock'))
    assert.equal(d.querySelector('.gd-identity b').textContent,'Pwndbg');assert.equal(d.querySelector('.gd-command'),null)
    w.showDesk(fields);await until(()=>d.querySelector('.gd-command'))
    assert.ok(d.querySelector('.gd-command').textContent.includes('pwndbg>'))
    assert.equal(d.querySelector('.gd-inspect-tools').open,false)
    assert.equal(d.querySelector('.gd-code'),null)
    assert.equal(d.querySelector('.gd-tabs'),null)
    assert.equal(d.querySelector('.gd-transcript').textContent,'guest text <script>not markup</script>\ngreen')
    assert.equal(d.querySelector('.gd-transcript script'),null)
    d.querySelector('.gd-inspect-tools summary').click();assert.equal(d.querySelector('.gd-inspect-tools').open,true)
    await until(()=>d.querySelector('.gd-gutter'))
    d.querySelector('[aria-label="Set breakpoint on line 2"]').click()
    assert.deepEqual(callLog.pop(),['toggleBreak',2]);assert.equal(d.querySelector('.gd-gutter[aria-pressed=true]'),null)
    w.showDesk({...fields,breakpoints:[{id:'6',line:2,address:'0x200'}]});await until(()=>d.querySelector('[aria-label="Remove breakpoint on line 2"]'))
    assert.equal(d.querySelector('code[aria-current=step]').textContent,'  draw_title();')
    assert.ok(d.querySelector('.gd-dump').textContent.includes('0x12345678'));assert.ok(d.querySelector('.gd-dump samp').textContent.includes('Muel'))
    d.querySelector('.gd-watch button').click();assert.deepEqual(callLog.pop(),['inspect','&page'])
    d.querySelectorAll('.gd-tabs button')[1].click();await until(()=>d.querySelector('.gd-regs'))
    assert.ok(d.querySelector('.gd-regs').textContent.includes('pc0x200'))
    const summary=d.querySelector('.gd-inspect-tools summary')
    const selectedTab=d.querySelector('.gd-tabs [aria-selected="true"]')
    summary.focus();summary.click();await until(()=>!summary.parentElement.open)
    summary.click();await until(()=>summary.parentElement.open)
    assert.equal(d.querySelector('.gd-tabs [aria-selected="true"]'),selectedTab)
    assert.equal(d.activeElement,summary)
    d.querySelectorAll('.gd-tabs button')[2].click();await until(()=>d.querySelector('[aria-label="Delete breakpoint 6"]'))
    d.querySelector('[aria-label="Delete breakpoint 6"]').click();assert.deepEqual(callLog.pop(),['command','delete 6'])
    const cmd = d.querySelector('[aria-label="GDB command"]')
    Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value').set.call(cmd,'p page')
    cmd.dispatchEvent(new w.Event('input',{bubbles:true}));await until(()=>!d.querySelector('[aria-label="Run command"]').disabled)
    d.querySelector('[aria-label="Run command"]').click();assert.deepEqual(callLog.pop(),['command','p page'])
    cmd.dispatchEvent(new w.KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true}));await until(()=>cmd.value==='p page')
    d.querySelector('.gd-continue').click();assert.deepEqual(callLog.pop(),['resume','continue'])
    w.showDesk({...fields,status:'running',busy:true});await until(()=>!d.querySelector('.gd-command'))
    assert.equal(d.querySelector('.gd-continue'),null)
    assert.ok(d.querySelector('[aria-label="Pause program"]'))
  } finally {dom.window.close()}
})
