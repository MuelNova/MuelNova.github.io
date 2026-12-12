import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import test from 'node:test'
import {gzipSync} from 'node:zlib'
import {loadGdbAssets} from '../src/homeboot/gdbAssets.ts'
import {gdbStartupProfile} from '../src/homeboot/gdbStartupProfile.ts'

test('hosted attach keeps the resident SDK, source and executable without another network check',async t=>{
  const resident={sdk:{},source:'source from boot',elf:Uint8Array.of(127,69,76,70)}
  const calls=[],bytes=gzipSync('test archive')
  const sha256=createHash('sha256').update(bytes).digest('hex'),size=bytes.length
  t.mock.method(globalThis,'fetch',async url=>{
    calls.push(url)
    if(url==='/lab/gdb-runtime/manifest.json')return Response.json({
      version:1,size,sha256,parts:[{file:'part-000.bin',size,sha256}],
    })
    if(url==='/lab/gdb-runtime/part-000.bin')return new Response(bytes)
    throw Error('Unexpected request for a resident asset: '+url)
  })
  const assets=await loadGdbAssets(new AbortController().signal,undefined,resident)
  assert.equal(assets.elf,resident.elf)
  assert.equal(assets.source,resident.source)
  assert.equal(assets.sdk,resident.sdk)
  assert.deepEqual(calls,['/lab/gdb-runtime/manifest.json','/lab/gdb-runtime/part-000.bin'])
})

test('a legacy archive with a bad final hash cannot show verified completion',async t=>{
  const bytes=gzipSync('archive'),size=bytes.length
  const updates=[]
  t.mock.method(globalThis,'fetch',async url=>{
    if(url==='/lab/gdb-runtime/manifest.json')return Response.json({
      version:1,size,sha256:'0'.repeat(64),
      parts:[{file:'part-000.bin',size,sha256:createHash('sha256').update(bytes).digest('hex')}],
    })
    assert.equal(url,'/lab/gdb-runtime/part-000.bin')
    return new Response(bytes)
  })
  await assert.rejects(loadGdbAssets(new AbortController().signal,update=>updates.push(update),resident),/Invalid Pwndbg archive/)
  assert.ok(updates.filter(update=>update.totalBytes).every(update=>update.loadedBytes<update.totalBytes))
})

test('a missing hosted manifest reports the failed asset step', async t => {
  const updates = []
  const resident = {sdk: {}, source: '', elf: new Uint8Array()}
  t.mock.method(globalThis, 'fetch', async () =>
    new Response('<html></html>', {headers: {'Content-Type': 'text/html'}}))
  await assert.rejects(loadGdbAssets(new AbortController().signal, update => updates.push(update), resident),
    /Pwndbg is missing from this build/)
  assert.deepEqual(updates.at(-1), {stage: 'assets', detail: 'Loading the Pwndbg manifest'})
})

const base='/lab/gdb-runtime/',manifestUrl=base+'manifest.json'
const resident={sdk:{},source:'',elf:new Uint8Array()}
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
function gzipFile(text){
  const bytes=gzipSync(text)
  const ref={sha256:digest(bytes),size:bytes.length,rawSize:Buffer.byteLength(text)}
  return {bytes,ref,url:base+'indexed/'+ref.sha256+'.gz.bin'}
}

function hostedFixture(t,{withCatalog=true,knownIndex=true}={}){
  const chunks=['GDB!','late'].map(gzipFile)
  const index=gzipFile(JSON.stringify({
    version:1,chunkSize:4,total:8,interp:'/opt/pwndbg/bin/pwndbg',chunks:chunks.map(c=>c.ref),
    entries:{'/':['d',493],'/bin':['d',493],'/bin/pwndbg':['f',493,0,4],'/late':['f',420,4,4]},
  }))
  // Stand in for the profile shipped with this build. Only /bin/pwndbg is used at startup.
  if(knownIndex){
    const releaseProfile={...gdbStartupProfile}
    Object.assign(gdbStartupProfile,{indexSha256:index.ref.sha256,chunks:[0]})
    t.after(()=>Object.assign(gdbStartupProfile,releaseProfile))
  }
  const bytes=chunks[0].bytes
  const pack={sha256:digest(bytes),size:bytes.length,chunks:[0]}
  const packUrl=base+'indexed/'+pack.sha256+'.pack.bin'
  const manifest={version:1,indexed:{version:1,index:index.ref}}
  if(withCatalog)manifest.startupChunks={version:1,indexSha256:index.ref.sha256,packs:[pack]}
  const served=new Map([index,...chunks].map(f=>[f.url,f.bytes]))
  served.set(packUrl,bytes)
  const calls=[]
  t.mock.method(globalThis,'fetch',async (url,{signal})=>{
    calls.push(url)
    if(url===manifestUrl)return Response.json(manifest)
    const data=served.get(url)
    if(typeof data==='function')return data(signal)
    return data?new Response(data):new Response(null,{status:404})
  })
  const stored=new Map()
  const cache={
    async match(url){return stored.has(url)?new Response(stored.get(url)):undefined},
    async put(url,response){stored.set(url,new Uint8Array(await response.arrayBuffer()))},
  }
  const names=new Set()
  const storage={
    async open(name){names.add(name);return cache},
    async keys(){return [...names]},
    async delete(name){return names.delete(name)},
  }
  const previous=Object.getOwnPropertyDescriptor(globalThis,'caches')
  Object.defineProperty(globalThis,'caches',{configurable:true,value:storage})
  t.after(()=>{if(previous)Object.defineProperty(globalThis,'caches',previous);else delete globalThis.caches})
  function start(report){
    const life=new AbortController()
    t.after(()=>life.abort())
    return loadGdbAssets(life.signal,report,resident)
  }
  return {start,index,chunks,pack,packUrl,calls,served,stored,cache,manifest,total:index.bytes.length+bytes.length}
}

async function readFile(runtime,path){
  const file=runtime.runtimeFs.open(path,{read:true})
  return Buffer.from(await file.read(0,4)).toString()
}

function pinPages(t,f,pages){
  f.manifest.startup=pages
  const key='__ZM_STARTUP_PACKS_SHA256__',previous=Object.getOwnPropertyDescriptor(globalThis,key)
  Object.defineProperty(globalThis,key,{configurable:true,value:digest(JSON.stringify(pages))})
  t.after(()=>{if(previous)Object.defineProperty(globalThis,key,previous);else delete globalThis[key]})
}

// Two separately queued HTTP responses, backed by one larger fallback block.
async function queuedPages(t){
  t.mock.timers.enable({apis:['setTimeout']})
  const f=hostedFixture(t,{knownIndex:false,withCatalog:false})
  const parts=['a'.repeat(32768),'last'],files=parts.map(gzipFile),block=gzipFile(parts.join(''))
  const index=gzipFile(JSON.stringify({
    version:1,chunkSize:65536,total:block.ref.rawSize,interp:'/opt/pwndbg/bin/pwndbg',chunks:[block.ref],
    entries:{'/':['d',493],'/bin':['d',493],'/bin/pwndbg':['f',493,0,4]},
  }))
  f.manifest.indexed.index=index.ref
  f.served.set(index.url,index.bytes)
  f.served.set(block.url,block.bytes)
  pinPages(t,f,{version:1,indexSha256:index.ref.sha256,pageSize:32768,
    packs:files.map((file,i)=>({...file.ref,pages:[i]}))})
  const requests=files.map(file=>{
    const started=Promise.withResolvers()
    f.served.set(file.url,signal=>new Promise((resolve,reject)=>{
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
      started.resolve({signal,finish:()=>resolve(new Response(file.bytes))})
    }))
    return started.promise
  })
  const updates=[],progress=Promise.withResolvers()
  const runtime=await f.start(event=>{
    updates.push(event)
    if(event.loadedBytes>index.ref.size)progress.resolve()
  })
  t.after(()=>runtime.runtimeFs.close())
  const [first,second]=await Promise.all(requests)
  return {first,second,progress:progress.promise,updates,ready:runtime.startupReady,
    recoveryRequests:()=>f.calls.filter(url=>url===block.url).length}
}

test('a queued page gets one extra interval when a sibling is downloading, without fetching fallback blocks',async t=>{
  const f=await queuedPages(t)
  t.mock.timers.tick(45_000)
  f.first.finish()
  await f.progress
  t.mock.timers.tick(35_000)
  assert.equal(f.second.signal.aborted,false)
  f.second.finish()
  await f.ready
  assert.equal(f.recoveryRequests(),0)
  assert.equal(f.updates.at(-1).detail,'Loading Pwndbg startup files')
})

test('a stalled batch still recovers at 60 seconds; a queued page cannot wait beyond 120 seconds',async t=>{
  for(const progressing of [false,true])await t.test(`sibling progressed: ${progressing}`,async t=>{
    const f=await queuedPages(t)
    if(progressing){
      f.first.finish()
      await f.progress
    }
    t.mock.timers.tick(60_000)
    if(progressing)t.mock.timers.tick(60_000)
    assert.equal(f.second.signal.aborted,true)
    await f.ready
    assert.equal(f.recoveryRequests(),1)
    assert.match(f.updates.at(-1).detail,/fallback blocks/)
  })
})

test('hosted page packs use the map pinned by the build and survive a fresh session',async t=>{
  const f=hostedFixture(t)
  const file=gzipFile('GDB!late')
  f.served.set(file.url,file.bytes)
  const pages={version:1,indexSha256:f.index.ref.sha256,pageSize:32768,packs:[{...file.ref,pages:[0]}]}
  pinPages(t,f,pages)

  const events=[],first=await f.start(event=>events.push(event))
  await first.startupReady
  assert.ok(first.hasPreparedStartup&&first.hasStartupPages)
  assert.equal(await readFile(first,'/late'),'late')
  assert.deepEqual(f.calls,[manifestUrl,f.index.url,file.url])
  assert.equal(events.at(-1).loadedBytes,f.index.ref.size+file.ref.size)
  first.runtimeFs.close()
  f.calls.length=0
  const warm=await f.start()
  await warm.startupReady
  assert.deepEqual(f.calls,[manifestUrl])

  f.manifest.startup={...pages,packs:[{...pages.packs[0],pages:[1]}]}
  f.calls.length=0
  const mismatched=await f.start()
  assert.equal(mismatched.hasStartupPages,false)
  assert.deepEqual(f.calls,[manifestUrl,f.packUrl])
})

test('hosted startup streams progress for the selected working set and loads other files on first read',{timeout:5000},async t=>{
  const f=hostedFixture(t)
  const bytes=f.served.get(f.packUrl)
  const halfway=Math.floor(bytes.length/2)
  let controller
  f.served.set(f.packUrl,()=>new Response(new ReadableStream({
    start(stream){controller=stream;stream.enqueue(bytes.subarray(0,halfway))},
  })))
  const partial=Promise.withResolvers(),updates=[]
  let ready=false
  const loading=f.start(update=>{
    if(update.stage!=='download'||update.totalBytes===undefined)return
    updates.push(update)
    if(update.loadedBytes===f.index.ref.size+halfway)partial.resolve()
  }).then(runtime=>{ready=true;return runtime})
  await Promise.race([partial.promise,loading.then(()=>assert.fail('ready before the full pack arrived'))])
  assert.equal(ready,false)
  assert.ok(updates.every(update=>update.totalBytes===f.total&&update.loadedBytes<f.total))
  controller.enqueue(bytes.subarray(halfway))
  controller.close()
  const runtime=await loading
  assert.equal(updates.at(-1).loadedBytes,f.total)
  assert.deepEqual(updates.map(update=>update.loadedBytes),updates.map(update=>update.loadedBytes).toSorted((a,b)=>a-b))
  assert.equal(runtime.stats.inflations,0)
  assert.equal(updates.at(-1).detail,'Loading Pwndbg startup files')
  assert.equal(await readFile(runtime,'/bin/pwndbg'),'GDB!')
  assert.deepEqual(f.calls,[manifestUrl,f.index.url,f.packUrl])
  assert.equal(await readFile(runtime,'/late'),'late')
  assert.equal(await readFile(runtime,'/late'),'late')
  assert.deepEqual(f.calls,[manifestUrl,f.index.url,f.packUrl,f.chunks[1].url])
})

test('explicit startup completes with Save-Data and an older indexed manifest',async t=>{
  const f=hostedFixture(t,{withCatalog:false})
  t.mock.getter(globalThis,'navigator',()=>({connection:{saveData:true}}))
  const runtime=await f.start()
  assert.equal(await readFile(runtime,'/bin/pwndbg'),'GDB!')
  assert.deepEqual(f.calls,[manifestUrl,f.index.url,f.chunks[0].url])
  assert.equal(await readFile(runtime,'/late'),'late')
  assert.equal(f.calls.at(-1),f.chunks[1].url)
})

test('an unrecognized release reads on demand, independent of the manifest startup hints',async t=>{
  const f=hostedFixture(t,{knownIndex:false})
  const runtime=await f.start()
  assert.deepEqual(f.calls,[manifestUrl,f.index.url])
  assert.equal(await readFile(runtime,'/bin/pwndbg'),'GDB!')
  assert.deepEqual(f.calls,[manifestUrl,f.index.url,f.chunks[0].url])
})

test('a second hosted session restores its startup pack and prior command reads from cache',async t=>{
  const f=hostedFixture(t)
  const cold=await f.start()
  assert.equal(cold.stats.persistentBytesRead,0)
  assert.deepEqual(f.calls,[manifestUrl,f.index.url,f.packUrl])
  assert.equal(await readFile(cold,'/late'),'late')
  cold.runtimeFs.close()
  f.calls.length=0
  f.served.clear()
  const updates=[]
  const warm=await f.start(update=>{if(update.totalBytes===f.total)updates.push(update)})
  assert.equal(await readFile(warm,'/bin/pwndbg'),'GDB!')
  assert.equal(warm.stats.persistentBytesRead,f.total)
  assert.equal(updates.at(-1).persistentBytesRead,f.total)
  assert.equal(await readFile(warm,'/late'),'late')
  assert.equal(warm.stats.persistentBytesRead,f.total+f.chunks[1].ref.size)
  assert.deepEqual(f.calls,[manifestUrl])
})

test('a damaged saved pack gets replaced and the following reload stays local',async t=>{
  const f=hostedFixture(t)
  const cold=await f.start()
  cold.runtimeFs.close()
  const saved=[...f.stored.entries()].find(([url])=>url.includes(f.pack.sha256))
  assert.ok(saved)
  saved[1][0]^=1
  f.calls.length=0
  const repaired=await f.start()
  assert.deepEqual(f.calls,[manifestUrl,f.packUrl])
  assert.equal(repaired.stats.persistentBytesRead,f.index.ref.size)
  assert.deepEqual(Buffer.from(f.stored.get(saved[0])),f.served.get(f.packUrl))
  repaired.runtimeFs.close()
  f.calls.length=0
  f.served.clear()
  assert.equal(await readFile(await f.start(),'/bin/pwndbg'),'GDB!')
  assert.deepEqual(f.calls,[manifestUrl])
})

test('cache restrictions and quota exhaustion leave the startup files in memory',async t=>{
  const f=hostedFixture(t)
  t.mock.method(f.cache,'match',async()=>{throw new DOMException('Read denied','SecurityError')})
  t.mock.method(f.cache,'put',async()=>{throw new DOMException('No space','QuotaExceededError')})
  const runtime=await f.start()
  f.served.clear()
  assert.equal(await readFile(runtime,'/bin/pwndbg'),'GDB!')
  assert.deepEqual(f.calls,[manifestUrl,f.index.url,f.packUrl])
  assert.equal(runtime.stats.persistentBytesRead,0)
  assert.equal(f.stored.size,0)
  assert.equal(f.cache.put.mock.callCount(),2)
})

test('invalid index bytes never reach persistent storage',async t=>{
  const f=hostedFixture(t)
  const write=t.mock.method(f.cache,'put')
  const invalid=Buffer.from(f.index.bytes)
  invalid[0]^=1
  f.served.set(f.index.url,invalid)
  await assert.rejects(f.start(),/integrity/)
  assert.equal(write.mock.callCount(),0)
  f.served.set(f.index.url,f.index.bytes)
  assert.equal(await readFile(await f.start(),'/bin/pwndbg'),'GDB!')
})

test('a failed pack and unavailable fallback do not report completion',async t=>{
  const f=hostedFixture(t)
  const invalid=Buffer.from(f.served.get(f.packUrl))
  invalid[0]^=1
  f.served.set(f.packUrl,invalid)
  f.served.delete(f.chunks[0].url)
  const progress=[]
  await assert.rejects(f.start(update=>{if(update.totalBytes!==undefined)progress.push(update)}),/missing/)
  assert.ok(progress.length)
  assert.ok(progress.every(p=>p.loadedBytes<p.totalBytes))
  assert.ok(f.calls.includes(f.chunks[0].url))
  assert.ok(![...f.stored.keys()].some(url=>url.includes(f.pack.sha256)))
})
