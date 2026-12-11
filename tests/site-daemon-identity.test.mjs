import assert from 'node:assert/strict'
import test from 'node:test'
import {sitePaths,siteSetupCommands} from '../src/homeboot/sitePaths.ts'
import {startSiteDaemon} from '../src/homeboot/siteDaemon.ts'
import {SITE_FRAME_BYTES} from '../src/homeboot/siteFrame.ts'

test('replacing the PID invalidates the previously displayed frame until the new process writes one',async()=>{
  const events=[],published=[]
  let mount,stops=0
  function frame(b){
    const f=mount.open('/frame',{write:true})
    f.write(0,new Uint8Array(SITE_FRAME_BYTES).fill(b))
    f.close()
  }
  const vm={stop(){stops++},async exec(){return {exitCode:0,stdout:'',stderr:''}},async spawn(){
    frame(0x31);return {pid:8,ended:new Promise(()=>{})}
  }}
  const sdk={async checkSupport(){return {ok:true,problems:[]}},async createKernel(opts){mount=opts.mounts['/display'].fs;return vm}}
  const d=await startSiteDaemon(new AbortController().signal,hex=>events.push(hex),async()=>({sdk,source:'',elf:new Uint8Array()}))
  try{
    d.subscribe(hex=>published.push(hex))
    d.setPid(8)
    assert.equal(events.length,1,'ordinary attach should keep the published frame')
    d.setPid(9)
    assert.equal(events.at(-1),'')
    assert.equal(d.frameHex,'')
    assert.equal(published.length,0,'invalidation is not a generated guest frame')
    frame(0x32)
    assert.equal(d.frameHex,'32'.repeat(SITE_FRAME_BYTES))
    assert.equal(events.at(-1),d.frameHex)
    assert.equal(published.at(-1),d.frameHex)
  }finally{d.close()}
  assert.equal(stops,1)
})

test('fresh site stages the mounted ELF and source in the web root and only creates a runtime FIFO',async()=>{
  const original=new Uint8Array([0x7f,69,76,70]),src='void draw_page(void);'
  const calls=[]
  const vm={stop(){},async exec(file,args){calls.push([file,...args]);return {exitCode:0,stdout:'',stderr:''}},
    async spawn(file,args,opts){calls.push([file,args,opts]);throw Error('stop after spawn')}}
  const sdk={async checkSupport(){return {ok:true,problems:[]}},async createKernel({mounts}){
    const assets=mounts['/assets']
    assert.deepEqual(assets['zm.md'],original)
    assert.equal(new TextDecoder().decode(assets['zm.c']),src)
    assert.ok(assets['mi-console.py'].byteLength&&assets['pwndbg-bootstrap.py'].byteLength)
    assert.ok(mounts['/display'].fs)
    return vm
  }}
  const plan=['mkdir -p /var/www /run/zm.md','cp /assets/zm.md /var/www/zm.md',
    'cp /assets/zm.c /var/www/zm.c','chmod 755 /var/www/zm.md','mkfifo /run/zm.md/events']
  assert.deepEqual(siteSetupCommands(),plan)
  for(const file of sitePaths.sessionFiles)assert.ok(file.startsWith(sitePaths.run+'/'))
  await assert.rejects(startSiteDaemon(new AbortController().signal,()=>{},async()=>({sdk,elf:original,source:src})),/stop after spawn/)
  assert.deepEqual(calls,[['sh','-ec',plan.join('; ')],['/var/www/zm.md',[],{pty:false}]])
})

async function runningSite(mount){
  let display
  const vm={stop(){},mount,async exec(){return {exitCode:0,stdout:'',stderr:''}},async spawn(){
    const f=display.open('/frame',{write:true})
    f.write(0,new Uint8Array(SITE_FRAME_BYTES));f.close()
    return {pid:8,ended:new Promise(()=>{})}
  }}
  const sdk={async checkSupport(){return {ok:true,problems:[]}},async createKernel(opts){display=opts.mounts['/display'].fs;return vm}}
  return startSiteDaemon(new AbortController().signal,()=>{},async()=>({sdk,source:'',elf:new Uint8Array()}))
}

test('reopening during asset preparation joins one transfer at its current byte count',async()=>{
  const site=await runningSite()
  try{
    const gate=Promise.withResolvers(),old=[],next=[]
    let emit,calls=0
    const loader=(_signal,report)=>{calls++;emit=report;return gate.promise}
    const first=site.getAssets(loader,e=>old.push(e.loadedBytes))
    emit({stage:'download',loadedBytes:30,totalBytes:90})
    const second=site.getAssets(loader,e=>next.push(e.loadedBytes))
    assert.deepEqual(next,[30])
    emit({stage:'download',loadedBytes:90,totalBytes:90})
    gate.resolve({})
    assert.equal(await first,await second)
    assert.deepEqual(old,[30]);assert.deepEqual(next,[30,90]);assert.equal(calls,1)
  }finally{site.close()}
})

test('a streaming mount forwards download progress after open and is replaced on failure',async()=>{
  const mounted=[],unmounted=[]
  const finishUnmount=Promise.withResolvers()
  const site=await runningSite(async(_path,fs)=>{
    mounted.push(fs)
    return {async unmount(){unmounted.push(fs);await finishUnmount.promise}}
  })
  try{
    const gate=Promise.withResolvers(),old=[],recent=[]
    const first={variant:'indexed',runtimeFs:{},startupReady:gate.promise}
    const next={variant:'indexed',runtimeFs:{}}
    let report,loads=0
    const loader=async(_signal,notify)=>{report=notify;return ++loads===1?first:next}
    await site.getAssets(loader,e=>old.push(e.loadedBytes))
    await site.attachRuntime(first)
    report({stage:'download',loadedBytes:3,totalBytes:9})
    assert.equal(await site.getAssets(loader,e=>recent.push(e.loadedBytes)),first)
    report({stage:'download',loadedBytes:6,totalBytes:9})
    assert.deepEqual(old,[3]);assert.deepEqual(recent,[3,6])
    gate.reject(Error('damaged runtime'))
    await assert.rejects(gate.promise,/damaged runtime/)
    assert.equal(await site.getAssets(loader),next)
    const retried=site.attachRuntime(next)
    await new Promise(r=>setImmediate(r))
    assert.deepEqual(unmounted,[first.runtimeFs])
    assert.deepEqual(mounted,[first.runtimeFs])
    finishUnmount.resolve();await retried
    assert.deepEqual(mounted,[first.runtimeFs,next.runtimeFs])
    await assert.rejects(site.attachRuntime(first),/damaged runtime/)
    await site.attachRuntime(next)
    assert.equal(mounted.length,2)
  }finally{finishUnmount.resolve();site.close()}
})
