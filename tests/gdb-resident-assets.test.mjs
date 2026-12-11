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

test('a missing hosted manifest reports the failed asset step', async t => {
  const updates = []
  const resident = {sdk: {}, source: '', elf: new Uint8Array()}
  t.mock.method(globalThis, 'fetch', async () =>
    new Response('<html></html>', {headers: {'Content-Type': 'text/html'}}))
  await assert.rejects(loadGdbAssets(new AbortController().signal, update => updates.push(update), resident),
    /Pwndbg is missing from this build/)
  assert.deepEqual(updates.at(-1), {stage: 'assets', detail: 'Loading the Pwndbg manifest'})
})

function indexedFixture(){
  function pack(text){
    const bytes=gzipSync(text)
    return {bytes,ref:{sha256:createHash('sha256').update(bytes).digest('hex'),size:bytes.length,rawSize:Buffer.byteLength(text)}}
  }
  const text='GDB!'+'-'.repeat(2*32768),chunk=pack(text),page=pack(text.slice(0,32768))
  const index=pack(JSON.stringify({
    version:1,chunkSize:text.length,total:text.length,interp:'/opt/pwndbg/bin/pwndbg',chunks:[chunk.ref],
    entries:{'/':['d',493],'/bin':['d',493],'/bin/pwndbg':['f',493,0,4],'/late':['f',420,32768,4]},
  }))
  return {chunk,page,index,manifest:{version:1,indexed:{version:1,index:index.ref}}}
}

function trustPageMap(t,plan){
  globalThis.__ZM_STARTUP_PACKS_SHA256__=createHash('sha256').update(JSON.stringify(plan)).digest('hex')
  t.after(()=>{delete globalThis.__ZM_STARTUP_PACKS_SHA256__})
}

for(const [name,matches,saveData,withPages=false,trusted=true] of [
  ['matching index starts prefetch before the guest reads',true,false],
  ['unknown index waits for the guest read',false,false],
  ['data saver waits for the guest read',true,true],
  ['startup packs replace the legacy chunk prefetch',true,false,true],
  ['startup packs work without a matching legacy profile',false,false,true],
  ['data saver reads a startup pack on demand',true,true,true],
  ['a changed page map falls back to the verified index blocks',true,false,true,false],
]){
  test('hosted debugger: '+name,{timeout:3000},async t=>{
    const {chunk,page,index,manifest}=indexedFixture()
    if(withPages){
      manifest.startup={version:1,indexSha256:index.ref.sha256,pageSize:32768,packs:[{...page.ref,pages:[0]}]}
      trustPageMap(t,manifest.startup)
      if(!trusted)manifest.startup.packs[0].pages[0]=1
    }
    t.mock.property(gdbStartupProfile,'indexSha256',matches?index.ref.sha256:'0'.repeat(64))
    t.mock.property(gdbStartupProfile,'chunks',[0])
    t.mock.getter(globalThis,'navigator',()=>({connection:{saveData}}))
    const gate=Promise.withResolvers(),calls=[]
    const base='/lab/gdb-runtime/'
    const indexUrl=base+'indexed/'+index.ref.sha256+'.gz.bin'
    const expected=withPages&&trusted?page:chunk
    const dataUrl=base+'indexed/'+expected.ref.sha256+'.gz.bin'
    t.mock.method(globalThis,'fetch',async url=>{
      calls.push(url)
      if(url===base+'manifest.json')return Response.json(manifest)
      if(url===indexUrl)return new Response(index.bytes)
      assert.equal(url,dataUrl)
      await gate.promise
      return new Response(expected.bytes)
    })
    const life=new AbortController()
    t.after(()=>{life.abort();gate.resolve()})
    const runtime=await loadGdbAssets(life.signal,undefined,{sdk:{},source:'',elf:new Uint8Array()})
    const metadata=[base+'manifest.json',indexUrl]
    assert.deepEqual(calls,(withPages||matches)&&!saveData?[...metadata,dataUrl]:metadata)
    assert.equal(runtime.stats.inflations,0)
    const read=runtime.runtimeFs.open('/bin/pwndbg',{read:true}).read(0,4)
    assert.deepEqual(calls,[...metadata,dataUrl])
    gate.resolve()
    assert.equal(Buffer.from(await read).toString(),'GDB!')
  })
}

function persistentFixture(t){
  const {index,page,chunk,manifest}=indexedFixture()
  manifest.startup={version:1,indexSha256:index.ref.sha256,pageSize:32768,packs:[{...page.ref,pages:[0]}]}
  trustPageMap(t,manifest.startup)
  t.mock.getter(globalThis,'navigator',()=>({connection:{saveData:true}}))
  const manifestUrl='/lab/gdb-runtime/manifest.json'
  const urls=[index,page,chunk].map(({ref})=>'/lab/gdb-runtime/indexed/'+ref.sha256+'.gz.bin')
  const served=new Map(urls.map((url,i)=>[url,[index,page,chunk][i].bytes]))
  const calls=[]
  t.mock.method(globalThis,'fetch',async url=>{
    calls.push(url)
    if(url===manifestUrl)return Response.json(manifest)
    assert.ok(served.has(url),'Unexpected fetch '+url)
    return new Response(served.get(url))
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
  async function start(){
    const life=new AbortController()
    t.after(()=>life.abort())
    const runtime=await loadGdbAssets(life.signal,undefined,{sdk:{},source:'',elf:new Uint8Array()})
    async function read(path){return Buffer.from(await runtime.runtimeFs.open(path,{read:true}).read(0,4)).toString()}
    return {life,runtime,read}
  }
  return {start,cache,stored,served,calls,urls,manifestUrl}
}

test('reloading fetches the manifest and reuses the saved index, startup pack and ordinary block',async t=>{
  const {start,calls,urls,served,stored,manifestUrl}=persistentFixture(t)
  const cold=await start()
  assert.deepEqual(calls,[manifestUrl,urls[0]])
  assert.equal(await cold.read('/bin/pwndbg'),'GDB!')
  assert.deepEqual(calls,[manifestUrl,...urls.slice(0,2)])
  assert.equal(await cold.read('/late'),'----')
  assert.deepEqual(calls,[manifestUrl,...urls])
  assert.deepEqual([...stored.keys()],urls)
  assert.equal(cold.runtime.stats.persistentBytesRead,0)
  cold.life.abort()
  calls.length=0
  const warm=await start()
  assert.equal(await warm.read('/bin/pwndbg'),'GDB!')
  assert.equal(await warm.read('/late'),'----')
  assert.deepEqual(calls,[manifestUrl])
  const bytes=[...served.values()].reduce((sum,data)=>sum+data.length,0)
  assert.equal(warm.runtime.stats.persistentBytesRead,bytes)
})

test('a damaged saved block is downloaded again, verified and repaired for the following reload',async t=>{
  const {start,calls,urls,served,stored,manifestUrl}=persistentFixture(t)
  const cold=await start()
  assert.equal(await cold.read('/bin/pwndbg'),'GDB!')
  cold.life.abort()
  stored.get(urls[1])[0]^=1
  calls.length=0
  const repaired=await start()
  assert.equal(await repaired.read('/bin/pwndbg'),'GDB!')
  assert.deepEqual(calls,[manifestUrl,urls[1]])
  assert.deepEqual(Buffer.from(stored.get(urls[1])),served.get(urls[1]))
  assert.equal(repaired.runtime.stats.persistentBytesRead,served.get(urls[0]).length)
  repaired.life.abort()
  calls.length=0
  assert.equal(await (await start()).read('/bin/pwndbg'),'GDB!')
  assert.deepEqual(calls,[manifestUrl])
})

test('cache read restrictions and quota exhaustion leave network reads usable',async t=>{
  const {start,cache,calls,urls,stored,manifestUrl}=persistentFixture(t)
  t.mock.method(cache,'match',async()=>{throw new DOMException('Read denied','SecurityError')})
  t.mock.method(cache,'put',async()=>{throw new DOMException('No space','QuotaExceededError')})
  const fresh=await start()
  assert.equal(await fresh.read('/bin/pwndbg'),'GDB!')
  assert.deepEqual(calls,[manifestUrl,...urls.slice(0,2)])
  assert.equal(fresh.runtime.stats.persistentBytesRead,0)
  assert.equal(stored.size,0)
  assert.equal(cache.put.mock.callCount(),2)
})

test('invalid network bytes never reach persistent storage',async t=>{
  const {start,cache,urls,served,stored}=persistentFixture(t)
  const write=t.mock.method(cache,'put')
  const original=served.get(urls[0]),invalid=Buffer.from(original)
  invalid[0]^=1
  served.set(urls[0],invalid)
  await assert.rejects(start(),/integrity/)
  assert.equal(write.mock.callCount(),0)
  assert.equal(stored.size,0)
  served.set(urls[0],original)
  assert.equal(await (await start()).read('/bin/pwndbg'),'GDB!')
})
