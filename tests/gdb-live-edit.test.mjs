import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { build } from 'esbuild'
import { textCommand,colorCommand,siteSections } from '../src/homeboot/liveEdits.ts'
import { isPageWrite } from '../src/homeboot/gdbRefresh.ts'
import {siteFieldSize,siteFieldRange} from '../src/homeboot/siteLayout.ts'
import { decodeSiteTitle,SITE_FRAME_BYTES } from '../src/homeboot/siteFrame.ts'
import { emptyGdbState } from '../src/homeboot/gdbTypes.ts'

const require = createRequire(import.meta.url)
const titleSize=siteFieldSize('page.title'),tintRange=siteFieldRange('page.tint')
let JSDOM
try {({JSDOM}=require(process.env.ZM_JSDOM_PATH || 'jsdom'))}
catch (e) {if (e.code !== 'MODULE_NOT_FOUND' || process.env.ZM_JSDOM_PATH) throw e}

test('quoted GDB assignments preserve UTF-8, escape quotes and controls, and honor each field capacity', () => {
  for(const [field,value] of [['title',''],['title','Muel Nova'],['title','星"\\🌙'],['title','x'.repeat(titleSize-1)],
    ['title','x"; shell echo'],['css','h1 {\n\tcontent: "🌙";\n}'],['cv_markdown','CV\r\nNotes'],['about[0]','星']]){
    const result=textCommand(field,value)
    assert.equal(result.error,'');assert.equal(result.size,Buffer.byteLength(value))
    assert.equal(result.command,'set var page.'+field+' = '+JSON.stringify(value))
    assert.ok(isPageWrite(result.command));assert.doesNotMatch(result.command,/[\r\n\x00]/)
  }
  for(const field of ['title','css','cv_text','cv_markdown','about[0]','projects[11].desc','projects[0].name','subtitle','tagline']){
    const limit=siteFieldSize('page.'+field)
    assert.equal(textCommand(field,'x'.repeat(limit)).limit,limit)
    const exact=textCommand(field,'x'.repeat(limit)).command
    assert.equal(exact,'set var page.'+field+' = {'+Array(limit).fill(120).join(',')+'}')
    assert.ok(exact.length<=49152)
    assert.ok(isPageWrite(exact))
    assert.equal(textCommand(field,'x'.repeat(limit+1)).command,null)
  }
  assert.equal(textCommand('css','星'.repeat(2730)+'x').size,8191)
  assert.equal(textCommand('css','星'.repeat(2731)).command,null)
  assert.equal(textCommand('css','"'.repeat(8191)).command.length,'set var page.css = '.length+2+2*8191)
  assert.equal(textCommand('css','a\u2028b').command,'set var page.css = "a\\342\\200\\250b"')
  for(const group of siteSections)for(const item of group.items){
    const r=textCommand(item.field,item.example)
    assert.equal(r.command,'set var page.'+item.field+' = '+JSON.stringify(item.example),group.name+' '+item.field)
    assert.ok(isPageWrite(r.command))
  }
  for(const invalid of ['projects[12].name','bad','__proto__','cv_title[200]','projects[-1].desc','skills[99].items[0]','sky[0].invented','links[0].handle[100]']) assert.equal(textCommand(invalid,'x').command,null)
  for(const text of ['🌙'.repeat(Math.ceil(titleSize/4))+'a','x'.repeat(titleSize+1),'x\nquit','embedded\0NUL','\x1b[40m','\ud800']) assert.equal(textCommand('title',text).command,null)
  assert.equal(textCommand('css','a\0b').command,null)
  for(const key of ['bg','ink','accent','tint'])assert.ok(isPageWrite(colorCommand(key,'ff0810')))
  assert.throws(()=>colorCommand('bg','fff; echo hi'))
})

async function panelBundle(){
  const {outputFiles}=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
    import { createRoot } from 'react-dom/client'
    import Panel from './src/homeboot/GdbPanel'
    const root=createRoot(document.getElementById('app'))
    window.desk=desk=>root.render(<Panel desk={desk}/>)
    window.shell=shell=>root.render(<Panel shell={shell}/>)
  `},bundle:true,format:'iife',target:'es2022',jsx:'automatic',write:false,loader:{'.css':'empty'},define:{'process.env.NODE_ENV':'"production"'}})
  return outputFiles
}

test('command guide inserts into one editable prompt, runs only on submit, reflects actual memory, and accepts chart suggestions', {skip:!JSDOM}, async () => {
  const outputFiles=await panelBundle()
  const dom=new JSDOM('<main id="app"></main>',{runScripts:'outside-only',pretendToBeVisual:true})
  const w=dom.window,d=w.document, calls=[]
  Object.assign(w,{TextEncoder,TextDecoder})
  const until=async fn=>{for(let i=0;i<120;i++){if(fn())return;await new Promise(r=>setTimeout(r,5))}throw Error('UI timeout: '+fn)}
  const original=(Buffer.from('Muel Nova').toString('hex').padEnd(titleSize*2,'0')+'ffe06678').padEnd(SITE_FRAME_BYTES*2,'0')
  const base={...emptyGdbState(),status:'stopped',pluginStatus:'ready',prompt:'pwndbg> ',busy:false,livePageHex:original,func:'draw_page',command:async(cmd)=>{calls.push(cmd)},
    restart:mode=>calls.push('restart '+mode),close:()=>calls.push('detach')}
  const el=name=>d.querySelector('[aria-label="'+name+'"]'), tint=name=>Array.from(d.querySelectorAll('[aria-label="Sky tint"] button')).find(b=>b.textContent===name)
  try {
    const filled=Buffer.from(original,'hex')
    const rawTitle='A'.repeat(titleSize)
    filled.write(rawTitle)
    filled.write('sky\0',tintRange.offset,'ascii')
    const filledHex=filled.toString('hex')
    assert.equal(decodeSiteTitle(filledHex),rawTitle+'sky')
    w.eval(outputFiles[0].text);w.desk({...base,livePageHex:filledHex})
    await until(()=>d.querySelector('.gd-live-edit summary'))
    assert.equal(el('Instructions'),null)
    await until(()=>d.querySelector('.gd-byte-result')?.textContent==='No NUL in this field.')
    assert.equal(el('Page title').value,rawTitle,'the draft edits only the declared title array')
    assert.equal(el('Insert title command').disabled,false)
    assert.equal(d.querySelectorAll('.gd-byte-grid code').length,titleSize)
    assert.ok(Array.from(d.querySelectorAll('.gd-byte-grid code'),el=>el.textContent).every(b=>b==='41'))
    w.desk(base);await until(()=>d.querySelector('.gd-byte-result').textContent.includes('First NUL'))
    d.querySelector('.gd-live-edit summary').click()
    assert.ok(d.querySelector('.gd-live-edit').open)
    const input=el('GDB command'), run=el('Run command')
    const set=(field,v)=>{Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value').set.call(field,v);field.dispatchEvent(new w.Event('input',{bubbles:true}))}
    for(const fn of ['draw_title','paint_sky','draw_theme','draw_cv','draw_project','draw_hero','draw_about','draw_sky','draw_skills','draw_contact','draw_css']){
      const select=el('Draw function'); select.value=fn;select.dispatchEvent(new w.Event('change',{bubbles:true}))
      const action=()=>d.querySelector('[aria-label="Drawing breakpoints"] button[title="break '+fn+'"]')
      await until(action);action().click();await until(()=>input.value==='break '+fn)
    }
    assert.deepEqual(calls,[])
    tint('Ice').click()
    await until(()=>input.value===colorCommand('tint','94dfff'))
    assert.ok(d.activeElement===input,'Focus was '+d.activeElement?.tagName+': '+d.activeElement?.className);assert.deepEqual(calls,[])
    set(input,'p page.tint');await until(()=>input.value==='p page.tint')
    run.click();assert.deepEqual(calls,['p page.tint'])
    assert.equal(tint('Gold').getAttribute('aria-pressed'),'true')
    assert.equal(tint('Ice').getAttribute('aria-pressed'),'false')
    w.desk({...base,livePageHex:original.slice(0,tintRange.offset*2)+'94dfff'+original.slice(2*(tintRange.offset+tintRange.size))})
    await until(()=>tint('Ice').getAttribute('aria-pressed')==='true')
    el('7 stars').click();await until(()=>input.value==='set var page.stars = 7');assert.equal(calls.length,1)
    const title=el('Page title'),submit=el('Insert title command')
    const moons='🌙'.repeat(titleSize/4)
    set(title,moons+'x');await until(()=>title.getAttribute('aria-invalid')==='true');assert.equal(submit.disabled,true)
    set(title,moons);await until(()=>!submit.disabled);submit.click()
    await until(()=>input.value==='set var page.title = {'+new TextEncoder().encode(moons).join(',')+'}')
    assert.deepEqual(calls,['p page.tint'],'inserting an exactly full title must wait for explicit submission')
    set(title,'星 "🌙"');await until(()=>!submit.disabled);submit.click()
    await until(()=>input.value===textCommand('title','星 "🌙"').command)
    el('Insert cv heading command').click();await until(()=>input.value==='set var page.cv_title = "Field notes"')
    el('Insert project name command').click();await until(()=>input.value==='set var page.projects[0].name = "Night sky"')
    el('Insert theme color command').click();await until(()=>input.value==='set var page.accent = {148, 223, 255}')
    const changeSection=name=>{
      const selector=el('Site section');selector.value=name;selector.dispatchEvent(new w.Event('change',{bubbles:true}))
    }
    for(const [name,field] of [['Languages','skills[0].items[0]'],['Contact','links[0].label'],['GitHub','github'],['About','about[0]'],['CSS','css']]){
      changeSection(name);await until(()=>name==='CSS'?!el('Section field'):el('Section field')?.value===field)
      el('Insert section text command').click()
      await until(()=>input.value.startsWith('set var page.'+field+' = "'))
    }
    const css=el('Section text'), cssValue='/* new */\n'+'h1 {\n  color: #94dfff;\n}\n'.repeat(80)
    assert.equal(css.tagName,'TEXTAREA')
    Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype,'value').set.call(css,cssValue);css.dispatchEvent(new w.Event('input',{bubbles:true}))
    await until(()=>d.querySelector('.gd-site-fields .gd-live-title small').textContent.includes(String(Buffer.byteLength(cssValue))))
    el('Insert section text command').click();await until(()=>input.value===textCommand('css',cssValue).command)
    assert.equal(calls.length,1);assert.ok(d.activeElement===input)
    assert.deepEqual(Array.from(d.querySelectorAll('.gd-live-edit button[aria-label$=" stars"]'),b=>b.getAttribute('aria-label')),['3 stars','5 stars','7 stars','120 stars'])
    changeSection('Sky');await until(()=>el('Insert sky byte command'))
    el('Insert sky byte command').click();await until(()=>input.value==='set var page.sky_seed = 42')
    assert.equal(calls.length,1)
    const external={id:1,text:'set var page.stars = 3'}
    w.desk({...base,suggestedCommand:external})
    await until(()=>input.value===external.text)
    assert.ok(d.activeElement===input,'Focus was '+d.activeElement?.tagName+': '+d.activeElement?.className);set(input,'p page.stars')
    w.desk({...base,suggestedCommand:{...external},log:['new output']});await until(()=>d.querySelector('.gd-transcript').textContent==='new output')
    assert.equal(input.value,'p page.stars')
    w.desk({...base,status:'running',func:'',livePageHex:null,frameHex:original,pause:async()=>calls.push('pause')})
    await until(()=>el('Pause program'))
    assert.equal(tint('Ice').disabled,true);assert.equal(el('GDB command'),null)
    assert.equal(d.querySelector('.gd-live-edit summary small').textContent,'Program output')
    el('Pause program').click();assert.deepEqual(calls,['p page.tint','pause'])
    w.desk({...base,startAt:'entry',func:'_start'})
    await until(()=>d.querySelector('.gd-summary-func')?.textContent==='_start')
    el('debugger -S').click();await until(()=>el('GDB command')?.value==='debugger -S')
    assert.deepEqual(calls,['p page.tint','pause']);assert.ok(d.activeElement===el('GDB command'))
    el('GDB command').form.requestSubmit();el('Detach to shell').click()

    assert.deepEqual(calls.slice(-2),['restart entry','detach'])
  } finally {dom.window.close()}
})

test('1440px columns and 390px drawer share one terminal, preserve drafts and scope number shortcuts to non-editable targets', {skip:!JSDOM}, async()=>{
  const compiled=await panelBundle(), keyCmds=['ptype page','break draw_title','break draw_cv','break draw_project','break draw_theme','break paint_sky','set var page.title = "Nova"','context regs','info breakpoints']
  for(const width of [1440,390]){
    const dom=new JSDOM('<main id="app"></main>',{runScripts:'outside-only',pretendToBeVisual:true})
    const w=dom.window,d=w.document,sent=[]
    Object.assign(w,{TextEncoder,TextDecoder,innerWidth:width})
    const until=async fn=>{for(let i=0;i<120;i++){if(fn())return;await new Promise(r=>setTimeout(r,5))}throw Error('UI timeout: '+fn)}
    const el=(label)=>d.querySelector('[aria-label="'+label+'"]')
    const key=(target,key,opts={})=>{
      const event=new w.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...opts})
      target.dispatchEvent(event);return event
    }
    try{
      w.eval(compiled[0].text)
      w.desk({...emptyGdbState(),status:'stopped',pluginStatus:'ready',prompt:'pwndbg> ',busy:false,livePageHex:'00'.repeat(SITE_FRAME_BYTES),command:async c=>sent.push(c)})
      await until(()=>el('Actions'))
      const dock=el('GDB debugger'),term=el('GDB console'),input=el('GDB command'),side=el('Debugger actions'),toggle=el('Actions')
      assert.equal(dock.dataset.layout,width===390?'drawer':'columns');assert.equal(side.hidden,width===390)
      assert.equal(d.getElementById(toggle.getAttribute('aria-controls')),side)
      assert.ok(!term.contains(side)&&!side.contains(term)&&side.contains(el('Number shortcuts')))
      assert.ok(!term.contains(el('Number shortcuts')))
      if(side.hidden){toggle.click();await until(()=>!side.hidden);assert.ok(el('Close actions drawer'))}
      assert.equal(side.querySelectorAll('button[aria-keyshortcuts]').length,9)
      for(const [i,cmd] of keyCmds.entries()){
        dock.focus()
        assert.ok(key(dock,String(i+1)).defaultPrevented)
        await until(()=>input.value===cmd)
        assert.ok(d.activeElement===input)
      }
      assert.deepEqual(sent,[])
      assert.equal(key(input,'2').defaultPrevented,false);assert.equal(input.value,keyCmds.at(-1))
      if(side.hidden){toggle.click();await until(()=>!side.hidden)}
      const title=el('Page title'),select=el('Hero text field')
      assert.equal(key(title,'2').defaultPrevented,false)
      assert.equal(key(select,'7').defaultPrevented,false)
      const editable=d.createElement('div');editable.setAttribute('contenteditable','true');side.append(editable)
      assert.equal(key(editable,'9').defaultPrevented,false)
      assert.equal(key(dock,'1',{ctrlKey:true}).defaultPrevented,false)
      assert.equal(key(dock,'3',{repeat:true}).defaultPrevented,false)
      if(width===390){
        key(side,'Escape');await until(()=>side.hidden)
        assert.ok(d.activeElement===toggle)
      }
      el('Enter full screen').click();await until(()=>dock.hasAttribute('data-fullscreen'))
      assert.equal(dock.getAttribute('role'),'dialog')
      input.focus();key(input,'Escape');await until(()=>!dock.hasAttribute('data-fullscreen'))
      assert.equal(input.value,keyCmds.at(-1))
      assert.equal(d.querySelectorAll('.gd-terminal').length,1);assert.ok(el('GDB command')===input)
      el('Run command').click();assert.deepEqual(sent,[keyCmds.at(-1)])
      await until(()=>input.value==='')
      const manual='set var page.stars = 42'
      Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value').set.call(input,manual)
      input.dispatchEvent(new w.Event('input',{bubbles:true}));await until(()=>!el('Run command').disabled)
      input.form.requestSubmit();assert.equal(sent.at(-1),manual)
    }finally{dom.window.close()}
  }
})

test('shell and debugger use one transcript and prompt, keep separate command histories and return to the same full-screen window', {skip:!JSDOM}, async()=>{
  const compiled=await panelBundle(),dom=new JSDOM('<main id="app"></main>',{runScripts:'outside-only',pretendToBeVisual:true})
  const w=dom.window,d=w.document,sh=[],gdb=[],restarts=[]
  Object.assign(w,{TextEncoder,TextDecoder})
  const until=async fn=>{for(let i=0;i<120;i++){if(fn())return;await new Promise(r=>setTimeout(r,5))}throw Error('UI timeout: '+fn)}
  const el=label=>d.querySelector('[aria-label="'+label+'"]')
  const set=(field,v)=>{Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value').set.call(field,v);field.dispatchEvent(new w.Event('input',{bubbles:true}))}
  const key=(field,k,extra={})=>{const ev=new w.KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true,...extra});field.dispatchEvent(ev);return ev}
  const shell={status:'ready',log:['/site','hello'],error:'',run:async cmd=>{sh.push(cmd)},interrupt:()=>sh.push('interrupt')}
  const desk={...emptyGdbState(),status:'stopped',pluginStatus:'ready',busy:false,func:'_start',prompt:'pwndbg>',log:['entry'],command:async cmd=>{gdb.push(cmd)},close:()=>w.shell(shell),restart:mode=>restarts.push(mode)}
  try{
    w.eval(compiled[0].text);w.shell({...shell,status:'starting'})
    await until(()=>el('Shell output'));assert.equal(el('Shell command'),null);assert.equal(el('Attach debugger'),null);assert.ok(el('debugger').disabled)
    w.shell(shell);await until(()=>el('Shell command'))
    const transcript=el('Shell output'),input=el('Shell command'),dock=el('Linux shell')
    assert.deepEqual([...d.querySelectorAll('[role=log]')].map(e=>e.textContent),['/site\nhello'])
    assert.equal(el('Instructions'),null);assert.equal(d.querySelectorAll('[aria-label="Attach debugger"]').length,0)
    set(input,'pwd');await until(()=>!el('Run command').disabled);el('Run command').click();await until(()=>input.value==='')
    set(input,'printf draft');await until(()=>input.value==='printf draft')
    el('Enter full screen').click();await until(()=>dock.hasAttribute('data-fullscreen'))
    assert.equal(el('Shell actions').hidden,false)
    assert.equal(el('Actions').getAttribute('aria-expanded'),'true')
    el('Actions').click();await until(()=>el('Shell actions').hidden)
    el('Actions').click();await until(()=>!el('Shell actions').hidden)
    const rows=el('Shell actions').querySelectorAll('.gd-action-list > button')
    assert.deepEqual([...rows].map(row=>row.querySelector('code').textContent),['debugger','debugger -S'])
    assert.deepEqual([...rows].map(row=>d.getElementById(row.getAttribute('aria-describedby')).textContent),[
      'Attach to the running page.','Restart the page and stop at the first instruction.'
    ])
    assert.equal(el('Shell actions').querySelectorAll('[aria-label="debugger -S"]').length,1)
    el('debugger -S').click();await until(()=>input.value==='debugger -S');assert.deepEqual(sh,['pwd'])
    el('debugger').click();await until(()=>input.value==='debugger');assert.ok(d.activeElement===input)
    assert.equal(dock.dataset.mode,'shell');assert.deepEqual(sh,['pwd'])
    input.form.requestSubmit();await until(()=>input.value==='');assert.deepEqual(sh,['pwd','debugger'])

    w.desk(desk);await until(()=>el('GDB command'))
    assert.ok(el('GDB output')===transcript);assert.ok(el('GDB command')===input)
    assert.equal(d.querySelectorAll('.gd-terminal').length,1);assert.equal(d.querySelectorAll('[role=log]').length,1)
    assert.equal(transcript.textContent,'entry');assert.equal(input.value,'')
    assert.equal(el('Attach debugger'),null);assert.ok(el('Session').contains(el('debugger -S')));assert.equal(el('Session').querySelector('h3').textContent,'Session');assert.equal(d.getElementById(el('debugger -S').getAttribute('aria-describedby')).textContent,'Restart at entry')
    assert.ok(el('Exit full screen'));key(input,'ArrowUp');assert.equal(input.value,'')
    set(input,'context regs');await until(()=>!el('Run command').disabled);el('Run command').click();assert.deepEqual(gdb,['context regs'])
    set(input,'debugger -S');await until(()=>input.value==='debugger -S')
    input.form.requestSubmit();assert.deepEqual(restarts,['entry']);assert.deepEqual(gdb,['context regs'])
    el('Detach to shell').click();await until(()=>el('Shell command'))
    assert.ok(el('Shell output')===transcript&&el('Shell command')===input&&el('Linux shell')===dock)
    assert.equal(transcript.textContent,'/site\nhello');assert.equal(input.value,'');assert.ok(el('Exit full screen'))
    key(input,'ArrowUp');await until(()=>input.value==='debugger');key(input,'ArrowUp');await until(()=>input.value==='pwd');key(input,'ArrowDown');await until(()=>input.value==='debugger')
    set(input,'debugger -S');await until(()=>input.value==='debugger -S');el('Run command').click()
    assert.deepEqual(sh,['pwd','debugger','debugger -S'])
    w.shell({...shell,status:'busy'});await until(()=>el('Interrupt command'))
    assert.ok(el('debugger').disabled&&el('debugger -S').disabled)
    assert.ok(!input.readOnly&&!el('Run command').disabled)
    el('Run command').click();assert.equal(sh.at(-1),'')
    set(input,'input for read');await until(()=>input.value==='input for read');el('Run command').click();assert.equal(sh.at(-1),'input for read')

    assert.ok(key(input,'c',{ctrlKey:true}).defaultPrevented);assert.equal(sh.at(-1),'interrupt')
    w.shell({...shell,status:'error',error:'Shell terminated'});await until(()=>d.querySelector('[role=alert]')?.textContent==='Shell terminated')
    assert.equal(el('Shell command'),null);assert.equal(d.querySelectorAll('[role=log]').length,1)
  }finally{dom.window.close()}
})

test('no interactive debugger before the plugin has loaded and the guest has returned its own Pwndbg prompt', {skip:!JSDOM}, async()=>{
  const compiled=await panelBundle(),dom=new JSDOM('<main id="app"></main>',{runScripts:'outside-only',pretendToBeVisual:true})
  const w=dom.window,d=w.document
  Object.assign(w,{TextEncoder,TextDecoder})
  const wait=async fn=>{for(let i=0;i<120;i++){if(fn())return;await new Promise(r=>setTimeout(r,5))}throw Error('UI timeout: '+fn)}
  const q=s=>d.querySelector(s),initial=emptyGdbState()
  const base={...initial,startup:{...initial.startup,stage:'pwndbg',detail:'Loading the extension',loadedBytes:3145728,lines:['[guest] started']}}
  try{
    w.eval(compiled[0].text);w.desk(base)
    await wait(()=>q('.gd-startup'))
    assert.equal(q('.gd-identity b').textContent,'Pwndbg');assert.equal(q('.gdb-dock').dataset.pluginStatus,'loading')
    assert.match(q('.gd-startup').textContent,/Loading Pwndbg/);assert.match(q('.gd-startup').textContent,/3.0 MiB/)
    assert.match(q('.gd-boot-tail').textContent,/started/)
    assert.equal(q('.gd-command'),null)
    const stop={...base,status:'stopped',busy:false,prompt:'(gdb)'}
    w.desk(stop);await wait(()=>q('.gdb-dock').dataset.status==='stopped')
    assert.equal(q('.gd-command'),null);assert.equal(q('.gd-continue'),null)
    w.desk({...stop,pluginStatus:'failed',error:'Could not import Pwndbg'})
    await wait(()=>q('.gdb-dock').dataset.pluginStatus==='failed')
    assert.equal(q('.gd-command'),null);assert.equal(q('.gd-continue'),null)
    assert.equal(q('[role=alert]').textContent,'Could not import Pwndbg');assert.ok(q('details.gd-boot-log').open)
    w.desk({...stop,pluginStatus:'ready'})
    await wait(()=>q('.gdb-dock').dataset.pluginStatus==='ready')
    assert.equal(q('.gd-command'),null)
    w.desk({...stop,pluginStatus:'ready',prompt:undefined,log:['waiting for prompt']})
    await wait(()=>q('.gd-transcript')?.textContent==='waiting for prompt');assert.equal(q('.gd-command'),null)
    const prompt='\x1b[32mpwn\x1b[0mdbg:zm> '
    w.desk({...stop,pluginStatus:'ready',prompt})
    await wait(()=>q('.gd-command input'))
    assert.equal(q('.gd-command > span').textContent,'pwndbg:zm> ')
    assert.equal(q('.gd-identity b').textContent,'Pwndbg');assert.equal(q('[role=alert]'),null)
    assert.equal(d.querySelectorAll('.gd-command').length,1)
    assert.equal(q('button[title="pwndbg"]'),null);assert.doesNotMatch(d.body.textContent,/Load Pwndbg|\(gdb\)/)
  }finally{dom.window.close()}
})
