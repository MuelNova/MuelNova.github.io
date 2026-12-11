// Drives the real homepage DOM against the shipped ELF running under QEMU.
// The SDK import is replaced only in this test. Requires a disposable guest
// volume containing the built check_linux_arm64.go as /init and /home-boot.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
import {createInterface} from 'node:readline'

const root=fileURLToPath(new URL('../',import.meta.url))
const modules=path.resolve(process.env.ZM_NODE_MODULES||path.join(root,'node_modules'))
const from=p=>createRequire(path.resolve(p,'../package.json'))
const esbuild=from(modules)('esbuild')
const {JSDOM,VirtualConsole}=from(process.env.ZM_TEST_MODULES||modules)('jsdom')
const kernel=process.env.ZM_QEMU_KERNEL, volume=process.env.ZM_QEMU_ROOT
if(!kernel||!volume)throw Error('Set ZM_QEMU_KERNEL and ZM_QEMU_ROOT.')
const slug='/lab/home-boot', elf=await readFile(path.join(root,'public',slug))
assert.ok(elf.equals(await readFile(path.join(volume,'home-boot'))))
const {outputFiles}=await esbuild.build({
  entryPoints:[path.join(root,'src/main.tsx')],bundle:true,write:false,outdir:'bundle',jsx:'automatic',platform:'browser',format:'iife',target:'es2022',
  alias:{'@':path.join(root,'src')},nodePaths:[modules],loader:{'.woff2':'empty'},
  define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'dom-harness',setup(b){
    b.onResolve({filter:/\?raw$/},args=>({path:path.resolve(args.resolveDir,args.path.slice(0,-4)),namespace:'raw'}))
    b.onLoad({filter:/.*/,namespace:'raw'},async({path})=>({contents:await readFile(path,'utf8'),loader:'text'}))
    b.onLoad({filter:/\.css$/},()=>({contents:'',loader:'js'}))
    b.onLoad({filter:/[/\\]homeboot[/\\]session\.ts$/},async args=>{
      const code=await readFile(args.path,'utf8'), needle='import(/* @vite-ignore */ url)'
      assert.equal(code.split(needle).length,2)
      return {contents:code.replace(needle,'globalThis.__qemuSDK(url)'),loader:'ts',resolveDir:path.dirname(args.path)}
    })
  }}],
})
const errors=[], requests=[], children=new Set(), logs=[]
const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e.message))
const dom=new JSDOM('<html><body><div id="root"></div></body></html>',{url:'https://zm.example/',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:vc})
const w=dom.window,d=w.document
let available=true
Object.assign(w,{TextEncoder,TextDecoder,AbortController,AbortSignal,Response,ReadableStream,WritableStream,structuredClone,scrollTo(){},
  matchMedia:q=>({matches:q.includes('prefers-reduced-motion'),addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}}),
  IntersectionObserver:class{observe(){}unobserve(){}disconnect(){}},ResizeObserver:class{observe(){}disconnect(){}},
  async fetch(url){requests.push(String(url));if(url.endsWith('state.json'))return Response.json({available});if(url===slug)return new Response(elf);throw Error('Unexpected fetch '+url)},
})
w.HTMLElement.prototype.scrollIntoView=()=>{}
w.HTMLElement.prototype.animate=()=>({finished:Promise.resolve(),cancel(){}})
w.WebAssembly.Suspending=class{}
w.__qemuSDK=async()=>({checkSupport:async()=>({ok:true}),async createKernel(options){
  assert.deepEqual(Buffer.from(options.mounts['/assets']['home-boot']),elf)
  let q
  return {async exec(cmd){assert.equal(cmd,'sh');return {exitCode:0}},async spawn(cmd){
    assert.equal(cmd,'/tmp/home-boot')
    q=spawn('qemu-system-aarch64',['-machine','virt','-accel','tcg','-cpu','max','-m','384','-kernel',kernel,
      '-drive','file=fat:ro:'+volume+',format=raw,if=none,id=root,readonly=on','-device','virtio-blk-pci,drive=root','-append',
      'console=ttyAMA0 root=/dev/vda1 ro rootfstype=vfat init=/init panic=-1 quiet -- bridge','-display','none','-monitor','none','-serial','stdio','-nic','none','-no-reboot'])
    children.add(q);const proc=q;let output,exitcode
    const ended=new Promise(resolve=>{q.on('close',()=>{children.delete(proc);if(exitcode===undefined)resolve({type:'exit',code:1})})
      createInterface({input:q.stdout}).on('line',line=>{
        logs.push(line)
        if(/^[BMD][012] /.test(line))output.enqueue(new TextEncoder().encode(line+'\n'))
        if(line.startsWith('HOME_EXIT ')){exitcode=Number(line.slice(10));resolve({type:'exit',code:exitcode})}
      })
    })
    return {stdout:new ReadableStream({start(c){output=c}}),stderr:new ReadableStream({start(c){c.close()}}),ended,
      stdin:new WritableStream({write(bytes){proc.stdin.write(bytes)}})}
  },stop(){q?.kill()}}
}})
const wait=ms=>new Promise(r=>setTimeout(r,ms))
const until=async f=>{for(let i=0;i<320;i++){if(f())return;await wait(25)}throw Error('Timeout '+f+' '+d.querySelector('.boot-panel')?.textContent+' '+errors+' '+logs.slice(-12))}
const one=s=>d.querySelector(s), btn=name=>[...d.querySelectorAll('.boot-panel button')].find(b=>b.textContent===name&&!b.disabled)
const click=async name=>{await until(()=>btn(name));btn(name).click();await wait(20)}
const edit=(el,val)=>{Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value').set.call(el,val);el.dispatchEvent(new w.Event('input',{bubbles:true}));el.dispatchEvent(new w.Event('change',{bubbles:true}))}
try{
  w.eval(outputFiles.find(f=>f.path.endsWith('.js')).text)
  await until(()=>one('.sky-lab-link'));assert.equal(requests.filter(p=>p.startsWith('/lab/')).length,0)
  assert.equal(one('h1').getAttribute('aria-label'),'Muel Nova')
  const url=w.location.href, history=w.history.length
  one('.sky-lab-link').click();await until(()=>one('#boot-value'))
  assert.equal(one('#sky h1'),null);assert.equal(one('main'),null)
  assert.equal(one('#boot-value').value,'Muel Nova')
  const byte=one('.boot-row input');edit(byte,'52');await until(()=>one('#boot-value').value==='Ruel Nova')
  await click('Write');await until(()=>btn('Read'));await click('Read')
  edit(one('#boot-value'),'Hello, sky');await click('Step')
  await until(()=>one('h1')?.getAttribute('aria-label')==='Hello, sky')
  assert.equal(one('main'),null);assert.equal(d.querySelectorAll('#sky .star-dust').length,0)
  await click('tint');edit(one('#boot-value'),'#2277ee');await click('stars');edit(one('#boot-value'),'11')
  await click('Continue ▸');await until(()=>one('main'))
  assert.equal(one('h1').getAttribute('aria-label'),'Hello, sky')
  assert.equal(d.querySelectorAll('#sky .star-dust').length,11)
  assert.equal(one('#sky .star-dust').style.background,'rgb(34, 119, 238)')
  assert.equal(one('.boot-panel'),null);await until(()=>d.activeElement===one('.sky-lab-link'))
  one('.elf-lab-link').click();await until(()=>one('#boot-value'))
  assert.equal(one('#boot-value').value,'Muel Nova')
  one('[aria-label="Close debugger"]').click();await until(()=>one('main'));assert.equal(one('h1').getAttribute('aria-label'),'Hello, sky')
  available=false;one('.sky-lab-link').click();await until(()=>one('.boot-error'))
  one('[aria-label="Close debugger"]').click();await until(()=>one('main'))
  assert.equal(w.location.href,url);assert.equal(w.history.length,history);assert.equal(one('h1').getAttribute('aria-label'),'Hello, sky')
  assert.deepEqual(errors,[]);console.log('PASS homepage + real ARM64 ELF: byte and text writes, real readback, step, continue, tint, count, cancel, unchanged URL and lazy boot')
}finally{for(const p of children)p.kill();dom.window.close()}
