// Smoke-test the real offline export in a file: origin. No web server is required.
// Set ZM_TEST_MODULES to an installed test-dependency node_modules when needed.
// Default: jsdom. To also take real screenshots, use ZM_QA_DRIVER=chromium
// with Playwright and optionally ZM_BROWSER_BIN pointing at a Chromium binary.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath,pathToFileURL } from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url))
const file=path.resolve(process.argv[2] || path.join(root,'dist/debug-preview.html'))
const html=await readFile(file,'utf8')
const trace=JSON.parse(await readFile(path.join(root,'public/lab/nova-trace.json'),'utf8'))
const bin=await readFile(path.join(root,'public/lab/nova'))
assert.equal(createHash('sha256').update(bin).digest('hex'),trace.elfSha256)
const scripts=[...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  .filter(([,attrs])=>!attrs.includes('application/json'))
assert.ok(scripts.length)
assert.ok(!scripts.some(([,attrs])=>/\bsrc\s*=/.test(attrs)))
assert.ok(!/<link\b[^>]*href="https?:/i.test(html.slice(0,html.indexOf('</head>'))))
const resolve=createRequire(path.resolve(process.env.ZM_TEST_MODULES || path.join(root,'node_modules'),'../package.json'))
const sizes=[['desktop',1440,900],['mobile',390,844]]
const expected={ pcs:trace.frames.map(f=>f.pc),stdout:trace.stdout,bytes:trace.frames.map(f=>f.bytes) }

// Runs wholly in the exported page's own browser context under either driver.
async function exercise({pcs,stdout,bytes}) {
  const check=(ok,msg)=>{if(!ok)throw Error(msg)}
  const q=s=>document.querySelector(s), rows=()=>[...document.querySelectorAll('.dbg-ins')]
  const here=()=>q('.dbg-ins[aria-current="step"] .dbg-bp')?.textContent.trim() ?? ''
  const until=async(cb,msg)=>{for(let i=0;i<100;i++){if(cb())return;await new Promise(r=>setTimeout(r,20))}throw Error(msg)}
  const click=async(el)=>{check(el&&!el.disabled,'control missing or disabled');el.click();await new Promise(r=>setTimeout(r,18))}
  const bp=(addr)=>rows().find(row=>row.querySelector('.dbg-bp')?.textContent.trim()===addr)?.querySelector('.dbg-bp')
  const action=name=>click(q('.dbg-action-'+name))
  const setBP=async(addr,value)=>{const el=bp(addr);check(el,'missing breakpoint '+addr);if(el.getAttribute('aria-pressed')!==String(value))await click(el);check(el.getAttribute('aria-pressed')===String(value),'breakpoint did not toggle')}
  const out=()=>q('.dbg-console pre')?.textContent || ''
  const rendered=()=>{
    const page=q('main')
    return [document.title,page.textContent,...[...page.querySelectorAll('[aria-label],[title],[alt]')].flatMap(node=>['aria-label','title','alt'].map(a=>node.getAttribute(a)||''))].join('\n')
  }
  const checkEnglishUI=()=>check(!/\p{Script=Han}/u.test(rendered()),'Chinese in rendered text, page title or accessibility attributes')
  await until(()=>here()===pcs[4],'initial frame does not stop at write syscall')
  check(rows().length===pcs.length,'instruction count')
  check(out()===''&&q('.dbg-status-pill')?.textContent.includes('STOPPED'),'initial stdout/status')
  checkEnglishUI()
  for(const label of ['Disassembly','Registers','Output','Stack'])check(q('section[aria-label="'+label+'"]'),'missing pane '+label)
  for(const [name,cmd,label] of [['step','Step','Step (S)'],['continue','Continue','Continue (C)'],['restart','Restart','Restart (R)']]){
    const el=q('.dbg-action-'+name)
    check(el.textContent.trim()===cmd && el.getAttribute('aria-label')===label && el.title===label,'command or accessible name: '+cmd)
  }
  check(!q('.dbg-mode') && !q('.dbg-frame'),'mode or frame count present')
  const firstLine=stdout.trim().split('\n')[0],firstName=firstLine.split(' / ')[0]
  check(!q('.dbg').textContent.includes(firstName) && !rendered().includes(firstLine),'initial content reveals stdout')
  check(q('.dbg-console').textContent.trim()==='' && q('.dbg-cursor'),'waiting output contains text')
  const peek=q('.dbg-peek')
  check(peek && peek.closest('.dbg-reg').querySelector('b').textContent.toLowerCase()==='x1' && peek.getAttribute('aria-expanded')==='false','x1 pointer should start closed')
  await click(peek)
  check(peek.getAttribute('aria-expanded')==='true' && q('.dbg-pointer-data')?.textContent.includes(firstLine),'x1 did not reveal the string from the ELF')
  check(out()==='' && here()===pcs[4],'reading memory wrote stdout or changed PC')
  checkEnglishUI()
  await click(peek)
  check(peek.getAttribute('aria-expanded')==='false' && !q('.dbg-pointer-data'),'x1 memory did not close')
  check(/svc/i.test(q('.dbg-ins[aria-current="step"] .dbg-instruction').textContent),'initial instruction')
  const bytesButton=q('.dbg-disasm .dbg-plain')
  await click(bytesButton)
  check(q('.dbg-machine')&&q('.dbg-machine').textContent.replace(/\s/g,'').toLowerCase()===bytes[0].toLowerCase(),'machine bytes')
  await click(bytesButton)
  const regButton=q('.dbg-regs .dbg-plain')
  const compact=document.querySelectorAll('.dbg-reg').length
  await click(regButton);check(document.querySelectorAll('.dbg-reg').length>compact,'expand registers');await click(regButton)
  await action('step');await until(()=>here()===pcs[5]&&out()===stdout,'si must produce captured stdout and move pc')
  checkEnglishUI()
  check(q('.dbg-reg[data-changed]'),'changed register not highlighted')
  await action('restart');await until(()=>here()===pcs[0]&&out()==='','restart did not reset stdout / pc')
  check(!q('.dbg-peek'),'x1 should not dereference an unset pointer')
  for (const el of [...document.querySelectorAll('.dbg-bp[aria-pressed="true"]')])await click(el)
  await setBP(pcs[2],true);await action('continue')
  await until(()=>here()===pcs[2]&&out()==='','continue did not stop at selected address')
  await setBP(pcs[2],false)
  const desk=q('.dbg-ins').closest('[tabindex="0"]')
  check(desk,'keyboard focus on debugger');desk.focus()
  desk.dispatchEvent(new KeyboardEvent('keydown',{key:'s',bubbles:true}))
  await until(()=>here()===pcs[3],'keyboard S')
  await action('continue');await until(()=>q('.dbg-status-pill')?.textContent.includes('EXITED'),'continue after last breakpoint must exit')
  checkEnglishUI()
  check(!here()&&out()===stdout,'exit PC or stdout');check(q('.dbg-action-step').disabled&&q('.dbg-action-continue').disabled,'ended controls')
  await action('restart');await until(()=>here()===pcs[0]&&out()==='','restart after exit')
  return {startsAt:pcs[4],inspectedX1:true,frames:pcs.length,stdoutBytes:new TextEncoder().encode(stdout).length}
}

if(process.env.ZM_QA_DRIVER==='chromium') {
  let chromium;try {({chromium}=resolve('playwright'))} catch {({chromium}=resolve('playwright-core'))}
  const browser=await chromium.launch({headless:true,...(process.env.ZM_BROWSER_BIN?{executablePath:process.env.ZM_BROWSER_BIN}:{})})
  try{
    for(const [name,width,height] of sizes){
      const ctx=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,reducedMotion:'reduce',offline:true})
      const page=await ctx.newPage(),errors=[],net=[]
      page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(/^https?:/.test(r.url()))net.push(r.url())})
      await page.goto(pathToFileURL(file).href)
      await page.locator('.dbg-ins[aria-current="step"]').waitFor()
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,'horizontal overflow at '+width)
      await mkdir(path.join(root,'dist'),{recursive:true})
      await page.screenshot({path:path.join(root,'dist','debug-'+name+'.png'),fullPage:true})
      console.log(name,await page.evaluate(exercise,expected));assert.deepEqual(errors,[]);assert.deepEqual(net,[])
      await ctx.close()
    }
  } finally {await browser.close()}
} else {
  const {JSDOM,VirtualConsole}=resolve('jsdom')
  for(const [name,width,height] of sizes){
    const consoleEvents=new VirtualConsole(),errors=[],net=[]
    consoleEvents.on('jsdomError',e=>{if(!/parse CSS stylesheet/i.test(e.message))errors.push(e.message)})
    const dom=new JSDOM(html,{url:pathToFileURL(file).href,runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:consoleEvents}),w=dom.window
    Object.assign(w,{innerWidth:width,innerHeight:height,fetch:async url=>{net.push(String(url));throw Error('unexpected external request')},TextEncoder,TextDecoder,structuredClone,matchMedia:q=>({matches:q.includes('reduced-motion'),addEventListener(){},removeEventListener(){}})})
    w.HTMLElement.prototype.scrollIntoView=()=>{};w.scrollTo=()=>{}
    try{for(const [,,s] of scripts)w.eval(s);const result=await w.eval('('+exercise.toString()+')')(expected);console.log(name,result);assert.deepEqual(errors,[]);assert.deepEqual(net,[])}
    finally {w.close()}
  }
}
