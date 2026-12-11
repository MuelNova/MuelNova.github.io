// Integration test for the local HTML export: Node's real WebAssembly and Web
// Streams, jsdom for user input, and the shipped unkernel *browser* SDK.
// Run with ZM_TEST_MODULES=/path/to/node_modules node tests/home-live-preview.mjs dist/home-live.html.
// ZM_PWNDBG_START=entry submits debugger -S in place of debugger. Both use the
// first-visit path: Open Console starts the built-in prewarm, Enter attaches.
// External packages still require an explicit foreground file selection.
import assert from 'node:assert/strict'
import {createHash,webcrypto} from 'node:crypto'
import {collectEmbeddedBlobs} from '../experiments/preview/embedded-assets.mjs'
import {gzipSync} from 'node:zlib'
import {createRequire} from 'node:module'
import {readFile} from 'node:fs/promises'
import {createReadStream} from 'node:fs'
import {fileURLToPath,pathToFileURL} from 'node:url'
import path from 'node:path'

const root=fileURLToPath(new URL('../',import.meta.url))
const req=createRequire(path.resolve(process.env.ZM_TEST_MODULES||path.join(root,'node_modules'),'../package.json'))
const {JSDOM,VirtualConsole}=req('jsdom')
const file=path.resolve(process.argv[2]||path.join(root,'dist/home-live.html'))
const pickerCheck=process.argv.includes('--picker-check')
const [html,kernel,elf,guestSource]=await Promise.all([readFile(file,'utf8'),readFile(createRequire(import.meta.url).resolve('unkernel/unkernel.wasm')),
  ...['public/lab/zm.md','public/lab/zm.c'].map(name=>readFile(path.join(root,name)))])
const errors=[],requests=[], consoleEvents=new VirtualConsole()
consoleEvents.on('jsdomError',e=>{if(!/parse CSS stylesheet/i.test(e.message))errors.push(e.message)})
// parse5 builds deeply nested strings from very large raw script tokens. Give
// jsdom the original asset text via the DOM text API to avoid extra gigabytes
// of temporary strings. No application code or payload bytes are changed.
const rawAssets=new Map()
const markup=html.replace(/(<script type="application\/octet-stream" id="([^"]+)">)([a-zA-Z0-9+/=]*)(<\/script>)/g,(_,open,id,content,close)=>{
  if(rawAssets.has(id))throw Error('Duplicate asset '+id)
  rawAssets.set(id,content)
  return open+close
})
const dom=new JSDOM(markup,{url:pathToFileURL(file).href,runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:consoleEvents})
for(const [id,content] of rawAssets)dom.window.document.getElementById(id).textContent=content
rawAssets.clear()
const w=dom.window,d=w.document,one=s=>d.querySelector(s)
for(const key of ['TextEncoder','TextDecoder','AbortSignal','AbortController','Response','Headers','ReadableStream','WritableStream','TransformStream','structuredClone','CompressionStream','DecompressionStream','Blob','WebAssembly','Uint8Array','Uint32Array','Int8Array','Int32Array','BigInt64Array','BigUint64Array','ArrayBuffer','DataView']) w[key]=globalThis[key]
Object.defineProperty(w,'crypto',{value:webcrypto,configurable:true})
const channels=[]
Object.assign(w,{MessageChannel:class extends MessageChannel {constructor(){super();channels.push(this)}},scrollTo(){},matchMedia:q=>({matches:q.includes('prefers-reduced-motion'),addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}}),
  IntersectionObserver:class{observe(){}unobserve(){}disconnect(){}},ResizeObserver:class{observe(){}disconnect(){}},
  async fetch(url){requests.push(url);throw Error('Unexpected fetch '+url)},
})
w.HTMLElement.prototype.scrollIntoView=()=>{}
w.HTMLElement.prototype.animate=()=>({finished:Promise.resolve(),cancel(){}})
const source=[...d.scripts].find(s=>!s.type).textContent
assert.ok(one('meta[http-equiv="Content-Security-Policy"]').content.includes('sha256-'+createHash('sha256').update(source).digest('base64')))
assert.ok(Buffer.from(one('#home-kernel').textContent,'base64').equals(kernel))
const metadata=JSON.parse(one('#licenses').textContent)
assert.deepEqual({executable:metadata.target.executable,source:metadata.target.source,initialStop:metadata.target.initialStop},
  {executable:'zm.md',source:'zm.c',initialStop:'attach'})
const embeddedSizes=new Map()
const external=d.documentElement.hasAttribute('data-local-runtime')
const expectedFiles=[['zm-elf',elf],['zm-source',guestSource]]
if(external)assert.equal(one('#gdb-overlay'),null)
else {
  const manifest=JSON.parse(one('#licenses').textContent).debugger.manifest
  const folder=path.join(root,'public/lab/gdb-runtime')
  if(manifest.indexed){
    assert.equal(one('#gdb-overlay'),null,'Indexed exports must not include the full tar archive')
    const files=await collectEmbeddedBlobs(folder,manifest.indexed)
    assert.equal(d.querySelectorAll('script[id^="runtime-"]').length,files.length)
    for(const {id,ref} of files){
      embeddedSizes.set(id,ref.size)
      const encoded=d.getElementById(id)?.textContent
      assert.ok(encoded,'Missing indexed block '+id)
      assert.equal(encoded.length,4*Math.ceil(ref.size/3))
      assert.equal(createHash('sha256').update(Buffer.from(encoded,'base64')).digest('hex'),ref.sha256)
    }
  }else{
    embeddedSizes.set('gdb-overlay',manifest.size)
    const original=createHash('sha256')
    for await(const chunk of createReadStream(path.join(folder,'root.tar.gz')))original.update(chunk)
    const encoded=one('#gdb-overlay').textContent, embedded=createHash('sha256')
    for(let i=0;i<encoded.length;i+=1024*1024)embedded.update(Buffer.from(encoded.slice(i,i+1024*1024),'base64'))
    const digest=original.digest('hex')
    assert.equal(encoded.length,4*Math.ceil(manifest.size/3))
    assert.equal(embedded.digest('hex'),digest,'Stale Pwndbg package')
    assert.equal(manifest.sha256,digest,'Incorrect Pwndbg package digest')
  }
}
for(const [id,expected] of expectedFiles) {
  assert.ok(one('#'+id),'Missing '+id+' from the GDB preview')
  assert.ok(Buffer.from(one('#'+id).textContent,'base64').equals(expected),'Stale '+id)
}
const wait=ms=>new Promise(r=>setTimeout(r,ms))
// Separate cold-start allowance from a stuck interaction in a running guest.
const until=async f=>{
  const start=Date.now();let last=start
  while(!f()){
    const now=Date.now(),kind=one('.gdb-dock')?.getAttribute('data-status'),age=now-start
    if(process.env.ZM_PREVIEW_TRACE && now-last>4000){
      console.log('Waiting',Math.round(age/1000)+'s',kind,String(f).slice(0,170),one('.gd-summary-func')?.textContent,one('[data-site-source]')?.dataset.siteSource)
      last=now
    }
    if(age>(kind==='loading'?420000:45000)||kind==='error'||errors.length)throw Error('Waiting for '+f+'\n'+one('[role=alert]')?.textContent+'\n'+one('.gd-transcript')?.textContent.slice(-4000)+'\n'+errors)
    await wait(20)
  }
}
const ready=()=>one('.gdb-dock[data-mode=gdb][data-status=stopped] input[aria-label="GDB command"]:not(:disabled):not([readonly])')
const shellReady=()=>one('.gdb-dock[data-mode=shell][data-status=ready] input[aria-label="Shell command"]:not(:disabled)')
const shellLog=()=>one('[aria-label="Shell output"]')?.textContent??''
const edit=(el,val)=>{Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value').set.call(el,val);el.dispatchEvent(new w.Event('input',{bubbles:true}));el.dispatchEvent(new w.Event('change',{bubbles:true}))}
const log=()=>one('[aria-label="GDB output"]')?.textContent||''
const afterCommand=text=>{
  const transcript=log(),offset=transcript.lastIndexOf(text)
  return offset<0?'':transcript.slice(offset+text.length)
}
const command=async (text)=>{
  if(process.env.ZM_PREVIEW_TRACE)console.log('GDB',text)
  await until(ready)
  const before=log()
  edit(ready(),text)
  const send=()=>one('button[aria-label="Run command"]:not(:disabled)')
  await until(send);send().click()
  await until(()=>{
    const now=log()
    // A command can occur twice in one session. Wait for this invocation's
    // echo and actual input readiness before pressing Continue.
    return ready()&&now!==before&&(now.startsWith(before)?now.slice(before.length):now).includes(text)
  })
  if(text.startsWith('set var '))assert.doesNotMatch(afterCommand(text),
    /(?:No symbol|Cannot (?:access|write)|syntax error in expression|This session debugs zm\.md)/i,
    'The GDB assignment was rejected: '+text)
}
const control=async title=>{
  const b=()=>one('.gd-controls button[title^="'+title+'"]:not(:disabled)')
  await until(b);b().click();await wait(20)
}
const confirmNoAlert=()=>assert.equal(one('.gdb-dock [role=alert]')?.textContent??'','')
const site=()=>one('[data-site-source]'), mode=()=>site()?.getAttribute('data-site-source')
const hero=()=>one('#sky h1')?.getAttribute('aria-label') ?? one('#sky h1')?.textContent.trim()
const cv=()=>[...(one('#cv-title')?.childNodes??[])].filter(n=>n.nodeType===w.Node.TEXT_NODE).map(n=>n.textContent).join('').trim()
const project=()=>one('#projects [data-project-index="0"] .doc-name')?.textContent.trim()
const accent=()=>one('[data-guest-site]')?.style.getPropertyValue('--accent').trim().toLowerCase()
const aboutFirst=()=>one('#about [data-about-paragraph="0"]')?.textContent.trim()
const navGithub=()=>one('nav a[data-profile-link="github"]')?.getAttribute('href')
const firstSkill=()=>one('#skills [data-skill-group="0"] li')?.textContent.trim()
const contact=()=>one('#contact [data-contact-index="0"] a')?.textContent
const aboutColor=()=>one('#about') && w.getComputedStyle(one('#about')).color
const skyStars=()=>[...d.querySelectorAll('#sky button[data-site-star]')]
const skyCounts=(named,dust)=>skyStars().length===named && d.querySelectorAll('#sky [data-sky-dust]').length===dust
function checkSky(named,dust) {
  assert.equal(skyStars().length,named,'Unexpected clickable navigation stars')
  assert.equal(d.querySelectorAll('#sky [data-sky-dust]').length,dust,'Unexpected decorative star count')
  assert.equal(one('#sky [aria-label="Sky from the target"], #sky .live-sky'),null,'The homepage must render the actual sky without an extra debugger card')
}
async function checkSiteFiles(){
  const hashes=await shellRun('sha256sum /var/www/zm.md /var/www/zm.c',/[a-f0-9]{64}\s+\/var\/www\/zm\.c/)
  for(const [name,bytes] of [['zm.md',elf],['zm.c',guestSource]]){
    const digest=createHash('sha256').update(bytes).digest('hex')
    assert.ok(hashes.split(/\r?\n/).some(line=>line.includes(digest)&&line.trimEnd().endsWith('/var/www/'+name)),
      'The file in the guest must be the same '+name+' embedded in the offline page')
  }
  await shellRun('test -x /var/www/zm.md && test -p /run/zm.md/events && test -f /display/frame && printf "site-%s\\n" ready',/site-ready/)
  const absent='test ! -e /tmp/zm.md && test ! -e /tmp/zm.c && test ! -e /tmp/home.events && test ! -e /tmp/home.title && test ! -e /tmp/home.frame && printf "legacy-%s\\n" absent'
  await shellRun(absent,/legacy-absent/)
}
function checkSiteFields() {
  assert.equal(d.title,hero()+' · zm.md','The title in the browser tab follows the guest memory')
  assert.equal(aboutFirst(),'Written in the site process')
  assert.equal(navGithub(),'https://example.org/profile','The profile edit must change the actual link destination')
  assert.equal(firstSkill(),'C99')
  assert.ok(contact()?.includes('orbital-contact'))
  assert.equal(aboutColor(),'rgb(171, 205, 239)','The guest stylesheet must affect the computed color of the About section')
}
const pause=()=>one('button[aria-label="Pause program"]:not(:disabled)')
const firstProjectDesc=()=>one('#projects [data-project-index="0"] [data-project-desc]')?.textContent.trim()
const button=label=>one('button[aria-label="'+label+'"]')
async function sidebar(open) {
  const toggle=button('Actions')
  assert.ok(toggle, 'Missing sidebar toggle')
  if(toggle.getAttribute('aria-expanded')!==String(open))toggle.click()
  await until(()=>button('Actions')?.getAttribute('aria-expanded')===String(open))
}
const press=(target,key,code)=>target.dispatchEvent(new w.KeyboardEvent('keydown',{key,code,bubbles:true,cancelable:true}))
function expand(el) {
  assert.ok(el, 'Missing disclosure')
  if(!el.open)el.querySelector('summary').click()
}
async function submitDraft(field=ready(),allowEmpty=false) {
  assert.ok(field && (field.value || allowEmpty))
  // jsdom has no browser default action for an untrusted Enter key. Invoke
  // the standard implicit form submit after the keydown if it was uncancelled.
  const key=new w.KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,cancelable:true})
  if(field.dispatchEvent(key))field.form.requestSubmit(field.form.querySelector('button[type=submit]'))
}
async function enterShell(line) {
  await until(shellReady)
  const field=shellReady()
  field.focus()
  edit(field,line)
  await until(()=>field.form.querySelector('button[type=submit]:not(:disabled)') && field.value===line)
  await submitDraft(field)
}
async function shellRun(line,expects) {
  const before=shellLog()
  await enterShell(line)
  let output=''
  await until(()=>{
    const now=shellLog()
    output=now.startsWith(before)?now.slice(before.length):now
    return shellReady() && expects.test(output)
  })
  return output
}
async function stageFromGuide(label, expected, current, unchanged, changed) {
  await until(ready)
  const insert=one('button[aria-label="'+label+'"]:not(:disabled)')
  assert.ok(insert, 'Missing guide action '+label)
  const before=log()
  insert.click()
  await until(()=>ready() && expected.test(ready().value) && d.activeElement===ready())
  await wait(45)
  assert.equal(current(),unchanged,'Guide click must not issue a memory write')
  assert.equal(log(),before,'Filling the prompt must not submit a debugger command')
  const commandText=ready().value, start=performance.now()
  await submitDraft()
  await until(()=>ready()&&current()===changed&&log().includes(commandText))
  return Math.round(performance.now()-start)
}
async function exercise(){
  const startAt=process.env.ZM_PWNDBG_START||'attach'
  assert.ok(['attach','entry'].includes(startAt),'ZM_PWNDBG_START must be attach or entry')
  const entryFirst=startAt==='entry'
  const indexedPrewarm=!external && !!metadata.debugger.manifest?.indexed
  // The exporter reads its Pwndbg chunks through getElementById. Count only
  // application reads, after the independent checksum verification above.
  const findId=d.getElementById.bind(d)
  let kitReads=0,uniqueKitBytes=0,firstRuntimeReadAt
  const kitTags=new Set()
  const kitSnapshot=()=>({tagLookups:kitReads,distinctTags:kitTags.size,compressedBytesInDistinctTags:uniqueKitBytes})
  d.getElementById=id=>{
    if(embeddedSizes.has(id)){
      firstRuntimeReadAt??=performance.now()
      kitReads++
      if(!kitTags.has(id)){kitTags.add(id);uniqueKitBytes+=embeddedSizes.get(id)??0}
    }
    return findId(id)
  }
  // A file picker must never open in the background. Observe additions as
  // well as the final DOM so a transient picker also fails the test.
  const pickerSelector='input[type=file][aria-label="Open Pwndbg package"]'
  let earlyPicker=false
  const pickerWatch=new w.MutationObserver(records=>{
    for(const record of records)for(const n of record.addedNodes){
      if(n.nodeType===1 && (n.matches(pickerSelector)||n.querySelector(pickerSelector)))earlyPicker=true
    }
  })
  if(external)pickerWatch.observe(d.body,{childList:true,subtree:true})
  w.eval(source)
  const launch=()=>one('.sky-lab-link[aria-label="Open Console · zm.md"]')
  await until(launch)
  assert.equal(hero(),'Muel Nova')
  assert.equal(d.querySelectorAll('.sky-lab-link').length,1)
  assert.equal(launch().closest('[data-guest-site]'),null,'Guest CSS must not control the console launcher')
  assert.equal(one('#sky [data-start-at=entry], #sky .sky-lab-entry'),null)
  assert.ok(![...d.querySelectorAll('button')].some(el=>el.textContent.trim()==='debugger -S'),'The advanced restart belongs inside the console')
  const daemonStarted=performance.now()
  await until(()=>mode()==='frame' && Number(site()?.getAttribute('data-site-pid'))>0)
  const daemonFirstFrameMs=Math.round(performance.now()-daemonStarted)
  const residentPid=site().getAttribute('data-site-pid')
  let originalPid=residentPid
  assert.equal(one('.gdb-dock'),null)
  assert.equal(kitReads,0,'A first visit must leave the debugger runtime unread until Open Console')
  assert.equal(earlyPicker,false)
  const consoleStart=performance.now()
  launch().click()
  await until(shellReady)
  const openConsoleToShellMs=Math.round(performance.now()-consoleStart)
  const host=one('.site-debug-dock')
  const checkShellBeforeSubmit=()=>{
    assert.ok(shellReady(),'Prewarming must leave the Linux shell interactive')
    assert.equal(host.dataset.consoleMode,'shell')
    assert.ok(!host.dataset.inferiorPid,'The debugger must not attach before a command is submitted')
    assert.equal(site().getAttribute('data-site-pid'),residentPid)
    assert.equal(mode(),'frame')
    assert.equal(one('[aria-label="GDB command"]'),null)
    assert.equal(one('[aria-label="GDB output"]'),null)
    assert.equal(one(pickerSelector),null)
    assert.equal(earlyPicker,false)
  }
  checkShellBeforeSubmit()
  assert.equal(one('[aria-label="Instructions"]'),null)
  assert.ok(button('Actions') && button('Enter full screen'))
  assert.equal(button('Attach debugger'),null)
  await sidebar(true)
  const side=button('Actions').getAttribute('aria-controls')
  assert.ok(d.getElementById(side)?.contains(button('debugger -S')),'Only the tools sidebar exposes the advanced restart button')
  await shellRun('pwd',/(?:^|[\r\n])\/root(?:[\r\n]|$)/)
  await checkSiteFiles()
  const shellMarker='shell-' + originalPid + '-' + Math.round(performance.now())
  const beforeAttach=await shellRun('export ZM_SHELL_CHECK='+shellMarker+'; printf "first-%s:%s:%s\\n" shell "$$" "$ZM_SHELL_CHECK"', /first-shell:\d+:shell-/)
  const shellPid=/first-shell:(\d+):/.exec(beforeAttach)[1]
  assert.ok(Number(shellPid)>0 && shellPid!==originalPid,'The shell and the page are distinct Linux processes')
  assert.ok(beforeAttach.includes('first-shell:'+shellPid+':'+shellMarker))
  // Wait for a real foreground job to begin so Ctrl+C reaches the guest
  // terminal. A successful sleep would emit an independently detectable line.
  await enterShell('printf "start-%s\\n" sleep; sleep 30 && printf "end-%s\\n" sleep')
  await until(()=>one('.gdb-dock[data-mode=shell][data-status=busy]') && shellLog().includes('start-sleep'))
  assert.ok(button('Interrupt command'))
  const foreground=one('input[aria-label="Shell command"]')
  foreground.focus()
  foreground.dispatchEvent(new w.KeyboardEvent('keydown',{key:'c',code:'KeyC',ctrlKey:true,bubbles:true,cancelable:true}))
  await until(shellReady)
  assert.ok(!shellLog().includes('end-sleep'),'Ctrl+C must interrupt the job before its success branch')
  // Use the real shell to see the original site process in this exact guest.
  const identity=await shellRun('read -r kernelname < /proc/'+originalPid+'/comm && printf "resident-%s:%s\\n" image "$kernelname"',/resident-image:zm\.md/)
  assert.ok(identity.includes('resident-image:zm.md'))
  const identicalOutputs=shellLog().split('resident-image:zm.md').length
  assert.equal(shellReady().value,'')
  await submitDraft(shellReady(),true)
  assert.equal(shellLog().split('resident-image:zm.md').length,identicalOutputs,'Empty shell Enter must not repeat the last command')
  if(indexedPrewarm){
    await until(()=>kitReads>0 && uniqueKitBytes>0)
    assert.ok(firstRuntimeReadAt>=consoleStart,'The first indexed lookup must follow opening the console')
  }
  // Query the real guest's ptrace owner after prewarm has begun, before any
  // suggested debugger command is selected or sent. A parked GDB has no tracee.
  const procStatus=await shellRun('cat /proc/'+residentPid+'/status',/TracerPid:[ \t]*\d+/)
  const tracerBeforeSubmit=Number(/TracerPid:[ \t]*(\d+)/.exec(procStatus)[1])
  assert.equal(tracerBeforeSubmit,0,'The running site must remain untraced while the console prewarms')
  checkShellBeforeSubmit()
  // Both actions only write a draft. Exercise replacing one suggestion with
  // the other and confirm the guest remains a normal shell right until Enter.
  for(const suggestion of entryFirst?['debugger','debugger -S']:['debugger -S','debugger']){
    await sidebar(true)
    const action=one('[aria-label="Shell actions"] .gd-action-list > button[aria-label="'+suggestion+'"]')
    assert.ok(action)
    action.click()
    await until(()=>shellReady()?.value===suggestion && d.activeElement===shellReady())
    checkShellBeforeSubmit()
  }
  // Capture every committed debugger status change, including a short-lived
  // prompt that might disappear between the polling intervals below.
  let prematurePrompt, firstPrompt
  const observePrompt=()=>{
    const panel=host.querySelector('.gdb-dock[data-mode=gdb]')
    if(!panel)return
    const active=panel.querySelector('input[aria-label="GDB command"]:not(:disabled):not([readonly])')
    if(panel.dataset.status!=='stopped'&&!active)return
    const prompt=panel.querySelector('.gd-command > span')?.textContent??''
    const record={status:panel.dataset.status,plugin:panel.dataset.pluginStatus,prompt,pid:host.dataset.inferiorPid}
    if(record.plugin!=='ready'||/\(gdb\)/i.test(prompt)||(active&&!/pwndbg/i.test(prompt)))prematurePrompt??=record
    if(active)firstPrompt??=record
  }
  const watcher=new w.MutationObserver(observePrompt)
  watcher.observe(host,{childList:true,subtree:true,attributes:true,attributeFilter:['data-mode','data-status','data-plugin-status','disabled','readonly']})
  const checkPrompt=()=>{
    observePrompt()
    assert.equal(prematurePrompt,undefined,'A bare GDB or deferred-plugin stop must never appear')
    assert.equal(one('.gdb-dock').dataset.pluginStatus,'ready')
    assert.equal(one('.gd-identity b')?.textContent,'Pwndbg')
    const prompt=one('.gd-command > span')?.textContent??''
    assert.match(prompt,/pwndbg/i)
    assert.doesNotMatch(prompt,/\(gdb\)|\\(?:e|033|x1b)\[|\\00[12]|[\x01\x02\x1b]/i)
  }
  checkShellBeforeSubmit()
  pickerWatch.disconnect()
  const preSubmitAssets=kitSnapshot()
  const openConsoleToFirstRuntimeReadMs=firstRuntimeReadAt===undefined?null:Math.round(firstRuntimeReadAt-consoleStart)
  const start=performance.now()
  const openConsoleToSubmitMs=Math.round(start-consoleStart)
  await submitDraft(shellReady())
  if(external){
    const picker=()=>one(pickerSelector)
    await until(picker)
    if(pickerCheck){
      assert.ok(one('.gdb-dock[data-status=loading]'))
      picker().dispatchEvent(new w.Event('cancel'))
      await until(()=>one('.gdb-dock[data-status=error]'))
      assert.match(one('[role=alert]').textContent,/No Pwndbg package selected/)
      // Return to the resident shell before retrying the archive picker.
      const returnToShell=button('Back to shell')
      assert.ok(returnToShell)
      returnToShell.click()
      await wait(0)
      await until(shellReady)
      await enterShell('debugger')
      await until(picker)
      // An empty tar is a valid gzip input. The actual Linux guest must reject
      // it before showing any breakpoint or prompt.
      const emptyTar=new File([gzipSync(Buffer.alloc(1024))],'root.tar.gz')
      const input=picker();Object.defineProperty(input,'files',{value:[emptyTar]})
      input.dispatchEvent(new w.Event('change'))
      await until(()=>one('.gdb-dock[data-status=error]'))
      assert.match(one('[role=alert]').textContent,/Could not unpack|not found|No such file/i)
      assert.equal(one('input[aria-label="GDB command"]'),null)
      assert.deepEqual(requests,[]);assert.deepEqual(errors,[])
      watcher.disconnect()
      assert.equal(firstPrompt,undefined)
      console.log('PASS offline launcher: picker/cancel work, actual unkernel rejects an empty archive, no debugger prompt or network access. Real Pwndbg was not supplied.')
      return
    }
    const selected=process.env.ZM_PWNDBG_PACKAGE
    if(!selected)throw Error('Set ZM_PWNDBG_PACKAGE to the local GNU Pwndbg portable archive, or use --picker-check for an unprovisioned launcher.')
    const bytes=await readFile(selected)
    const input=picker()
    Object.defineProperty(input,'files',{value:[new File([bytes],path.basename(selected))]})
    input.dispatchEvent(new w.Event('change'))
  }
  await until(ready)
  const firstPromptAt=performance.now(), promptAssets=kitSnapshot()
  const submitToPwndbgPromptMs=Math.round(firstPromptAt-start)
  const openConsoleToPwndbgPromptMs=Math.round(firstPromptAt-consoleStart)
  checkPrompt()
  assert.ok(ready()===d.activeElement,'Submitting debugger should focus the initialized Pwndbg prompt')
  assert.equal(firstPrompt.pid,host.dataset.inferiorPid,'Do not expose an intermediate attach as the first prompt')
  if(!external)assert.ok(kitReads>0,'The first prompt requires the packaged debugger runtime')
  assert.equal(host.getAttribute('data-console-mode'),'gdb')
  assert.equal(one('[aria-label="Shell command"]'),null)
  assert.equal(one('[aria-label="Shell output"]'),null)
  const versionStart=performance.now()
  await command('show version')
  await until(()=>/GNU gdb.*\d+\.\d+/i.test(afterCommand('show version')))
  const versionResponseMs=Math.round(performance.now()-versionStart), submitToFirstResponseMs=Math.round(performance.now()-start)
  if(entryFirst){
    await sidebar(true)
    originalPid=host.dataset.inferiorPid
    assert.ok(Number(originalPid)>0 && originalPid!==residentPid,'The first -S must start a new process')
    assert.equal(mode(),'empty')
    assert.equal(hero(),undefined)
    assert.equal(one('.gd-summary-func')?.textContent,'_start')
    assert.equal(BigInt(one('.gd-summary-pc').textContent),elf.readBigUInt64LE(24))
    await control('Continue')
    await until(()=>pause()&&mode()==='frame'&&hero()==='Muel Nova')
    pause().click()
    await until(()=>ready()&&mode()==='memory')
    checkPrompt()
  }
  const dock=one('.gdb-dock'), terminal=one('.gd-terminal'), input=ready()
  const sameSession=()=>{
    assert.equal(one('.site-debug-dock')?.getAttribute('data-inferior-pid'),originalPid)
    assert.equal(site().getAttribute('data-site-pid'),originalPid)
    assert.ok(ready()===input,'Window layout must preserve the terminal input')
    assert.equal(d.querySelectorAll('.gdb-dock [aria-label="GDB command"]').length,1)
    assert.equal(d.querySelectorAll('.gdb-dock [aria-label="GDB output"]').length,1)
    assert.equal(d.querySelectorAll('.gdb-dock .gd-terminal').length,1)
    assert.ok(terminal.contains(input) && terminal.contains(one('[aria-label="GDB output"]')))
  }
  await sidebar(true)
  sameSession()
  const drawer=button('Actions').getAttribute('aria-controls')
  const aside=drawer?d.getElementById(drawer):dock.querySelector('aside')
  assert.ok(aside && !terminal.contains(aside) && !aside.contains(terminal),'The sidebar must sit alongside the single terminal')
  assert.ok(aside.contains(one('.gd-inspect-tools')) && aside.contains(one('.gd-live-edit')))
  assert.equal(one('.site-debug-dock')?.getAttribute('data-inferior-pid'),originalPid,'Default debugger must attach to the already running page')
  assert.notEqual(BigInt(one('.gd-summary-pc').textContent),elf.readBigUInt64LE(24))
  assert.match(one('.gd-identity').textContent,/zm\.md/)
  checkPrompt()
  assert.equal(one('[aria-label="Instructions"]'),null)
  assert.equal(button('Attach debugger'),null)
  assert.ok(button('Detach to shell'))
  assert.ok(one('section[aria-label="Session"] button[aria-label="debugger -S"]'))
  const diagnostics=one('details.gd-boot-log')
  if(diagnostics){
    assert.equal(diagnostics.open,false)
    assert.match(diagnostics.querySelector('summary').textContent,/Diagnostics/i)
    diagnostics.querySelector('summary').click()
    assert.ok(diagnostics.querySelector('pre')?.textContent.trim(),'Expanded diagnostics must show actual startup lines')
    diagnostics.querySelector('summary').click()
  }
  assert.equal(mode(),'memory')
  assert.equal(hero(),'Muel Nova')
  assert.equal(project(),'PwNo')
  checkSky(8,112)
  const originalAbout=aboutFirst(), originalGithub=navGithub(), originalSkill=firstSkill(), originalAboutColor=aboutColor()
  assert.ok(originalAbout && originalSkill)
  assert.equal(originalGithub,'https://github.com/MuelNova')
  const defaultCV=cv()
  assert.ok(defaultCV)
  assert.ok(one('#cv') && one('#projects'), 'The entire homepage must remain available during a debug stop')
  // Whole Node process with jsdom and the guest. No browser layout or GPU.
  const idleStart=performance.now(),cpuStart=process.cpuUsage()
  await wait(800)
  const cpu=process.cpuUsage(cpuStart),idleWallMs=Math.round(performance.now()-idleStart)
  const pausedNodeJsdom={wallMs:idleWallMs,userCpuMs:Math.round(cpu.user/1000),systemCpuMs:Math.round(cpu.system/1000)}
  // Shortcut 1 must fill the terminal and leave actual GDB idle until Enter.
  const beforeShortcut=log()
  dock.focus()
  assert.ok(d.activeElement===dock,'The dock should own shortcut focus')
  press(dock,'1','Digit1')
  await until(()=>ready()?.value==='ptype page' && d.activeElement===ready())
  assert.equal(log(),beforeShortcut)
  // jsdom omits native text insertion. Only apply that default if the handler
  // lets the key through; a global shortcut stealing 2 must fail this test.
  assert.ok(press(input,'2','Digit2'),'Typing a digit into a command must not trigger a sidebar shortcut')
  await wait(20)
  assert.equal(input.value,'ptype page')
  edit(input,input.value+'2')
  await until(()=>input.value==='ptype page2')
  assert.equal(log(),beforeShortcut)
  edit(input,'ptype page')
  await sidebar(false)
  assert.equal(input.value,'ptype page')
  const full=button('Enter full screen')
  assert.ok(full)
  full.click()
  await until(()=>button('Exit full screen'))
  sameSession()
  assert.equal(input.value,'ptype page')
  input.focus()
  press(input,'Escape','Escape')
  await until(()=>button('Enter full screen'))
  sameSession()
  assert.equal(input.value,'ptype page')
  button('Minimize debugger').click()
  await until(()=>one('#site-debug-panel')?.hidden && button('Expand debugger'))
  sameSession()
  assert.equal(button('Expand debugger').getAttribute('aria-expanded'),'false')
  button('Expand debugger').click()
  await until(()=>one('#site-debug-panel')?.hidden===false && button('Minimize debugger'))
  sameSession()
  assert.equal(input.value,'ptype page')
  assert.equal(log(),beforeShortcut,'Layout changes and shortcut staging must not send any GDB command')
  input.focus()
  await submitDraft()
  await until(()=>ready() && /type\s*=\s*struct Page/.test(afterCommand('ptype page')) && /projects\[12\]/.test(afterCommand('ptype page')))
  await sidebar(true)
  expand(one('.gd-inspect-tools'))
  await until(()=>one('.gd-code')?.textContent.includes('draw_page'))
  checkPrompt()
  await command('break draw_about')
  await until(()=>one('.gd-gutter[aria-pressed=true]'))
  const retainedBreakLine=one('.gd-gutter[aria-pressed=true]').getAttribute('data-line')
  const stoppedPC=one('.gd-summary-pc').textContent
  await command('set var page.title[0] = 78')
  await until(()=>hero()==='Nuel Nova')
  await command('x/1bx &page.title')
  await until(()=>/0x4e\b/i.test(afterCommand('x/1bx &page.title')))
  const pageAddress=BigInt(afterCommand('x/1bx &page.title').match(/0x[\da-f]+/i)[0])
  checkPrompt()
  const kitBeforeContext=kitSnapshot()
  edit(input,'context regs')
  await until(()=>button('Run command')&&!button('Run command').disabled&&input.value==='context regs')
  const contextStart=performance.now()
  await submitDraft()
  await until(()=>ready() && /\bX0\b/.test(afterCommand('context regs')) && /\bPC\b/.test(afterCommand('context regs')))
  const contextResponseMs=Math.round(performance.now()-contextStart), contextKit=kitSnapshot()
  checkPrompt()
  assert.equal(one('.gd-summary-pc').textContent,stoppedPC)
  assert.equal(site().getAttribute('data-site-pid'),originalPid)
  assert.equal(hero(),'Nuel Nova')
  assert.equal(one('.gd-gutter[aria-pressed=true]')?.getAttribute('data-line'),retainedBreakLine)
  const telescopeStart=performance.now()
  await command('telescope &page 2')
  await until(()=>{
    const words=(afterCommand('telescope &page 2').match(/0x[\da-f]+/gi)??[]).map(n=>BigInt(n))
    return words.includes(pageAddress)&&words.includes(pageAddress+8n)
  })
  const telescopeResponseMs=Math.round(performance.now()-telescopeStart)
  assert.equal(one('.gd-summary-pc').textContent,stoppedPC)
  assert.equal(site().getAttribute('data-site-pid'),originalPid)
  checkPrompt()
  one('.gd-gutter[aria-pressed=true]').click()
  await until(()=>ready()&&!one('.gd-gutter[aria-pressed=true]'))
  await command('set var page.title[0] = 77')
  await until(()=>hero()==='Muel Nova')
  const contextKitDelta={additionalTagLookups:contextKit.tagLookups-kitBeforeContext.tagLookups,
    additionalDistinctTags:contextKit.distinctTags-kitBeforeContext.distinctTags,
    additionalCompressedBytes:contextKit.compressedBytesInDistinctTags-kitBeforeContext.compressedBytesInDistinctTags}

  await control('Continue')
  await until(()=>pause()&&mode()==='frame')
  assert.equal(hero(),'Muel Nova')
  assert.equal(project(),'PwNo')
  assert.equal(cv(),defaultCV)
  assert.ok(one('.gdb-dock[data-status=running]'))
  assert.equal(ready(),null)
  pause().click()
  await until(()=>ready()&&mode()==='memory')
  expand(one('.gd-live-edit'))
  const sample='0123456789ABCDEF'.repeat(2)
  const tint=()=>one('[data-guest-site]').style.getPropertyValue('--star-y')
  const previousTint=tint()
  await command('set var page.tint = {79,75,0}')
  await until(()=>tint()==='#4f4b00')
  await command('set var page.title = title_sample')
  await until(()=>hero()===sample+'OK'&&d.title===sample+'OK · zm.md')
  assert.equal(d.querySelectorAll('.gd-byte-grid code').length,32)
  // The next display field is already present in the public frame. Its
  // bytes change the unterminated title and the first zero ends the label.
  await command('set var page.tint = {65,0,90}')
  const displayedSample=sample+'A',tabForSample=displayedSample+' · zm.md'
  await until(()=>tint()==='#41005a'&&hero()===displayedSample&&d.title===tabForSample)
  await command('set var page.title[16] = 0')
  await until(()=>hero()===sample.slice(0,16)&&d.title===hero()+' · zm.md')
  await command('set var page.title[16] = '+sample.charCodeAt(16))
  await until(()=>hero()===displayedSample)

  const fullHeading='Q'.repeat(48)
  await command('set var page.cv_text = "First paragraph"')
  await command('set var page.cv_title = "'+fullHeading.slice(1)+'"')
  await until(()=>cv()===fullHeading.slice(1))
  await command('set var page.cv_title[47] = 81')
  await until(()=>cv()===fullHeading+'First paragraph')
  await command('set var page.cv_text = "Next paragraph"')
  const displayedHeading=fullHeading+'Next paragraph'
  await until(()=>cv()===displayedHeading)
  await control('Continue')
  await until(()=>pause()&&mode()==='frame'&&hero()===displayedSample&&cv()===displayedHeading)
  await until(()=>d.title===tabForSample)
  pause().click()
  await until(()=>ready()&&mode()==='memory')
  await command('set var page.cv_title[3] = 0')
  await until(()=>cv()==='QQQ')
  expand(one('.gd-live-edit'))
  edit(one('[aria-label="Page title"]'),'Nova from GDB')
  const titleReadbackMs=await stageFromGuide('Insert title command',/page\.title/,hero,displayedSample,'Nova from GDB')
  await command('set var page.tint = {'+previousTint.slice(1).match(/../g).map(s=>parseInt(s,16)).join(',')+'}')
  await until(()=>tint()===previousTint&&hero()==='Nova from GDB')
  // Ask the debugger independently for these exact bytes. A DOM-only echo
  // or an optimistic input update would not satisfy this second check.
  await command('x/5bx &page.title')
  await until(()=>/0x4e\s+0x6f\s+0x76\s+0x61\s+0x20/i.test(afterCommand('x/5bx &page.title')))
  edit(one('[aria-label="CV heading"]'),'Flight notes')
  await stageFromGuide('Insert cv heading command',/page\.cv_title/,cv,'QQQ','Flight notes')
  edit(one('[aria-label="Project name"]'),'Orbit')
  await stageFromGuide('Insert project name command',/page\.projects\[0\]\.name/,project,'PwNo','Orbit')
  await command('set var page.projects[0].desc = "Guest project"')
  await until(()=>firstProjectDesc()==='Guest project')
  await command('set var page.cv_text = "Resident CV body"')
  one('#cv-tab-txt')?.click()
  await until(()=>one('#cv-panel pre')?.textContent.includes('Resident CV body'))
  const originalAccent=accent()
  assert.ok(originalAccent && originalAccent!=='#94dfff')
  await stageFromGuide('Insert theme color command',/page\.accent/,accent,originalAccent,'#94dfff')
  const skyLabel=one('#sky h1').previousElementSibling
  assert.ok(skyLabel?.textContent)
  await command('set var page.stars = 3')
  await until(()=>skyCounts(3,0))
  await command('p/d page.stars')
  await until(()=>/\$\d+\s*=\s*3\b/.test(afterCommand('p/d page.stars')))
  assert.equal(one('#sky h1').previousElementSibling,skyLabel)
  checkSky(3,0)
  const namedStar=skyStars()[0]
  namedStar.click()
  await until(()=>namedStar.getAttribute('aria-expanded')==='true')
  namedStar.click()
  await until(()=>namedStar.getAttribute('aria-expanded')==='false')
  await command('set var page.about[0] = "Written in the site process"')
  await until(()=>aboutFirst()==='Written in the site process')
  await command('set var page.github = "https://example.org/profile"')
  await until(()=>navGithub()==='https://example.org/profile')
  await command('set var page.skills[0].items[0] = "C99"')
  await until(()=>firstSkill()==='C99')
  await command('set var page.links[0].handle = "orbital-contact"')
  await until(()=>contact()?.includes('orbital-contact'))
  await command('set var page.css = "#about { color: #abcdef; }"')
  await until(()=>aboutColor()==='rgb(171, 205, 239)')
  checkSiteFields()
  await control('Continue')
  await until(()=>pause() && mode()==='frame' && hero()==='Nova from GDB')
  assert.equal(project(),'Orbit')
  assert.equal(firstProjectDesc(),'Guest project')
  assert.equal(cv(),'Flight notes')
  assert.ok(one('#cv-panel pre').textContent.includes('Resident CV body'))
  assert.equal(accent(),'#94dfff')
  checkSiteFields()
  checkSky(3,0)

  // Exercise the same controls a visitor uses to leave the debugger and
  // return. The full Node integration separately checks Linux's tracer PID.
  const detachTime=performance.now()
  button('Detach to shell').click()
  await until(()=>shellReady() && mode()==='frame' && site().getAttribute('data-site-pid')===originalPid)
  const detachClickToShellMs=Math.round(performance.now()-detachTime)
  assert.ok(shellReady()===d.activeElement,'Detaching should focus the original Linux shell')
  assert.equal(hero(),'Nova from GDB')
  assert.equal(cv(),'Flight notes')
  assert.equal(one('[aria-label="GDB command"]'),null)
  assert.equal(one('[aria-label="GDB output"]'),null)
  const previousShell=await shellRun('printf "again-%s:%s:%s:%s\\n" shell "$$" "$ZM_SHELL_CHECK" "$PWD"',/again-shell:\d+:shell-/)
  assert.ok(previousShell.includes('again-shell:'+shellPid+':'+shellMarker+':/root'),'The exact same shell PID must preserve its environment and working directory')
  const kitBeforeReattach=kitReads, bytesBeforeReattach=uniqueKitBytes
  const reattachTime=performance.now()
  await enterShell('debugger')
  await until(()=>ready() && mode()==='memory' && one('.site-debug-dock')?.getAttribute('data-inferior-pid')===originalPid)
  const shellReattachToStoppedPromptMs=Math.round(performance.now()-reattachTime)
  checkSiteFields()
  checkSky(3,0)
  assert.equal(kitReads,kitBeforeReattach,'Warm reattach must not read additional embedded Pwndbg blocks')
  const warmReattachBytes=uniqueKitBytes-bytesBeforeReattach
  assert.equal(warmReattachBytes,0)
  checkPrompt()
  assert.equal(hero(),'Nova from GDB')
  await command('x/4bx &page.title')
  await until(()=>/0x4e\s+0x6f\s+0x76\s+0x61/i.test(afterCommand('x/4bx &page.title')))
  await command('set var page.stars = 120')
  await until(()=>skyCounts(8,112))
  checkSky(8,112)
  await command('set var page.title = "Orbit again"')
  await until(()=>hero()==='Orbit again')
  await command('x/5bx &page.title')
  await until(()=>/0x4f\s+0x72\s+0x62\s+0x69\s+0x74/i.test(afterCommand('x/5bx &page.title')))
  await control('Continue')
  await until(()=>pause() && mode()==='frame' && hero()==='Orbit again' && site().getAttribute('data-site-pid')===originalPid)
  checkSky(8,112)
  assert.equal(cv(),'Flight notes')
  assert.equal(project(),'Orbit')
  assert.equal(accent(),'#94dfff')

  pause().click()
  await until(ready)
  await sidebar(true)
  expand(one('.gd-inspect-tools'))
  await command('break paint_sky')
  await until(()=>one('.gd-gutter[aria-pressed=true]'))
  await control('Continue')
  await until(()=>ready() && one('.gd-summary-func')?.textContent==='paint_sky')
  assert.ok(one('.gd-code-line[data-current]'))
  const consolePane=one('.gd-terminal')
  consolePane.click()
  await until(()=>ready() && d.activeElement===ready())
  const steppingInput=ready()
  edit(steppingInput,'si')
  await until(()=>steppingInput.value==='si' && !button('Run command').disabled)
  for(let step=0;step<3;step++){
    const before=one('.gd-summary-pc').textContent
    const field=ready()
    assert.equal(field.value,step===0?'si':'')
    assert.ok(d.activeElement===field,'The stopped prompt must own keyboard focus before Enter')
    await submitDraft(field,step>0)
    await until(()=>ready() && one('.gd-summary-pc').textContent!==before)
    assert.equal(site().getAttribute('data-site-pid'),originalPid)
    assert.ok(d.activeElement===ready(),'Stepping must retain terminal focus without clicking a second time')
  }
  const atEntry=one('section[aria-label="Session"] button[aria-label="debugger -S"]')
  assert.ok(atEntry)
  atEntry.click()
  await until(()=>ready()?.value==='debugger -S' && ready()===d.activeElement)
  assert.notEqual(BigInt(one('.gd-summary-pc').textContent),elf.readBigUInt64LE(24))
  assert.equal(site().getAttribute('data-site-pid'),originalPid)
  await submitDraft()
  await until(()=>mode()==='empty')
  const emptySite=()=>{
    assert.equal(one('[data-guest-site] h1, [data-guest-site] h2, [data-guest-site] section, [data-guest-site] nav, [data-guest-site] footer'),null)
    assert.equal(hero(),undefined)
    assert.doesNotMatch(d.title,/Muel Nova|Orbit again/)
    assert.ok(one('[aria-label="Site console"]') && one('[aria-label="GDB output"]'),'Console controls must survive even when no site has been drawn')
  }
  emptySite()
  await until(()=>ready()&&one('.gd-summary-func')?.textContent==='_start')
  assert.equal(BigInt(one('.gd-summary-pc').textContent),elf.readBigUInt64LE(24))
  const newPid=one('.site-debug-dock').getAttribute('data-inferior-pid')
  assert.ok(Number(newPid)>0 && newPid!==originalPid,'-S must start a fresh target process')
  emptySite()
  checkPrompt()
  assert.equal(one('.gd-gutter[aria-pressed=true]'),null)
  const stageOrder=['title','stars','hero','theme','cv',...Array.from({length:12},(_,i)=>'project'+i),'sky','about','journey','skills','contact','navigation','css']
  const checkpoints=[
    ['draw_title','draw_title',0],['paint_sky','paint_sky',1],['draw_cv','draw_cv',4],
    ['draw_project if index == 1','draw_project',6],['draw_about','draw_about',18],
    ['draw_skills','draw_skills',20],['draw_navigation','draw_navigation',22],
  ]
  for(const [expr] of checkpoints)await command('tbreak '+expr)
  for(const [,func,count] of checkpoints){
    await control('Continue')
    await until(()=>ready() && one('.gd-summary-func')?.textContent===func)
    if(!count){assert.equal(mode(),'empty');emptySite();continue}
    await until(()=>mode()==='paint' && (one('[data-guest-site]')?.getAttribute('data-paint-stages')??'').trim().split(/\s+/).length===count)
    const completed=one('[data-guest-site]').getAttribute('data-paint-stages').trim().split(/\s+/)
    assert.deepEqual(completed,stageOrder.slice(0,count),'Only completed native drawing calls may produce sections')
    assert.equal(hero(),'Muel Nova')
    if(count===1)assert.equal(skyStars().length+d.querySelectorAll('#sky [data-sky-dust]').length,0)
    if(count<5)assert.equal(one('#cv'),null)
    if(count===6){
      assert.equal(project(),'PwNo','The first project must already have been drawn')
      assert.equal(one('#projects [data-project-index="1"]'),null,'Second project must await its own C drawing call')
    }
    if(count>=18)assert.equal(d.querySelectorAll('#projects [data-project-index]').length,12)
    if(count<=18)assert.equal(one('#about'),null)
    if(count>=20){assert.equal(aboutFirst(),originalAbout);assert.ok(one('#journey'))}
    if(count<=20)assert.equal(one('#skills'),null)
    if(count===22){assert.equal(firstSkill(),originalSkill);assert.ok(one('#contact'))}
    assert.equal(one('[data-guest-site] nav'),null)
  }
  await control('Continue')
  await until(()=>pause()&&mode()==='frame'&&hero()==='Muel Nova')
  assert.equal(cv(),defaultCV)
  assert.equal(navGithub(),originalGithub)
  assert.equal(aboutColor(),originalAboutColor)
  confirmNoAlert()
  button('Detach to shell').click()
  await until(()=>shellReady() && mode()==='frame' && site().getAttribute('data-site-pid')===newPid)
  await checkSiteFiles()
  const afterRestart=await shellRun('printf "after-%s:%s:%s\\n" restart "$$" "$ZM_SHELL_CHECK"', /after-restart:\d+:shell-/)
  assert.ok(afterRestart.includes('after-restart:'+shellPid+':'+shellMarker),'Restarting the inferior must not restart the shell')
  assert.equal(hero(),'Muel Nova')
  button('Close console').click()
  await until(()=>one('[aria-label="Site console"]')?.hidden===true)
  assert.equal(mode(),'frame')
  assert.equal(w.location.href,pathToFileURL(file).href)
  assert.deepEqual(requests,[]);assert.deepEqual(errors,[])
  watcher.disconnect()
  assert.equal(prematurePrompt,undefined,'Warm sessions and -S must keep Pwndbg ready')
  console.log('PASS offline resident homepage: first visit starts without debugger assets; the Linux shell leaves the site untraced until Enter; Pwndbg is ready at the first prompt; one terminal, numbered shortcut + Enter, draft and PID retained across fullscreen/Escape and minimize/restore; running frame and real Pause; staged title/CV/project/CSS suggestions, live memory and published DOM; UI detach/reattach to the same PID and subsequent verified memory write; breakpoint, instruction step and explicit ELF entry. No fetch. Node/jsdom measurements '+JSON.stringify({
    startAt,indexedPrewarm,daemonFirstFrameMs,openConsoleToShellMs,openConsoleToFirstRuntimeReadMs,
    openConsoleToSubmitMs,preSubmitAssets,tracerBeforeSubmit,submitToPwndbgPromptMs,openConsoleToPwndbgPromptMs,promptAssets,
    versionResponseMs,submitToFirstResponseMs,contextResponseMs,contextAssets:contextKitDelta,telescopeResponseMs,
    submitTitleToLiveReadbackMs:titleReadbackMs,
    detachClickToShellMs,shellReattachToStoppedPromptMs,warmReattachBytes,
    pausedProcessCpuWithoutBrowserRendering:pausedNodeJsdom,
  }))
}
try{await exercise()}finally{
  // A resident page deliberately outlives a detached debugger. Simulate leaving
  // the page even after a failed assertion, so it releases the guest and SDK.
  w.dispatchEvent(new w.Event('pagehide'))
  dom.window.close()
  for(const c of channels){c.port1.close();c.port2.close()}
}
