import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFile} from 'node:fs/promises'
import {symbols} from './fixtures/home-elf.mjs'
import {prepareHomeDom} from './fixtures/home-dom.mjs'
import {SITE_FRAME_BYTES,decodeSiteFrame,readSiteSnapshot} from '../src/homeboot/siteFrame.ts'
import {emptyGdbState} from '../src/homeboot/gdbTypes.ts'

const require=createRequire(import.meta.url)
const elf=await readFile(new URL('../public/lab/zm.md',import.meta.url))
const initial=symbols(elf).get('page')
assert.equal(initial.size,SITE_FRAME_BYTES,'The shipped ELF and the site frame decoder must agree.')
function example(label='Live'){
  const data=Buffer.from(elf.subarray(initial.offset,initial.offset+initial.size))
  let offset=0
  const put=(v,n)=>{const bytes=Buffer.from(v);assert.ok(bytes.length<=n);data.fill(0,offset,offset+n);bytes.copy(data,offset);offset+=n}
  put(label,32);put([0,0,0,0],4);put('ELF subtitle',96);put('ELF tagline',192)
  put([1,2,3,4,5,6,7,8,9],9);put('Native CV',48);put('ANSI: <script>escaped</script>\nsecond line',4096);put('**Native Markdown**',3072)
  for(let i=0;i<12;i++){put('Project '+i,48);put('Description '+i,160);put(i===11?'javascript:bad()':'https://example.org/'+i,112);put('C',24);put('debug',48);put([i===11?255:i],1)}
  assert.equal(offset,12265,'Only the original header and projects were replaced; keep the real site records verbatim.')
  return data.toString('hex')
}
test('bounded packed site frame uses 12 real project entries and keeps the old experiment independent',()=>{
  const hex=example('星<test>'),p=decodeSiteFrame(hex)
  assert.equal(readSiteSnapshot(hex.slice(0,72)),null);assert.throws(()=>decodeSiteFrame(hex.slice(2)))
  assert.equal(p.title,'星<test>');assert.equal(p.tint,'#000000');assert.equal(p.dust,0)
  assert.equal(p.bg,'#010203');assert.equal(p.ink,'#040506');assert.equal(p.accent,'#070809')
  assert.equal(p.cvTitle,'Native CV');assert.ok(p.cvText.includes('second line'));assert.equal(p.cvMarkdown,'**Native Markdown**')
  assert.equal(p.projects.length,12);assert.equal(p.projects[11].name,'Project 11');assert.equal(p.projects[11].stars,undefined);assert.equal(p.projects[0].stars,0)
})

let JSDOM
try {({JSDOM}=require(process.env.ZM_JSDOM_PATH||'jsdom'))}
catch(e){if(e.code!=='MODULE_NOT_FOUND'||process.env.ZM_JSDOM_PATH)throw e}
test('the actual homepage renders stopped memory and committed frames across the hero, projects and CV; the dock survives browsing', {skip:!JSDOM},async()=>{
  const {w,d,q,until,shellStats,start,close}=await prepareHomeDom(JSDOM)
  const base={...emptyGdbState(),inferiorPid:'23',status:'stopped',pluginStatus:'ready',prompt:'pwndbg> ',busy:false,source:'int draw_page(void);',func:'draw_page',livePageHex:example('From GDB'),frameHex:null}
  const calls=[];let publish,sendFrame,daemonBoots=0,debuggerBoots=0,detached=0,released=0
  Object.assign(w,{
    async openFake(_signal,update,mode,_daemon,standby){
      debuggerBoots++
      async function restart(which){
        calls.push(which);publish=update;update({...base,startAt:which,inferiorPid:which==='entry'?'24':'23'})
      }
      if(!standby)await restart(mode)
      return {close(){},async detach(){detached++},restart,async command(text){calls.push(text)},pause(){return Promise.resolve()}}
    },
    async openDaemon(_signal,notify){daemonBoots++;sendFrame=notify;const frameHex=example('ELF published before GDB');notify(frameHex);return {pid:23,signal:_signal,frameHex,close(){released++}}}})
  try{
    start()
    await until(()=>q('[data-site-source="frame"]'))
    assert.equal(q('#sky h1').getAttribute('aria-label'),'ELF published before GDB');assert.equal(q('#site-debug-panel'),null);assert.equal(daemonBoots,1)
    assert.equal(calls.length,0);assert.ok(q('#cv'));assert.ok(q('#projects'))
    const launcher=()=>q('button[aria-label="Open Console · zm.md"]')
    assert.equal(d.querySelectorAll('button[aria-label="Open Console · zm.md"]').length,1)
    assert.equal(launcher().closest('[data-guest-site]'),null);assert.equal(q('#cv .elf-lab-link'),null)
    assert.equal(q('[data-start-at]'),null)
    const heading=q('#sky h1'),hero=heading.closest('.hero-copy')
    assert.ok(hero.classList.contains('justify-center'))
    // jsdom does not lay out the page. Supply a measured title and sky size.
    w.innerHeight=800
    const sky=q('#sky');let skyTop=0
    Object.defineProperty(sky,'clientHeight',{configurable:true,get:()=>w.innerHeight})
    sky.getBoundingClientRect=()=>({top:skyTop})
    Object.defineProperties(heading,{offsetTop:{configurable:true,value:310},offsetHeight:{configurable:true,value:86}})
    launcher().click()
    const shellWindow=()=>q('.site-debug-dock[data-console-mode="shell"]:not([hidden])')
    const suggestion=()=>q('.gd-sidebar [aria-label="debugger"]')
    await until(()=>shellWindow()&&suggestion()&&!suggestion().disabled)
    assert.equal(debuggerBoots,1);assert.equal(shellStats.opened,1)
    assert.equal(publish,undefined);assert.deepEqual(calls,[]);assert.ok(q('[data-site-source="frame"]'))
    assert.ok(q('#sky h1')===heading&&heading.closest('.hero-copy')===hero)
    assert.equal(q('#sky').hasAttribute('data-sky-paused'),false)
    assert.equal(shellWindow().style.getPropertyValue('--site-title-room'),'404px')
    // A low landscape viewport has less than the terminal's normal minimum.
    // Scrolling down frees the room again without moving the title or remounting the shell.
    w.innerHeight=448;w.dispatchEvent(new w.Event('resize'))
    assert.equal(shellWindow().style.getPropertyValue('--site-title-room'),'52px')
    assert.ok(shellWindow().hasAttribute('data-title-tight'))
    w.innerHeight=320;w.dispatchEvent(new w.Event('resize'))
    assert.equal(shellWindow().style.getPropertyValue('--site-title-room'),'0px')
    const fullShortcut=shellWindow().querySelector('[aria-label="Open console full screen"]')
    fullShortcut.click();await until(()=>q('.gdb-dock[data-fullscreen]'))
    assert.equal(d.activeElement,q('.gdb-dock'))
    q('.gdb-dock').dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}))
    await until(()=>!q('.gdb-dock[data-fullscreen]'));assert.equal(d.activeElement,fullShortcut)
    w.innerHeight=448
    skyTop=-260;w.dispatchEvent(new w.Event('scroll'))
    assert.equal(shellWindow().style.getPropertyValue('--site-title-room'),'312px')
    assert.equal(shellWindow().hasAttribute('data-title-tight'),false)
    skyTop=0;w.innerHeight=800;w.dispatchEvent(new w.Event('resize'))
    assert.equal(shellWindow().style.getPropertyValue('--site-title-room'),'404px')
    const shellPrompt=()=>q('[aria-label="Shell command"]')
    const submit=async(input,value)=>{
      Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value').set.call(input,value)
      input.dispatchEvent(new w.Event('input',{bubbles:true}))
      await until(()=>!input.form.querySelector('button[type="submit"]').disabled)
      input.form.requestSubmit()
    }
    await submit(shellPrompt(),'pwd')
    await until(()=>q('[aria-label="Shell output"]')?.textContent.includes('shell output: pwd'))
    assert.deepEqual(shellStats.commands,['pwd'])
    const beforeEdit=shellPrompt()
    Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value').set.call(beforeEdit,'echo my draft')
    beforeEdit.dispatchEvent(new w.Event('input',{bubbles:true}))
    const dock=q('.site-debug-dock'), originalPanel=q('#site-debug-panel')
    q('[aria-label="Close console"]').click();await until(()=>dock.hidden&&launcher())
    assert.equal(daemonBoots,1)
    launcher().click();await until(()=>shellWindow()&&!suggestion().disabled)
    assert.equal(q('#site-debug-panel'),originalPanel);assert.equal(shellStats.opened,1)
    assert.equal(shellPrompt(),beforeEdit);assert.equal(shellPrompt().value,'echo my draft')
    suggestion().click()
    await until(()=>shellPrompt().value==='debugger')
    assert.deepEqual(calls,[],'prefill does not attach the prewarmed debugger')
    shellPrompt().form.requestSubmit()
    await until(()=>q('[data-site-source="memory"]'))
    assert.deepEqual(calls,['attach']);assert.equal(q('#sky h1').getAttribute('aria-label'),'From GDB')
    assert.equal(q('#sky [data-remix-subtitle]').textContent,'ELF subtitle');assert.equal(q('#sky button[data-site-star],#sky [data-sky-dust]'),null)
    const home=q('[data-site-source]');assert.equal(home.querySelector('[data-guest-site]').style.getPropertyValue('--accent'),'#070809');assert.equal(q('.site-debug-dock').closest('[data-guest-site]'),null)
    assert.equal(d.querySelectorAll('#projects [data-project-index]').length,12)
    assert.equal(q('[data-project-index="0"] .doc-name').textContent,'Project 0')
    assert.equal(q('[data-project-index="11"] a').hasAttribute('href'),false)
    assert.ok(q('#cv-title').textContent.startsWith('Native CV'));assert.ok(q('#cv-panel pre').textContent.includes('<script>escaped</script>'));assert.equal(q('#cv-panel script'),null)
    const cv=q('#cv');q('#cv-tab-md').click();await until(()=>q('#cv-panel pre').textContent.includes('**Native Markdown**'))
    // Minimize leaves the input and transcript mounted; normal page keyboard
    // events do not become terminal actions while the dock is hidden.
    const prompt=q('[aria-label="GDB command"]'),panel=q('.gdb-dock')
    Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value').set.call(prompt,'print page.subtitle')
    prompt.dispatchEvent(new w.Event('input',{bubbles:true}))
    q('[aria-label="Minimize debugger"]').click();await until(()=>q('#site-debug-panel').hidden)
    assert.ok(q('#sky h1')===heading)
    assert.equal(dock.style.getPropertyValue('--site-title-room'),'')
    cv.dispatchEvent(new w.KeyboardEvent('keydown',{key:'1',code:'Digit1',bubbles:true}))
    q('[aria-label="Expand debugger"]').click();await until(()=>!q('#site-debug-panel').hidden)
    assert.ok(q('#sky h1')===heading)
    assert.equal(dock.style.getPropertyValue('--site-title-room'),'404px')
    assert.equal(q('[aria-label="GDB command"]'),prompt);assert.equal(prompt.value,'print page.subtitle')
    assert.equal(q('.gdb-dock'),panel);assert.equal(q('.site-debug-dock').dataset.inferiorPid,'23');assert.equal(calls.length,1)
    const guide=q('.gd-live-edit')
    if(!guide.open)guide.querySelector('summary').click()
    guide.querySelector('[aria-label="3 stars"]').click()
    await until(()=>q('[aria-label="GDB command"]')?.value==='set var page.stars = 3')
    assert.equal(calls.length,1)
    sendFrame(example('Published'));publish({...base,status:'running',livePageHex:null,frameHex:example('Published')})
    await until(()=>home.dataset.siteSource==='frame')
    assert.equal(q('#sky h1').getAttribute('aria-label'),'Published')
    assert.equal(q('#cv'),cv);assert.ok(q('#cv-panel pre').textContent.includes('Native Markdown'))
    publish({...base,status:'stopped',frameHex:example('Published'),livePageHex:example('Paused again')})
    await until(()=>q('#sky h1').getAttribute('aria-label')==='Paused again');assert.equal(home.dataset.siteSource,'memory')
    q('[aria-label="Detach to shell"]').click()
    await until(()=>shellWindow()&&suggestion()&&!suggestion().disabled)
    assert.equal(q('#site-debug-panel'),originalPanel);assert.equal(detached,1);assert.equal(shellStats.opened,1);assert.equal(shellPrompt().value,'');assert.equal(released,0);assert.equal(home.dataset.siteSource,'frame')
    suggestion().click()
    await until(()=>shellPrompt().value==='debugger')
    assert.deepEqual(calls,['attach'])
    shellPrompt().form.requestSubmit()
    await until(()=>q('.site-debug-dock[data-inferior-pid="23"]')&&calls.length===2)
    assert.equal(debuggerBoots,1);assert.equal(q('.site-debug-dock'),dock)
    q('[aria-label="Detach to shell"]').click();await until(()=>shellWindow()&&!suggestion().disabled)
    await submit(shellPrompt(),'debugger -S')
    await until(()=>q('.site-debug-dock[data-inferior-pid="24"]'))
    assert.deepEqual(calls,['attach','attach','entry']);assert.equal(daemonBoots,1);assert.equal(debuggerBoots,1);assert.equal(shellStats.opened,1)
  }finally{close()}
  assert.equal(released,1)
})

test('the console can reopen even when a guest stylesheet hides the entire editable website',{skip:!JSDOM},async()=>{
  const {siteFieldRange}=await import('../src/homeboot/siteLayout.ts')
  const {w,q,until,start,close,shellStats}=await prepareHomeDom(JSDOM)
  const data=Buffer.from(example('Recoverable'),'hex'),css=siteFieldRange('page.css')
  data.fill(0,css.offset,css.offset+css.size);data.write('body { display: none; }',css.offset)
  const frameHex=data.toString('hex')
  w.openDaemon=async(signal,frame)=>{frame(frameHex);return {pid:31,signal,frameHex,close(){}}}
  const preparations=[]
  w.openFake=async(_signal,_update,_mode,_daemon,standby)=>{
    preparations.push(standby)
    return {close(){},async restart(mode){preparations.push(mode)}}
  }
  try{
    start();await until(()=>q('[data-site-source="frame"]')&&q('style[data-site-styles]'))
    assert.equal(w.getComputedStyle(q('[data-guest-site]')).display,'none')
    const launcher=()=>q('[aria-label="Open Console · zm.md"]')
    for(let i=0;i<2;i++){
      assert.equal(launcher().closest('[data-guest-site]'),null)
      launcher().click()
      await until(()=>q('.site-debug-dock:not([hidden]) [aria-label="Shell command"]'))
      q('[aria-label="Close console"]').click();await until(()=>launcher()&&q('.site-debug-dock').hidden)
    }
    assert.equal(shellStats.opened,1)
    assert.deepEqual(preparations,[true],'the shell may prepare one debugger without attaching it')
  }finally{close()}
})

test('new entry clears a prior styled document, then paints only completed native fields and project rows',{skip:!JSDOM},async()=>{
  const {w,d,q,until,start,close}=await prepareHomeDom(JSDOM)
  const {siteFieldRange}=await import('../src/homeboot/siteLayout.ts')
  const {PAINT_STAGES}=await import('../src/homeboot/paintProtocol.ts')
  const data=Buffer.from(example('Drawn title'),'hex')
  data[35]=3
  const css=siteFieldRange('page.css')
  data.fill(0,css.offset,css.offset+css.size);data.write('#about { background: #024; }',css.offset)
  const next=data.toString('hex'),before=Buffer.from(data)
  before.fill(0,0,32);before.write('Previous title')
  let paint,commit,machine
  const model={...emptyGdbState(),startAt:'entry',status:'stopped',pluginStatus:'ready',prompt:'pwndbg> ',busy:false,func:'_start',livePageHex:next,inferiorPid:'38'}
  w.openDaemon=async(signal,frame)=>{
    commit=frame
    machine={signal,pid:37,frameHex:before.toString('hex'),subscribePaint(cb){paint=cb;return ()=>{}},close(){}}
    frame(machine.frameHex);return machine
  }
  w.openFake=async(_signal,update,mode,_daemon,standby)=>{
    async function restart(which){
      assert.equal(which,'entry');machine.pid=38;machine.frameHex=''
      paint({stages:[],hex:''});update(model)
    }
    if(!standby)await restart(mode)
    return {close(){},async detach(){},restart,async command(){}}
  }
  try{
    start();await until(()=>q('style[data-site-styles]')&&d.title==='Previous title · zm.md')
    q('[aria-label="Open Console · zm.md"]').click()
    const shell=()=>q('[aria-label="Shell command"]')
    const shortcut=()=>q('.gd-sidebar button[aria-label="debugger -S"]')
    await until(()=>shell()&&!shell().disabled&&shortcut())
    shortcut().click();await until(()=>shell().value==='debugger -S')
    assert.ok(q('#about'));shell().form.requestSubmit()
    const guest=()=>q('[data-guest-site]')
    await until(()=>q('[data-site-source="empty"]')&&q('.site-debug-dock[data-inferior-pid="38"]'))
    assert.equal(guest().childElementCount,0);assert.equal(guest().textContent,'')
    assert.equal(d.title,'zm.md');assert.equal(q('style[data-site-styles]'),null)
    assert.ok(q('.gdb-dock'));assert.equal(guest().style.getPropertyValue('--bg'),'')
    const stages=[]
    for (const stage of PAINT_STAGES) {
      stages.push(stage)
      // The mask is authoritative even if an unpainted field already has a value in &page.
      paint({stages:[...stages],hex:next});await until(()=>guest().dataset.paintStages===stages.join(' '))
      assert.equal(q('#sky h1')?.textContent.replace(/\s+/g,' ').trim(),'Drawn title');assert.equal(d.title,'Drawn title · zm.md')
      assert.equal(!!q('.remix-subtitle'),stages.includes('hero'))
      assert.equal(guest().style.getPropertyValue('--bg'),stages.includes('theme')?'#010203':'')
      assert.equal(!!q('#cv-title'),stages.includes('cv'))
      assert.equal(d.querySelectorAll('#projects [data-project-index]').length, stages.filter(x=>/^project\d+$/.test(x)).length)
      assert.equal(d.querySelectorAll('button[data-site-star]').length,stages.includes('sky')?3:0)
      assert.equal(d.querySelectorAll('[data-sky-dust]').length,stages.includes('stars')&&!stages.includes('sky')?3:0)
      for(const id of ['about','journey','skills','contact'])assert.equal(!!q('#'+id),stages.includes(id),id)
      for(const sel of ['nav','footer','#about-title','#projects-title'])assert.equal(!!guest().querySelector(sel),stages.includes('navigation'),sel)
      assert.equal(!!q('style[data-site-styles]'),stages.includes('css'))
    }
    commit(next);await until(()=>q('[data-site-source="memory"]'))
    assert.equal(guest().hasAttribute('data-paint-stages'),false)
    assert.equal(q('#about-title').textContent.trim(),'About.')
  }finally{close()}
})
