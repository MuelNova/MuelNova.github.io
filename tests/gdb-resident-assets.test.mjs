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
  const chunk=pack('GDB!')
  const index=pack(JSON.stringify({
    version:1,chunkSize:4,total:4,interp:'/opt/pwndbg/bin/pwndbg',chunks:[chunk.ref],
    entries:{'/':['d',493],'/bin':['d',493],'/bin/pwndbg':['f',493,0,4]},
  }))
  return {chunk,index,manifest:{version:1,indexed:{version:1,index:index.ref}}}
}

for(const [name,matches,saveData] of [
  ['matching index starts prefetch before the guest reads',true,false],
  ['unknown index waits for the guest read',false,false],
  ['data saver waits for the guest read',true,true],
]){
  test('hosted debugger: '+name,{timeout:3000},async t=>{
    const {chunk,index,manifest}=indexedFixture()
    t.mock.property(gdbStartupProfile,'indexSha256',matches?index.ref.sha256:'0'.repeat(64))
    t.mock.property(gdbStartupProfile,'chunks',[0])
    t.mock.getter(globalThis,'navigator',()=>({connection:{saveData}}))
    const gate=Promise.withResolvers(),calls=[]
    const base='/lab/gdb-runtime/'
    const indexUrl=base+'indexed/'+index.ref.sha256+'.gz.bin'
    const chunkUrl=base+'indexed/'+chunk.ref.sha256+'.gz.bin'
    t.mock.method(globalThis,'fetch',async url=>{
      calls.push(url)
      if(url===base+'manifest.json')return Response.json(manifest)
      if(url===indexUrl)return new Response(index.bytes)
      assert.equal(url,chunkUrl)
      await gate.promise
      return new Response(chunk.bytes)
    })
    const life=new AbortController()
    t.after(()=>{life.abort();gate.resolve()})
    const runtime=await loadGdbAssets(life.signal,undefined,{sdk:{},source:'',elf:new Uint8Array()})
    const metadata=[base+'manifest.json',indexUrl]
    assert.deepEqual(calls,matches&&!saveData?[...metadata,chunkUrl]:metadata)
    assert.equal(runtime.stats.inflations,0)
    const read=runtime.runtimeFs.open('/bin/pwndbg',{read:true}).read(0,4)
    assert.deepEqual(calls,[...metadata,chunkUrl])
    gate.resolve()
    assert.equal(Buffer.from(await read).toString(),'GDB!')
  })
}
