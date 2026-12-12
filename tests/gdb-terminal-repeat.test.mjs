import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {emptyGdbState} from '../src/homeboot/gdbTypes.ts'
import {nextGdbCommand} from '../src/homeboot/gdbRepeat.ts'
const require=createRequire(import.meta.url)
let JSDOM
try{({JSDOM}=require(process.env.ZM_JSDOM_PATH||'jsdom'))}catch(e){if(process.env.ZM_JSDOM_PATH||e.code!=='MODULE_NOT_FOUND')throw e}

test('empty Enter repeats execution and inspection, not writes or breakpoint changes',()=>{
  for(const s of ['si','s','ni','n','step','nexti','info registers pc','context regs','p/x $pc','p page.projects[0].name',
    'si 3','c','continue','finish','list','i r','telescope &page 2','ptype page','p/d page.stars'])
    assert.equal(nextGdbCommand(s),s)
  for(const s of ['','set var page.stars = 7','break draw_title','p draw_title()','p (page.stars = 3)','delete 1','! touch foo','pwndbg','x\nsi'])
    assert.equal(nextGdbCommand(s),'',s)
  for(const s of ['x','x/4i $pc','x /3bx &page','x/s page.title'])assert.equal(nextGdbCommand(s),'x')
  for(const s of ['l','list draw_title','list zm.c:18,19','l +'])assert.equal(nextGdbCommand(s),'list')
  assert.equal(nextGdbCommand('l -'),'list -')
})

test('terminal click, temporary disabled/unmounted prompt and explicit empty Enter preserve GDB stepping', {skip:!JSDOM},async()=>{
  const {build}=require('esbuild'),built=await build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
    import {createRoot} from 'react-dom/client';import GdbPanel from './src/homeboot/GdbPanel';
    const root=createRoot(document.getElementById('root'));
    window.show=props=>root.render(<GdbPanel {...props}/>);`},platform:'browser',format:'iife',write:false,
    bundle:true,jsx:'automatic',loader:{'.css':'empty'},define:{'process.env.NODE_ENV':'"production"'}})
  const dom=new JSDOM('<button id="outside">Page</button><div id="root"></div>',{runScripts:'outside-only',pretendToBeVisual:true,url:'https://example.invalid'})
  const w=dom.window,d=w.document
  Object.assign(w,{TextEncoder,TextDecoder});w.eval(built.outputFiles[0].text)
  const until=async f=>{for(let i=0;i<150;i++){if(f())return;await new Promise(r=>setTimeout(r,3))}assert.fail('DOM did not reach requested state: '+f)}
  const q=s=>d.querySelector(s),field=()=>q('.gd-command input'),button=()=>q('.gd-command button')
  const type=async(s)=>{const el=field();Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value').set.call(el,s);el.dispatchEvent(new w.Event('input',{bubbles:true}));await until(()=>el.value===s&&!button().disabled)}
  // JSDOM does not implement native keydown->implicit submission. Emulate only
  // that browser default, after the genuine React keyboard handler has run.
  const enter=(repeat=false)=>{const el=field(),key=new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,repeat})
    if(el.dispatchEvent(key)&&!el.disabled&&!button().disabled)el.form.requestSubmit()}
  const sent=[],sh=[],outside=q('#outside'),gate=()=>{let done;const promise=new Promise(r=>{done=r});return {done,promise}}
  let action
  const base={...emptyGdbState(),status:'stopped',inferiorPid:'17',busy:false,log:['source line'],pluginStatus:'ready',prompt:'pwndbg> ',command:async line=>{sent.push(line);if(action)await action.promise},
    complete:async prefix=>prefix==='p page.st'?['p page.stars']:[],
    pause:async()=>{},resume:async()=>{},restart:async()=>{},close(){w.show({shell})},inspect:async()=>{},toggleBreak:async()=>{},writePage:async()=>{}}
  const shell={status:'ready',log:['shell'],error:'',run:async s=>{sh.push(s)},interrupt(){},restart(){},
    complete:async()=>['cat zm.c','cat zm.md']}
  const tab=(shiftKey=false)=>field().dispatchEvent(new w.KeyboardEvent('keydown',{key:'Tab',shiftKey,bubbles:true,cancelable:true}))
  const desk=(extra={})=>w.show({desk:{...base,...extra}}),tick=()=>new Promise(r=>setTimeout(r,10))
  try{
    desk();await until(()=>field());outside.focus()
    q('.gd-transcript').click();assert.ok(d.activeElement===field(),'terminal input owns focus')
    await type('si');action=gate();enter();field().form.requestSubmit()
    assert.deepEqual(sent,['si'],'double submit cannot start a second action')
    desk({busy:true});await until(()=>field()?.disabled)
    field().form.requestSubmit();assert.deepEqual(sent,['si'])
    desk({status:'running',busy:true});await until(()=>!field())
    action.done();action=null;desk({address:'0x4004',repeatCommand:'si'});await until(()=>d.activeElement===field())
    assert.equal(field().value,'');assert.equal(button().title,'Repeat si (Enter)')
    assert.equal(field().placeholder,'↵ si')
    enter(true);assert.deepEqual(sent,['si'],'holding the Enter key cannot advance a second time')
    enter();await tick();enter();await tick()
    assert.deepEqual(sent,['si','',''],'the session receives one blank submission per deliberate Enter')
    field().dispatchEvent(new w.KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true,cancelable:true}))
    await until(()=>field().value==='si')
    field().dispatchEvent(new w.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}))
    await until(()=>field().value==='')
    desk({status:'running'});await until(()=>!field());outside.focus();desk({address:'0x400c'})
    await until(()=>field());assert.ok(d.activeElement===outside,'deliberate page focus is retained')
    const pre=q('.gd-transcript'),selection=w.getSelection(),range=d.createRange()
    selection.removeAllRanges();range.selectNodeContents(pre);selection.addRange(range);assert.equal(selection.toString(),'source line');pre.click();assert.ok(d.activeElement!==field(),'selecting output must not refocus the command')
    selection.removeAllRanges();pre.click();assert.ok(d.activeElement===field(),'terminal input owns focus')
    desk({status:'running'});await until(()=>!field());q('#root').hidden=true;desk();await until(()=>field())
    assert.ok(d.activeElement!==field(),'a stop in a minimized console cannot steal focus')
    q('#root').hidden=false
    desk({inferiorPid:'18'});await until(()=>button().disabled);field().form.requestSubmit()
    assert.equal(sent.length,3,'a fresh inferior cannot inherit empty Enter')
    desk();await tick();await type('continue');enter();await tick()
    assert.ok(button().disabled,'the prompt cannot guess the next action from the submitted text')
    desk({repeatCommand:'continue'});await until(()=>!button().disabled);field().form.requestSubmit()
    assert.deepEqual(sent.slice(3),['continue',''])
    await tick();field().focus();await type('p page.st + 1')
    field().setSelectionRange(9,9)
    assert.equal(tab(),false)
    await until(()=>field().value==='p page.stars + 1')
    assert.equal(field().selectionStart,12)
    assert.equal(sent.length,5,'completing a field must not execute it')
    await type('set var page.stars = 3');enter();desk();await until(()=>button().disabled)
    assert.ok(button().disabled,'writes clear the repeat command')
    w.show({shell});await until(()=>field()?.getAttribute('aria-label')==='Shell command')
    field().focus();await type('cat z');assert.equal(tab(true),true);assert.equal(tab(),false)
    await until(()=>field().value==='cat zm.')
    tab();await until(()=>field().value==='cat zm.c')
    tab();await until(()=>field().value==='cat zm.md')
    await type('pwd');enter();await tick();field().form.requestSubmit()
    assert.deepEqual(sh,['pwd'],'idle shell never replays a previous line')
    w.show({shell:{...shell,status:'busy'}});await until(()=>field()?.placeholder.startsWith('Send input'))
    enter();await tick();assert.deepEqual(sh,['pwd',''],'a foreground process still receives a genuine blank input')
    w.show({shell});await until(()=>field()&&!field().readOnly);await type('debugger');enter()
    desk({status:'loading',busy:true,log:[]});await until(()=>q('.gd-workspace').hidden&&!field())
    desk();await until(()=>d.activeElement===field())
    const detach=q('[aria-label="Detach to shell"]');detach.focus();detach.click()
    await until(()=>field()?.getAttribute('aria-label')==='Shell command'&&d.activeElement===field())
    desk();await until(()=>field()?.getAttribute('aria-label')==='GDB command')
    assert.ok(button().disabled,'restoring the debugger does not inherit a shell or old GDB command')
  }finally{w.close()}
})
