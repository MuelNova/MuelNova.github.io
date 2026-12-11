import test from 'node:test'
import assert from 'node:assert/strict'
import { openRemixShell } from '../src/remix/shell.ts'
const phase='/site/sky/phase.txt', subtitle='/site/hero/subtitle.txt'
function host(){
  const files={[phase]:'night',[subtitle]:'Original'}
  const api={files,readOnly:{'/nova/cv.md':'Nova\n','/nova/projects/Workbench.md':'Workbench\n'},write(p,v){if(p===phase&&!['dawn','night','midnight'].includes(v.trim()))throw Error('bad phase');files[p]=v}}
  return {api,files}
}

test('live-shell adapter seeds guest files, syncs in both directions and cleans up',async()=>{
  const {api,files}=host(),controller=new AbortController(),log=[],notices=[],procs=[],mount={}
  let watcher,memory,stops=0,input='',kernelOptions
  class MemoryFs {
    constructor(){memory=this}
    readText(p){return mount['/site'+p]}
    onChange(cb){watcher=cb}
  }
  const tty={write:async s=>{input+=s},ended:new Promise(()=>{}), output:new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('Linux PTY ready\n'))}})}
  const vm={async exec(bin,args,opts){
    if(bin==='sh' && typeof opts?.input==='string'){const path=args.at(-1);mount[path]=opts.input;watcher?.({path:path.slice(5)})}
    return {stdout:bin==='sh'&&args[1].includes('/proc')?'42 sleep\n':'',stderr:'',exitCode:0}
  },async spawn(bin,args,opts){assert.equal(bin,'sh');assert.match(args.at(-1),/exec sh -i/);assert.equal(opts.cwd,'/site');return tty},stop(){stops++}}
  const sdk={async createKernel(o){kernelOptions=o;return vm},checkSupport:async()=>({ok:true,problems:[]}),MemoryFs}
  const session=await openRemixShell({current:()=>api,text:t=>log.push(t),notice:s=>notices.push(s),processes:v=>procs.push(v),ended(){throw Error('unexpected exit')}},controller.signal,async()=>sdk)
  try{
    assert.equal(kernelOptions.mounts['/site'],memory)
    assert.equal(kernelOptions.mounts['/nova']['cv.md'],'Nova\n')
    assert.equal(mount[phase],'night')
    assert.equal(kernelOptions.net,undefined)
    assert.ok(procs.some(s=>s[0]?.pid===42))
    assert.deepEqual(log,['Linux PTY ready\n'])
    assert.equal(kernelOptions.commands,undefined)
    const lines=['pwd\n','card serve\n','echo "$HOME"\n','\n','\u0003']
    for(const line of lines)await session.write(line)
    assert.equal(input,lines.join(''))
    assert.deepEqual(log,['Linux PTY ready\n'])
    files[subtitle]='from editor';await session.sync(files);assert.equal(mount[subtitle],'from editor')
    mount[phase]='dawn';watcher({path:'/sky/phase.txt'})
    await new Promise(r=>setTimeout(r,120));assert.equal(files[phase],'dawn')
    mount[phase]='bad';watcher({path:'/sky/phase.txt'})
    await new Promise(r=>setTimeout(r,120));assert.equal(files[phase],'dawn');assert.equal(mount[phase],'dawn');assert.match(notices.join(''),/bad phase/)
  }finally{controller.abort();session.close()}
  assert.equal(stops,1);assert.deepEqual(procs.at(-1),[])
})
test('cancelled, failed, and late boots never start a live terminal',async()=>{
  const {api}=host(), hooks={current:()=>api,text(){},notice(){},processes(){},ended(){}}
  await assert.rejects(openRemixShell(hooks,AbortSignal.abort(),()=>{throw Error('not reached')}),{name:'AbortError'})
  await assert.rejects(openRemixShell(hooks,new AbortController().signal,async()=>{throw Error('missing SDK')}),/missing SDK/)
  let resolve, stop=0
  const ctrl=new AbortController()
  const pending=openRemixShell(hooks,ctrl.signal,async()=>({checkSupport:async()=>({ok:true,problems:[]}),MemoryFs:class{},createKernel:()=>new Promise(r=>{resolve=r})}))
  await new Promise(r=>setTimeout(r,1));ctrl.abort()
  await assert.rejects(pending,/取消/);resolve({stop(){stop++}});await new Promise(r=>setTimeout(r,1));assert.equal(stop,1)
})
let realSdk
try { realSdk=await import('unkernel/node') }
catch(e){if(e?.code!=='ERR_MODULE_NOT_FOUND'||!e.message.includes("Cannot find package 'unkernel'")||process.env.REQUIRE_KERNEL==='1'||process.env.npm_lifecycle_event==='test:linux:required')throw e}
test('official unkernel guest shares live files with an interactive PTY and reports real process stars',{skip:!realSdk,timeout:30000},async()=>{
 const {api,files}=host(),ctrl=new AbortController(),stars=[],transcript=[]
 let vm
 const waitFor=async(fn)=>{for(let i=0;i<65;i++){if(fn())return;await new Promise(r=>setTimeout(r,100))}throw Error('guest update timeout: '+transcript.join('').slice(-600))}
 try{
   vm=await openRemixShell({current:()=>api,text:s=>transcript.push(s),notice:s=>transcript.push(s),processes:p=>stars.push(p),ended(){}},ctrl.signal,async()=>({...realSdk,novaElf:new Uint8Array(await (await import('node:fs/promises')).readFile(new URL('../public/lab/nova',import.meta.url)))}))
   await vm.write('nova\n');await waitFor(()=>transcript.join('').includes('Muel Nova / Miao Zhao'))
   await vm.write("printf 'dawn' > /site/sky/phase.txt\n")
   await waitFor(()=>files[phase]==='dawn')
   files[subtitle]='host-marker-371';await vm.sync(files)
   await vm.write('cat /site/hero/subtitle.txt; echo\n')
   await waitFor(()=>transcript.join('').includes('host-marker-371'))
   await vm.write('sleep 12 &\n')
   await waitFor(()=>stars.some(x=>x.some(p=>p.name==='sleep'&&p.pid>1)))
   await vm.write('kill "$!"\n')
   await waitFor(()=>stars.length>1&&stars.at(-1).length===0)
 }finally{ctrl.abort();vm?.close()}
})
