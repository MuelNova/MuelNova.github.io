// Run with `node tests/debug-hosted.mjs` in a checkout with esbuild and jsdom.
// ZM_NODE_MODULES and ZM_TEST_MODULES can point to existing installations.
// This is the hosted route, not the offline export. The only substituted module
// is the browser SDK. The UI, asset loader, observer stream parser, session
// management and navigation all run as shipped. This does not boot real Linux.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const modules = path.resolve(process.env.ZM_NODE_MODULES || path.join(root, 'node_modules'))
const from = modules => createRequire(path.resolve(modules, '../package.json'))
const esbuild = from(modules)('esbuild')
const { JSDOM, VirtualConsole } = from(process.env.ZM_TEST_MODULES || modules)('jsdom')
const [nova, observer, traceSource] = await Promise.all(['nova', 'nova-observer', 'nova-trace.json'].map(name => readFile(path.join(root, 'public/lab', name))))
// Use the fixed specimen's instruction addresses to produce valid wire frames.
// Runtime values are different on purpose. The route never receives the JSON.
const trace = JSON.parse(traceSource)
const { outputFiles } = await esbuild.build({
  stdin: {contents: `import {createRoot} from 'react-dom/client'; import {BrowserRouter,Routes,Route} from 'react-router';
    import NovaDebugger from '@/pages/NovaDebugger';
    createRoot(document.querySelector('#root')).render(<BrowserRouter><Routes><Route path="/debug" element={<NovaDebugger/>}/><Route path="/" element={<main id="home">Home</main>}/></Routes></BrowserRouter>);`, resolveDir:root,loader:'tsx'},
  bundle:true, write:false, outdir:'bundle', jsx:'automatic', platform:'browser', format:'iife', target:'es2022',
  alias:{'@':path.join(root,'src')}, nodePaths:[modules], define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'controlled-browser-sdk',setup(build){
    build.onLoad({filter:/[/\\]debugger[/\\]live\.ts$/},async args=>{
      const code=await readFile(args.path,'utf8')
      // jsdom cannot load an ESM SDK URL. Replace only that import and leave
      // getLiveAvailability, asset fetches and openLiveDebugger fully intact.
      const source='import(/* @vite-ignore */ url)'
      assert.equal(code.split(source).length,2,'SDK import boundary moved')
      return {contents:code.replace(source,'globalThis.__importLinuxSDK(url)'),loader:'ts',resolveDir:path.dirname(args.path)}
    })
  }}],
})
const js=outputFiles.find(f=>f.path.endsWith('.js')).text
const sleep = ms => new Promise(r=>setTimeout(r,ms))
const deferred = () => { let resolve; const promise=new Promise(r=>{resolve=r}); return {promise,resolve} }
const text = new TextEncoder()

function guest(id,holdFrame,breakFrame) {
  const sp='0x'+(0x7fff001000+id*0x100).toString(16)
  const stackValue='0x'+(0xdead0010+id).toString(16)
  const stdout='SDK session '+id+' wrote its own stdout.\n'
  const run={id,sp,stackValue,stdout,commands:0,stops:0,atGate:false,gate:deferred(),prepared:false,launched:false}
  const frames=trace.frames.map((f,i)=>({...f,registers:{...f.registers,sp},stack:f.stack.map((s,i)=>({...s,address:'0x'+(Number(sp)+8*i).toString(16),value:i===0?stackValue:s.value})),stdout:i<5?'':stdout}))
  let pipe
  const childDone=deferred()
  const send=async i=>{
    if(i===holdFrame){run.atGate=true;await run.gate.promise}
    if(run.stops)return
    const reply=i===breakFrame?{error:'Fixture observer disconnect'}:i===frames.length?{exited:true,exitCode:0,stdout}:{frame:frames[i]}
    const line=text.encode(JSON.stringify(reply)+'\n')
    pipe.enqueue(line.subarray(0,11));pipe.enqueue(line.subarray(11))
    if(i===frames.length){pipe.close();childDone.resolve({type:'exit',code:0})}
  }
  const child={
    stdout:new ReadableStream({start(c){pipe=c}}),stderr:new ReadableStream({start(c){c.close()}}),ended:childDone.promise,
    stdin:new WritableStream({async write(chunk){assert.deepEqual([...chunk],[115]);await send(++run.commands)}}),
  }
  const vm={
    async exec(cmd,args){assert.equal(cmd,'sh');assert.match(args[1],/chmod/);run.prepared=true;return {exitCode:0,stderr:''}},
    async spawn(cmd,_args,options){assert.equal(cmd,'/tmp/nova-observer');assert.equal(options.pty,false);run.launched=true;void send(0);return child},
    stop(){run.stops++;run.gate.resolve();childDone.resolve({type:'exit',code:0})},
  }
  return {vm,run}
}

function mount(t, cfg={}) {
  const requests=[], unexpected=[], imports=[], kernels=[],errors=[]
  const options={supported:true,available:true,sdkSupported:true,...cfg}
  const consoleEvents=new VirtualConsole()
  consoleEvents.on('jsdomError',e=>errors.push(e.message))
  const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {url:'https://zm.test/debug',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:consoleEvents})
  const w=dom.window,d=w.document
  if(options.supported)Object.defineProperty(w.WebAssembly,'Suspending',{configurable:true,value:class {}})
  else if('Suspending' in w.WebAssembly) delete w.WebAssembly.Suspending
  Object.assign(w,{TextEncoder,TextDecoder,Response,ReadableStream,WritableStream,structuredClone,scrollTo(){},
    async fetch(url,init){
      const u=new URL(String(url),w.location.href);requests.push(u.pathname)
      if(init?.signal?.aborted)throw init.signal.reason
      if(u.origin===w.location.origin){
        if(u.pathname==='/lab/runtime/state.json')return Response.json({available:options.available})
        if(u.pathname==='/lab/nova')return new Response(nova)
        if(u.pathname==='/lab/nova-observer')return new Response(observer)
      }
      unexpected.push(u.href);throw Error('Unexpected URL '+u.href)
    },
    async __importLinuxSDK(url){
      assert.equal(url,'/lab/runtime/web.mjs');imports.push(url)
      return {
        async checkSupport(){return {ok:options.sdkSupported,problems:options.sdkSupported?[]:['This device cannot run the SDK.']}},
        async createKernel(config){
          assert.ok(Buffer.from(config.mounts['/assets'].nova).equals(nova));assert.ok(Buffer.from(config.mounts['/assets'].observer).equals(observer));
          const {vm,run}=guest(kernels.length+1,options.holdFrame,options.breakFrame);kernels.push(run);return vm
        },
      }
    },
  })
  w.HTMLElement.prototype.scrollIntoView=()=>{}
  const q=s=>d.querySelector(s), buttons=()=>[...d.querySelectorAll('button')]
  const until=async (predicate,what)=>{for(let i=0;i<150;i++){if(predicate())return;await sleep(10)}throw Error(what+'; current page: '+d.querySelector('#root').textContent.slice(0,450))}
  const desk=()=>q('.dbg'), out=()=>q('.dbg-console pre')?.textContent||'', pc=()=>q('.dbg-ins[aria-current="step"] .dbg-bp')?.textContent?.trim()
  const leave=async()=>{q('a[href="/"]').click();await until(()=>q('#home'),'navigation to home')}
  const press=label=>{const button=buttons().find(b=>b.textContent.trim().toLowerCase()===label.toLowerCase());assert.ok(button&&!button.disabled,'button '+label);button.click()}
  t.after(()=>{dom.window.close();assert.deepEqual(errors,[],'uncaught page errors');assert.deepEqual(unexpected,[],'downloaded a trace, offline document or external asset')})
  w.eval(js)
  return {d,q,until,leave,press,desk,out,pc,options,imports,kernels,requests}
}

test('hosted /debug opens the SDK directly, waits for the live stop, then renders only observer values',async t=>{
  const h=mount(t,{holdFrame:4})
  await h.until(()=>h.kernels[0]?.atGate,'observer not reached automatically')
  const first=h.kernels[0]
  assert.equal(h.desk(),null);assert.equal(h.out(),'');assert.match(h.q('[role="status"]').textContent,/starting unkernel/i);assert.equal(first.commands,4)
  first.gate.resolve();await h.until(()=>h.pc()===trace.frames[4].pc,'initial stop before write')
  assert.ok(h.q('.dbg-regs').textContent.includes(first.sp));assert.ok(h.q('.dbg-stack').textContent.includes(first.stackValue));assert.equal(h.out(),'')
  h.press('Step');await h.until(()=>h.out()===first.stdout && h.pc()===trace.frames[5].pc,'live output and PC after si');assert.equal(first.commands,5)
  h.options.holdFrame=undefined;h.press('Restart');await h.until(()=>h.kernels.length===2 && h.pc()===trace.frames[0].pc,'restart at entry')
  assert.equal(first.stops,1);const second=h.kernels[1];assert.equal(second.commands,0);assert.equal(h.out(),'');assert.ok(h.q('.dbg-regs').textContent.includes(second.sp))
  const selected=[...h.d.querySelectorAll('.dbg-bp')].find(b=>b.textContent.trim()===trace.frames[2].pc)
  selected.click();await h.until(()=>selected.getAttribute('aria-pressed')==='true','set a breakpoint');h.press('Continue');await h.until(()=>h.pc()===trace.frames[2].pc,'continue to selected breakpoint');assert.equal(second.commands,2)
  h.press('Continue');await h.until(()=>h.pc()===trace.frames[4].pc,'continue to write breakpoint');assert.equal(second.commands,4)
  h.press('Continue');await h.until(()=>h.q('.dbg-status-pill')?.textContent==='EXITED','continue exits');assert.equal(second.commands,8);assert.equal(second.stops,1);assert.equal(h.out(),second.stdout)
  await h.leave();assert.equal(second.stops,1)
})

test('unsupported browser has no recorded fallback, guest or SDK import',async t=>{
  const h=mount(t,{supported:false});await h.until(()=>h.q('[role="alert"]'),'unsupported browser status')
  assert.match(h.q('[role="alert"]').textContent,/browser|WebAssembly|JSPI/i);assert.equal(h.desk(),null);assert.equal(h.kernels.length,0);assert.equal(h.imports.length,0)
})

test('an SDK that declines this device reports its own failure without creating a VM',async t=>{
  const h=mount(t,{sdkSupported:false});await h.until(()=>h.q('[role="alert"]'),'SDK support check error')
  assert.match(h.q('[role="alert"]').textContent,/cannot run the SDK/);assert.equal(h.kernels.length,0);assert.equal(h.imports.length,1);assert.equal(h.desk(),null)
})

test('runtime unavailable shows a retry which can establish and close a live session',async t=>{
  const h=mount(t,{available:false});await h.until(()=>h.q('[role="alert"]'),'missing runtime status')
  assert.match(h.q('[role="alert"]').textContent,/runtime|not (available|installed)/i);assert.equal(h.desk(),null);assert.equal(h.imports.length,0)
  h.options.available=true;h.press('Try again');await h.until(()=>h.pc()===trace.frames[4].pc,'retry must start Linux')
  assert.equal(h.kernels.length,1);await h.leave();assert.equal(h.kernels[0].stops,1)
})

test('leaving the route during startup aborts the guest before it can display a frame',async t=>{
  const h=mount(t,{holdFrame:4});await h.until(()=>h.kernels[0]?.atGate,'observer did not start');assert.equal(h.desk(),null)
  await h.leave();await h.until(()=>h.kernels[0].stops===1,'pending guest leaked');h.kernels[0].gate.resolve();await sleep(20);assert.equal(h.desk(),null);assert.ok(h.q('#home'))
})

test('observer failure closes the guest, clears the debugger and can be retried',async t=>{
  const h=mount(t,{breakFrame:5});await h.until(()=>h.pc()===trace.frames[4].pc,'initial live stop')
  h.press('Step');await h.until(()=>h.q('[role="alert"]'),'observer error not shown');assert.equal(h.desk(),null);assert.equal(h.kernels[0].stops,1)
  h.options.breakFrame=undefined;h.press('Try again');await h.until(()=>h.kernels.length===2&&h.pc()===trace.frames[4].pc,'new guest after observer error')
  h.press('Step');await h.until(()=>h.out()===h.kernels[1].stdout,'retry output from new guest');await h.leave();assert.equal(h.kernels[1].stops,1)
})
