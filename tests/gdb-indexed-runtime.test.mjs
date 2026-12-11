import test from 'node:test'
import assert from 'node:assert/strict'
import {gzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {openIndexedRuntime} from '../src/homeboot/indexedRuntime.ts'
const flags={read:true,write:false,truncate:false,append:false}
function fixture(extraChunks=[]){
  const blobs=new Map(),reads=[]
  function add(raw){const data=gzipSync(raw);const sha256=createHash('sha256').update(data).digest('hex');blobs.set(sha256,data);return {sha256,size:data.length,rawSize:raw.length}}
  const chunks=['0123','4567','89ab',...extraChunks].map(s=>add(Buffer.from(s)))
  const entries={'/':['d',493],'/lib':['d',493],'/bin':['d',493],'/bin/pwndbg':['f',493,1,7],'/lib/loader':['f',493,8,4],'/cmd':['l',511,'bin/pwndbg'],'/alias':['h','/bin/pwndbg']}
  const manifest={version:1,chunkSize:4,total:chunks.length*4,interp:'/opt/pwndbg/lib/loader',chunks,entries}
  const reference=()=>({version:1,index:add(Buffer.from(JSON.stringify(manifest)))})
  const get=async b=>{reads.push(b.sha256);assert.ok(blobs.has(b.sha256));return new Uint8Array(blobs.get(b.sha256))}
  return {add,blobs,reads,chunks,get,manifest,reference}
}
test('indexed Fs reads only metadata on open and actual requested data, enforcing immutable bounded caching',async()=>{
  const f=fixture(), r=f.reference(),life=new AbortController()
  const reads=[]
  const {runtimeFs:fs,stats}=await openIndexedRuntime(r,f.get,life.signal,{
    cacheBytes:4,compressedCacheBytes:0,onReadRange:(offset,length)=>reads.push([offset,length]),
  })
  assert.deepEqual(f.reads,[r.index.sha256])
  assert.equal(fs.getattr('/bin/pwndbg').mode,493)
  assert.equal(fs.getattr('/alias').ino,fs.getattr('/bin/pwndbg').ino)
  assert.deepEqual(fs.readdir('/bin').map(e=>e.name),['pwndbg'])
  assert.equal(fs.readlink('/cmd'),'bin/pwndbg')
  assert.throws(()=>fs.open('/cmd',flags),{code:'EINVAL'})
  assert.throws(()=>fs.open('/lib',flags),{code:'EISDIR'})
  assert.throws(()=>fs.open('/bin/pwndbg',{...flags,write:true}),{code:'EROFS'})
  assert.throws(()=>fs.getattr('/missing'),{code:'ENOENT'})
  const file=fs.open('/alias',flags);assert.equal(f.reads.length,1)
  const [a,b]=await Promise.all([file.read(0,2),file.read(1,1)])
  assert.equal(Buffer.from(a).toString(),'12');assert.equal(Buffer.from(b).toString(),'2')
  assert.equal(stats.chunksLoaded,1)
  assert.equal(Buffer.from(await file.read(1,5)).toString(),'23456')
  assert.equal(stats.chunksLoaded,2);assert.equal(stats.cachedBytes,4)
  assert.equal((await file.read(8,2)).length,0)
  assert.ok(!f.reads.includes(f.chunks[2].sha256),'unopened/unread library bytes must not be requested')
  assert.equal(Buffer.from(await file.read(0,1)).toString(),'1');assert.equal(stats.chunksLoaded,3)
  assert.deepEqual(reads,[[1,2],[2,1],[2,5],[1,1]],'record image offsets once per nonempty guest read')
  fs.close();assert.equal(stats.cachedBytes,0);await assert.rejects(()=>file.read(0,2),{name:'AbortError'})
})
test('integrity failure is reported; a damaged or cancelled read never fills the cache',async()=>{
  const f=fixture(),r=f.reference(),life=new AbortController()
  const {runtimeFs:fs,stats}=await openIndexedRuntime(r,f.get,life.signal)
  f.blobs.get(f.chunks[0].sha256)[0]^=1
  const file=fs.open('/bin/pwndbg',flags)
  await assert.rejects(()=>file.read(0,1),/integrity/)
  assert.equal(stats.cachedBytes,0);assert.equal(stats.chunksLoaded,0)
  life.abort();await assert.rejects(()=>file.read(0,3),{name:'AbortError'})
})
test('out-of-bounds file spans, missing parents and hard-link cycles fail before data reads',async()=>{
  for(const invalid of [m=>{m.entries['/bad']=['f',420,11,2]},m=>{m.entries['/missing/child']=['f',420,0,1]},m=>{m.entries['/x']=['h','/y'];m.entries['/y']=['h','/x']}]){
    const f=fixture();invalid(f.manifest);await assert.rejects(()=>openIndexedRuntime(f.reference(),f.get,new AbortController().signal),/Invalid indexed/)
    assert.equal(f.reads.length,1)
  }
})


test('verified compressed LRU avoids a second fetch and hash after raw eviction and releases both tiers',async()=>{
  const f=fixture(),r=f.reference(),life=new AbortController()
  const maxPacked=f.chunks[0].size+f.chunks[1].size
  const {runtimeFs:fs,stats}=await openIndexedRuntime(r,f.get,life.signal,{cacheBytes:4,compressedCacheBytes:maxPacked})
  const file=fs.open('/bin/pwndbg',flags)
  await file.read(0,1);await file.read(4,1)
  assert.equal(stats.cachedBytes,4);assert.equal(stats.compressedCachedBytes,maxPacked)
  assert.equal(Buffer.from(await file.read(0,1)).toString(),'1')
  assert.equal(stats.chunksLoaded,2);assert.equal(stats.inflations,3);assert.equal(stats.compressedCacheHits,1)
  assert.equal(f.reads.length,3)
  // The last hit refreshed chunk 0; bringing chunk 2 in evicts chunk 1.
  await fs.open('/lib/loader',flags).read(0,1);await file.read(4,1)
  assert.equal(stats.chunksLoaded,4);assert.equal(stats.compressedCachedBytes,maxPacked)
  life.abort();assert.equal(stats.cachedBytes,0);assert.equal(stats.compressedCachedBytes,0)
  fs.close() // SDK may subsequently unmount an already cancelled file system
})


test('prefetch runs four ordered downloads while guest reads join or bypass them', async () => {
  const f=fixture(['cdef','ghij','klmn','opqr'])
  f.manifest.entries['/all']=['f',420,0,f.manifest.total]
  const ref=f.reference(),gate=Promise.withResolvers(),started=[]
  const runtime=await openIndexedRuntime(ref, async blob=>{
    const i=f.chunks.findIndex(chunk=>chunk.sha256===blob.sha256)
    if(i>=0){
      started.push(i)
      if(i<4)await gate.promise
    }
    return f.get(blob)
  },new AbortController().signal)
  const file=runtime.runtimeFs.open('/all',flags)
  const warm=runtime.prefetchChunks([NaN,8,0,1,2,3,4,5,6,0])
  assert.deepEqual(started,[0,1,2,3])
  const shared=file.read(0,1)
  assert.deepEqual(started,[0,1,2,3])
  const urgent=file.read(5*4,2)
  assert.deepEqual(started,[0,1,2,3,5])
  assert.equal(Buffer.from(await urgent).toString(),'kl')
  gate.resolve()
  await warm
  assert.equal(Buffer.from(await shared).toString(),'0')
  assert.deepEqual(started.toSorted((a,b)=>a-b),[0,1,2,3,4,5,6])
  assert.equal(runtime.stats.inflations,2,'only guest reads inflated data')
  assert.equal(runtime.stats.chunksLoaded,7,'each compressed chunk was fetched exactly once')
  assert.equal(Buffer.from(await file.read(4,2)).toString(),'45')
  assert.equal(runtime.stats.compressedCacheHits,1)
  runtime.runtimeFs.close()
})

test('a demanded chunk retries a failed speculative request and verifies the bytes', async () => {
  const f=fixture(),ref=f.reference(),gate=Promise.withResolvers()
  let attempts=0
  const runtime=await openIndexedRuntime(ref,async blob=>{
    const bytes=await f.get(blob)
    if(blob.sha256===f.chunks[0].sha256&&++attempts===1){
      await gate.promise
      bytes[0]^=1
    }
    return bytes
  },new AbortController().signal)
  const warm=runtime.prefetchChunks([0])
  const read=runtime.runtimeFs.open('/alias',flags).read(0,2)
  gate.resolve()
  assert.equal(Buffer.from(await read).toString(),'12')
  await warm
  assert.equal(attempts,2)
  assert.equal(runtime.stats.chunksLoaded,1)
  runtime.runtimeFs.close()
})

test('closing a runtime aborts current prefetches and discards queued work', async () => {
  const f=fixture(['cdef','ghij','klmn']),ref=f.reference()
  const life=new AbortController(),started=[]
  const runtime=await openIndexedRuntime(ref,async(blob,signal)=>{
    if(blob.sha256===ref.index.sha256)return f.get(blob)
    started.push(signal)
    return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))
  },life.signal)
  const warm=runtime.prefetchChunks([0,1,2,3,4,5])
  assert.equal(started.length,4)
  life.abort()
  await warm
  await runtime.prefetchChunks([4,5])
  assert.equal(started.length,4)
  assert.ok(started.every(signal=>signal.aborted))
  assert.equal(runtime.stats.chunksLoaded,0)
  assert.equal(runtime.stats.compressedCachedBytes,0)
})

const pageSize=32768
function pageFixture(groups=[[3,0],[5,2]]){
  const f=fixture()
  const pages=Array.from({length:6},(_,i)=>Buffer.alloc(i===5?113:pageSize,65+i))
  const data=Buffer.concat(pages),chunkSize=2*pageSize
  const chunks=[]
  for(let pos=0;pos<data.length;pos+=chunkSize)chunks.push(f.add(data.subarray(pos,pos+chunkSize)))
  Object.assign(f.manifest,{chunks,chunkSize,total:data.length})
  f.manifest.entries['/all']=['f',420,0,data.length]
  const ref=f.reference()
  const packs=groups.map(group=>({...f.add(Buffer.concat(group.map(i=>pages[i]))),pages:group}))
  const startup={version:1,indexSha256:ref.index.sha256,pageSize,packs}
  return {...f,chunks,data,ref,startup}
}

test('startup pages assemble exact bytes across sparse packs, short final pages and original blocks', async()=>{
  const f=pageFixture(),life=new AbortController()
  const runtime=await openIndexedRuntime(f.ref,f.get,life.signal,{startup:f.startup})
  const file=runtime.runtimeFs.open('/all',flags)
  assert.deepEqual(f.reads,[f.ref.index.sha256])
  // Both pages of original block 1 are covered, in separate noncontiguous packs.
  const start=2*pageSize+17
  const [a,b]=await Promise.all([file.read(start,2*pageSize-24),file.read(start,91)])
  assert.deepEqual(Buffer.from(a),f.data.subarray(start,4*pageSize-7))
  assert.deepEqual(Buffer.from(b),f.data.subarray(start,start+91))
  assert.equal(f.reads.length,3)
  assert.ok(f.startup.packs.every(pack=>f.reads.includes(pack.sha256)))
  await runtime.prefetchStartupPages()
  assert.deepEqual(Buffer.from(await file.read(0,f.data.length+99)),f.data)
  assert.deepEqual(f.reads.slice(3).sort(),[f.chunks[0].sha256,f.chunks[2].sha256].sort())
  life.abort()
})

test('a damaged startup pack falls back to verified original blocks', async()=>{
  const f=pageFixture(),life=new AbortController()
  const broken=f.startup.packs[0]
  f.blobs.get(broken.sha256)[0]^=1
  const runtime=await openIndexedRuntime(f.ref,f.get,life.signal,{startup:f.startup})
  const file=runtime.runtimeFs.open('/all',flags)
  assert.deepEqual(Buffer.from(await file.read(0,9)),f.data.subarray(0,9))
  assert.ok(f.reads.includes(broken.sha256))
  assert.ok(f.reads.includes(f.chunks[0].sha256))
  f.blobs.get(f.chunks[1].sha256)[0]^=1
  await assert.rejects(file.read(3*pageSize,1),/integrity/)
  life.abort()
})

test('invalid optional page mappings cannot change the canonical file',async()=>{
  for(const invalidate of [
    s=>{s.indexSha256='0'.repeat(64)},
    s=>{s.packs[0].pages=[3,3]},
    s=>{s.packs[0].pages=[3,6]},
    s=>{s.packs[0].rawSize++},
  ]){
    const f=pageFixture(),life=new AbortController()
    invalidate(f.startup)
    const runtime=await openIndexedRuntime(f.ref,f.get,life.signal,{startup:f.startup})
    await runtime.prefetchStartupPages()
    assert.deepEqual(f.reads,[f.ref.index.sha256])
    assert.deepEqual(Buffer.from(await runtime.runtimeFs.open('/all',flags).read(0,5)),f.data.subarray(0,5))
    assert.deepEqual(f.reads,[f.ref.index.sha256,f.chunks[0].sha256])
    life.abort()
  }
})

test('four startup pack requests can overlap, join real reads and abort together',async()=>{
  const f=pageFixture([[0],[1],[2],[3],[4],[5]]),life=new AbortController(),active=[]
  const runtime=await openIndexedRuntime(f.ref,async(blob,signal)=>{
    if(blob.sha256===f.ref.index.sha256)return f.get(blob)
    active.push(blob.sha256)
    return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))
  },life.signal,{startup:f.startup})
  const warm=runtime.prefetchStartupPages()
  assert.deepEqual(active,f.startup.packs.slice(0,4).map(pack=>pack.sha256))
  const data=runtime.runtimeFs.open('/all',flags).read(0,4)
  assert.equal(active.length,4)
  life.abort()
  await assert.rejects(data,{name:'AbortError'})
  await warm
  assert.equal(active.length,4)
})

test('compact preload streams byte progress, keeps the profile resident, and reuses cached packs on refresh',async()=>{
  const f=pageFixture(),disk=new Map(),progress=[]
  const total=f.ref.index.size+f.startup.packs.reduce((n,p)=>n+p.size,0)
  const options={
    startup:f.startup,prepareStartupPages:{onProgress:event=>progress.push(event)},
    cacheBytes:0,compressedCacheBytes:0,
    blobCache:{read:async b=>disk.get(b.sha256),write:async(b,data)=>disk.set(b.sha256,data.slice())},
  }
  const gate=Promise.withResolvers(),transferred=Promise.withResolvers()
  const cold=openIndexedRuntime(f.ref,async(blob,abort,onBytes)=>{
    const bytes=await f.get(blob)
    if(onBytes){
      onBytes(Math.floor(blob.size/2))
      onBytes(blob.size)
      transferred.resolve()
      await gate.promise
      abort.throwIfAborted()
    }
    return bytes
  },new AbortController().signal,options)
  await Promise.race([transferred.promise,cold.then(()=>assert.fail('Compact preload completed before verification'))])
  assert.ok(progress.some(p=>p.loadedBytes>f.ref.index.size))
  assert.ok(progress.every(p=>p.loadedBytes<total))
  gate.resolve()
  const first=await cold
  assert.deepEqual(f.reads.slice(1).sort(),f.startup.packs.map(p=>p.sha256).sort())
  f.reads.length=0
  for(const run of [first,undefined]){
    const runtime=run??await openIndexedRuntime(f.ref,f.get,new AbortController().signal,options)
    assert.ok(runtime.hasPreparedStartup&&runtime.hasStartupPages)
    assert.equal(runtime.stats.bytesLoaded,total)
    assert.deepEqual(progress.at(-1),{loadedBytes:total,totalBytes:total,persistentBytesRead:run?0:total})
    await runtime.prefetchStartupPages()
    const file=runtime.runtimeFs.open('/all',flags)
    for(const page of [2,0,3,5,0]){
      assert.deepEqual(Buffer.from(await file.read(page*pageSize,3)),f.data.subarray(page*pageSize,page*pageSize+3))
    }
    assert.deepEqual(f.reads,[])
    runtime.runtimeFs.close()
  }
})

test('failed compact packs share just their canonical fallback blocks before reporting ready',async()=>{
  const f=pageFixture([[0],[1],[4]]),progress=[]
  const [missing,corrupt,last]=f.startup.packs
  f.blobs.delete(missing.sha256)
  f.blobs.get(corrupt.sha256)[0]^=1
  const runtime=await openIndexedRuntime(f.ref,f.get,new AbortController().signal,{
    startup:f.startup,prepareStartupPages:{onProgress:event=>progress.push(event)},cacheBytes:0,compressedCacheBytes:0,
  })
  const expected=[f.ref.index.sha256,missing.sha256,corrupt.sha256,last.sha256,f.chunks[0].sha256]
  assert.deepEqual(f.reads.sort(),expected.sort())
  const total=f.ref.index.size+last.size+f.chunks[0].size
  assert.deepEqual(progress.at(-1),{loadedBytes:total,totalBytes:total,persistentBytesRead:0})
  assert.ok(progress.slice(0,-1).every(p=>p.loadedBytes<p.totalBytes))
  assert.equal(runtime.stats.bytesLoaded,total)
  f.reads.length=0;f.blobs.clear()
  const file=runtime.runtimeFs.open('/all',flags)
  for(const page of [0,1,4]){
    assert.deepEqual(Buffer.from(await file.read(page*pageSize,8)),f.data.subarray(page*pageSize,page*pageSize+8))
  }
  assert.deepEqual(f.reads,[])
  runtime.runtimeFs.close()
})

test('eager mode uses ordinary demand reads when the page map does not match the index',async()=>{
  const f=pageFixture()
  f.startup.indexSha256='0'.repeat(64)
  const r=await openIndexedRuntime(f.ref,f.get,new AbortController().signal,{startup:f.startup,prepareStartupPages:{}})
  assert.equal(r.hasPreparedStartup,false)
  assert.deepEqual(f.reads,[f.ref.index.sha256])
  assert.deepEqual(Buffer.from(await r.runtimeFs.open('/all',flags).read(0,9)),f.data.subarray(0,9))
  assert.deepEqual(f.reads,[f.ref.index.sha256,f.chunks[0].sha256])
  r.runtimeFs.close()
})

test('verified pages and unprofiled demand reads can finish while four shared startup slots stay occupied',async t=>{
  const f=pageFixture([[0],[1],[2],[3],[5]]),life=new AbortController()
  t.after(()=>life.abort())
  const gates=new Map(f.startup.packs.map(p=>[p.sha256,Promise.withResolvers()]))
  const urgent=f.chunks[2],urgentStart=Promise.withResolvers(),urgentGate=Promise.withResolvers()
  const started=[],progress=[]
  let active=0,peak=0
  const runtime=await openIndexedRuntime(f.ref,async(blob,signal)=>{
    if(blob.sha256===f.ref.index.sha256)return f.get(blob)
    started.push(blob.sha256);peak=Math.max(peak,++active)
    try{
      if(blob.sha256===urgent.sha256){urgentStart.resolve();await urgentGate.promise}
      else await gates.get(blob.sha256).promise
      signal.throwIfAborted()
      return await f.get(blob)
    }finally{active--}
  },life.signal,{
    startup:f.startup,prepareStartupPages:{overlap:true,onProgress:p=>progress.push(p)},
  })
  assert.ok(runtime.startupReady)
  assert.deepEqual(started,f.startup.packs.slice(0,4).map(p=>p.sha256))
  const file=runtime.runtimeFs.open('/all',flags)
  const lastPage=file.read(5*pageSize,1),unprofiled=file.read(4*pageSize,1)
  const firstPage=file.read(0,4)
  assert.equal(started.length,4,'demand cannot start a fifth simultaneous request')
  gates.get(f.startup.packs[0].sha256).resolve()
  assert.deepEqual(Buffer.from(await firstPage),f.data.subarray(0,4))
  await urgentStart.promise
  assert.equal(started.length,5)
  assert.equal(started[4],urgent.sha256,'unprofiled demand got the first free slot')
  urgentGate.resolve()
  assert.deepEqual(Buffer.from(await unprofiled),f.data.subarray(4*pageSize,4*pageSize+1))
  assert.ok(progress.at(-1).loadedBytes<progress.at(-1).totalBytes)
  for(const g of gates.values())g.resolve()
  await runtime.startupReady
  assert.deepEqual(Buffer.from(await lastPage),f.data.subarray(5*pageSize,5*pageSize+1))
  assert.equal(peak,4)
  assert.deepEqual(started,[...f.startup.packs.slice(0,4).map(p=>p.sha256),urgent.sha256,f.startup.packs[4].sha256])
  const profileBytes=f.ref.index.size+f.startup.packs.reduce((n,p)=>n+p.size,0)
  assert.equal(progress.at(-1).totalBytes,profileBytes)
  assert.equal(runtime.stats.bytesLoaded,profileBytes+urgent.size,'stats include the additional guest read exactly once')
})

test('an early demand for a block also used in pack recovery is verified and counted once',async()=>{
  const f=pageFixture([[0],[4]]),missing=f.startup.packs[0],gate=Promise.withResolvers()
  const r=await openIndexedRuntime(f.ref,async ref=>{
    if(ref.sha256===missing.sha256){await gate.promise;throw Error('Unavailable optional pack')}
    return f.get(ref)
  },new AbortController().signal,{startup:f.startup,prepareStartupPages:{overlap:true}})
  const file=r.runtimeFs.open('/all',flags)
  assert.deepEqual(Buffer.from(await file.read(pageSize,4)),f.data.subarray(pageSize,pageSize+4))
  gate.resolve()
  await r.startupReady
  assert.deepEqual(Buffer.from(await file.read(0,8)),f.data.subarray(0,8))
  assert.equal(f.reads.filter(id=>id===f.chunks[0].sha256).length,1)
  const packedBytes=f.startup.packs[1].size+f.chunks[0].size
  assert.equal(r.stats.chunksLoaded,2)
  assert.equal(r.stats.bytesLoaded,f.ref.index.size+packedBytes)
  assert.equal(r.stats.compressedCachedBytes,packedBytes)
  r.runtimeFs.close()
})

test('closing overlapped preparation immediately rejects the readiness promise and waiting reads',async()=>{
  const f=pageFixture(),gate=Promise.withResolvers()
  const r=await openIndexedRuntime(f.ref,(blob,signal)=>blob.sha256===f.ref.index.sha256?f.get(blob)
    :gate.promise.then(()=>{signal.throwIfAborted();return f.get(blob)}),new AbortController().signal,{
    startup:f.startup,prepareStartupPages:{overlap:true},
  })
  const reading=r.runtimeFs.open('/all',flags).read(0,2)
  r.runtimeFs.close()
  try{
    await Promise.all([assert.rejects(r.startupReady,{name:'AbortError'}),assert.rejects(reading,{name:'AbortError'})])
    assert.deepEqual(f.reads,[f.ref.index.sha256])
  }finally{gate.resolve()}
})

test('a failed early page read joins canonical recovery and reports an unrecoverable error to all waiters',async()=>{
  for(const failCanonical of [false,true]){
    const f=pageFixture([[0,2],[4]]),life=new AbortController(),gate=Promise.withResolvers()
    const pack=f.startup.packs[0]
    const r=await openIndexedRuntime(f.ref,async ref=>{
      if(ref.sha256===pack.sha256){await gate.promise;throw Error('Pack unavailable')}
      if(failCanonical&&ref.sha256===f.chunks[0].sha256)throw Error('Canonical block unavailable')
      return f.get(ref)
    },life.signal,{startup:f.startup,prepareStartupPages:{overlap:true}})
    const file=r.runtimeFs.open('/all',flags),reading=file.read(0,9)
    gate.resolve()
    if(failCanonical){
      await Promise.all([assert.rejects(r.startupReady,/Canonical block unavailable/),assert.rejects(reading,/Canonical block unavailable/)])
      await assert.rejects(file.read(0,1),/Canonical block unavailable/)
    }else{
      await r.startupReady
      assert.deepEqual(Buffer.from(await reading),f.data.subarray(0,9))
    }
    life.abort()
  }
})

function startupChunkFixture(texts=['abcd','efgh','abcd','ijkl'],layout=[[0,2],[1,3,4,6]]) {
  const f=fixture(texts)
  const contents=Buffer.concat(['0123','4567','89ab',...texts].map(text=>Buffer.from(text)))
  f.manifest.entries['/all']=['f',420,0,contents.length]
  const ref=f.reference(),blobs=new Map()
  const packs=layout.map(chunks=>{
    const data=Buffer.concat(chunks.map(i=>f.blobs.get(f.chunks[i].sha256)))
    const sha256=createHash('sha256').update(data).digest('hex')
    blobs.set(sha256,data)
    return {sha256,size:data.length,chunks}
  })
  const catalog={version:1,indexSha256:ref.index.sha256,packs}
  const packReads=[]
  const getPack=async pack=>{
    packReads.push(pack.sha256)
    assert.ok(blobs.has(pack.sha256))
    return new Uint8Array(blobs.get(pack.sha256))
  }
  const indices=layout.flat()
  return {...f,contents,ref,indices,catalog,blobsByPack:blobs,packReads,getPack}
}

test('a prepared startup download retains its selected compressed chunks after raw eviction, even without disk storage',async()=>{
  const f=startupChunkFixture(),life=new AbortController(),progress=[]
  const distinct=new Map(f.chunks.map(chunk=>[chunk.sha256,chunk.size]))
  const totalBytes=f.ref.index.size+[...distinct.values()].reduce((a,b)=>a+b,0)
  const runtime=await openIndexedRuntime(f.ref,f.get,life.signal,{
    cacheBytes:4,compressedCacheBytes:0,
    startupDownload:{indices:f.indices,catalog:f.catalog,getPack:f.getPack,onProgress:p=>progress.push({...p})},
  })
  assert.deepEqual(f.reads,[f.ref.index.sha256])
  assert.deepEqual(f.packReads.toSorted(),f.catalog.packs.map(pack=>pack.sha256).toSorted())
  assert.equal(runtime.stats.inflations,0)
  assert.ok(progress.length>=2)
  assert.ok(progress[0].loadedBytes<totalBytes)
  assert.ok(progress.every((p,i)=>p.totalBytes===totalBytes&&p.loadedBytes<=totalBytes&&
    p.loadedBytes>=(progress[i-1]?.loadedBytes??0)&&p.persistentBytesRead===0))
  assert.equal(progress.at(-1).loadedBytes,totalBytes)
  const previousReads=[...f.reads,...f.packReads]
  f.blobs.clear()
  f.blobsByPack.clear()
  const file=runtime.runtimeFs.open('/all',flags)
  for(let i=0;i<2;i++)assert.deepEqual(Buffer.from(await file.read(0,f.contents.length)),f.contents)
  assert.deepEqual([...f.reads,...f.packReads],previousReads)
  life.abort()
  await assert.rejects(file.read(0,4),{name:'AbortError'})
})

test('only profiled chunks are prepared and pinned, and other reads use the ordinary cache',async()=>{
  const f=startupChunkFixture(['abcd','0123','ijkl'],[[0,2]])
  const [first,second]=f.chunks
  const disk=new Map()
  const options={
    cacheBytes:0,compressedCacheBytes:first.size*3,
    blobCache:{
      read:async ref=>disk.get(ref.sha256),
      write:async(ref,data)=>{disk.set(ref.sha256,data.slice())},
    },
    startupDownload:{indices:[0,2,4],catalog:f.catalog,getPack:f.getPack},
  }
  for(let run=0;run<2;run++){
    const loaded=f.ref.index.size+f.catalog.packs[0].size
    const runtime=await openIndexedRuntime(f.ref,f.get,new AbortController().signal,options)
    assert.equal(runtime.stats.bytesLoaded,loaded)
    assert.equal(runtime.stats.chunksLoaded,2,'a duplicate digest in the profile is pinned only once')
    assert.equal(runtime.stats.persistentBytesRead,run===0?0:loaded)
    const file=runtime.runtimeFs.open('/all',flags)
    assert.deepEqual(Buffer.from(await file.read(0,4)),f.contents.subarray(0,4))
    assert.deepEqual(Buffer.from(await file.read(16,4)),f.contents.subarray(16,20))
    assert.deepEqual(f.reads,run===0?[f.ref.index.sha256]:[])
    for(const offset of [4,12,0,16])assert.deepEqual(Buffer.from(await file.read(offset,4)),f.contents.subarray(offset,offset+4))
    assert.deepEqual(f.reads.slice(run===0?1:0),run===0?[second.sha256,f.chunks[3].sha256]:[])
    assert.equal(runtime.stats.chunksLoaded,4)
    assert.ok(runtime.stats.compressedCachedBytes<=options.compressedCacheBytes)
    assert.ok(!f.reads.includes(f.chunks[5].sha256),'an unrequested file should remain unfetched')
    assert.equal(f.packReads.length,run===0?1:0)
    runtime.runtimeFs.close(); f.reads.length=0; f.packReads.length=0
  }
})

test('a startup download disallows a catalog that substitutes a duplicate index or omits a profiled chunk',async()=>{
  for(const change of [
    c=>{c.packs[1].chunks[1]=5}, // Chunk 5 repeats the SHA at canonical position 3.
    c=>{c.packs.pop()},
    c=>{c.indexSha256='0'.repeat(64)},
    c=>{c.packs[0].size++},
  ]){
    const f=startupChunkFixture(),life=new AbortController()
    change(f.catalog)
    const runtime=await openIndexedRuntime(f.ref,f.get,life.signal,{
      compressedCacheBytes:1,startupDownload:{indices:f.indices,catalog:f.catalog,getPack:f.getPack},
    })
    assert.deepEqual(f.packReads,[])
    const expected=[...new Set(f.chunks.map(chunk=>chunk.sha256))]
    assert.deepEqual(f.reads.slice(1).toSorted(),expected.toSorted())
    f.blobs.clear()
    assert.deepEqual(Buffer.from(await runtime.runtimeFs.open('/all',flags).read(0,f.contents.length)),f.contents)
    life.abort()
  }
})

test('an absent or oversized catalog falls back to just the selected canonical files',async()=>{
  for(const giveCatalog of [false,true]){
    const f=startupChunkFixture([],[[0,1,2]])
    const progress=[]
    const runtime=await openIndexedRuntime(f.ref,f.get,new AbortController().signal,{startupDownload:{
      indices:[0,2],catalog:giveCatalog?f.catalog:undefined,getPack:f.getPack,onProgress:p=>progress.push(p),
    }})
    assert.deepEqual(f.packReads,[])
    assert.deepEqual(f.reads.slice(1).sort(),[f.chunks[0].sha256,f.chunks[2].sha256].sort())
    const expected=f.ref.index.size+f.chunks[0].size+f.chunks[2].size
    assert.deepEqual(progress.at(-1),{loadedBytes:expected,totalBytes:expected,persistentBytesRead:0})
    runtime.runtimeFs.close()
  }
})

test('a correctly hashed pack with a wrong slice falls back to verified canonical bytes',async()=>{
  const f=startupChunkFixture(),life=new AbortController()
  const bad=f.catalog.packs[0]
  const bytes=Buffer.from(f.blobsByPack.get(bad.sha256))
  bytes[bytes.length-1]^=1
  bad.sha256=createHash('sha256').update(bytes).digest('hex')
  f.blobsByPack.set(bad.sha256,bytes)
  const runtime=await openIndexedRuntime(f.ref,f.get,life.signal,{
    startupDownload:{indices:f.indices,catalog:f.catalog,getPack:f.getPack},
  })
  assert.ok(f.packReads.includes(bad.sha256))
  assert.ok(f.reads.includes(f.chunks[bad.chunks.at(-1)].sha256))
  for(const i of f.catalog.packs[1].chunks)assert.ok(!f.reads.includes(f.chunks[i].sha256))
  assert.deepEqual(Buffer.from(await runtime.runtimeFs.open('/all',flags).read(0,f.contents.length)),f.contents)
  life.abort()
})

test('a second startup preparation reads verified packs and index entirely from the persistent cache',async()=>{
  const f=startupChunkFixture(),disk=new Map()
  const options={
    blobCache:{
      read:async ref=>disk.get(ref.sha256),
      write:async(ref,data)=>{disk.set(ref.sha256,data.slice())},
    },
    startupDownload:{indices:f.indices,catalog:f.catalog,getPack:f.getPack},
  }
  const cold=await openIndexedRuntime(f.ref,f.get,new AbortController().signal,options)
  cold.runtimeFs.close()
  f.reads.length=f.packReads.length=0
  f.blobs.clear()
  f.blobsByPack.clear()
  const progress=[]
  const warm=await openIndexedRuntime(f.ref,f.get,new AbortController().signal,{
    ...options,startupDownload:{...options.startupDownload,onProgress:p=>progress.push({...p})},
  })
  assert.deepEqual([...f.reads,...f.packReads],[])
  const final=progress.at(-1)
  assert.ok(final.totalBytes>0)
  assert.equal(final.loadedBytes,final.totalBytes)
  assert.equal(final.persistentBytesRead,final.totalBytes)
  assert.deepEqual(Buffer.from(await warm.runtimeFs.open('/all',flags).read(0,f.contents.length)),f.contents)
  warm.runtimeFs.close()
})

test('cancelling startup preparation aborts all four active requests and never starts queued packs',async()=>{
  const f=startupChunkFixture(['abcd','efgh','ijkl'],[[0],[1],[2],[3],[4],[5]])
  const life=new AbortController(),started=[]
  const four=Promise.withResolvers()
  const opening=openIndexedRuntime(f.ref,f.get,life.signal,{startupDownload:{
    indices:f.indices,catalog:f.catalog,getPack:(_pack,signal)=>{
      started.push(signal)
      if(started.length===4)four.resolve()
      return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))
    },
  }})
  await Promise.race([four.promise,opening.then(()=>assert.fail('Runtime opened before the packs were ready'))])
  life.abort()
  await assert.rejects(opening,{name:'AbortError'})
  assert.equal(started.length,4)
  assert.ok(started.every(signal=>signal.aborted))
  assert.deepEqual(f.reads,[f.ref.index.sha256])
})

test('an unrecoverable chunk failure cannot publish a partially prepared filesystem',async()=>{
  const f=startupChunkFixture()
  f.blobs.get(f.chunks[1].sha256)[0]^=1
  await assert.rejects(openIndexedRuntime(f.ref,f.get,new AbortController().signal,{
    startupDownload:{indices:f.indices,catalog:f.catalog,getPack:async()=>{throw new Error('Pack unavailable')}},
  }),/integrity/)
})

test('the progress bar moves within a pack and reaches its exact total only after verification',async()=>{
  const f=startupChunkFixture([],[[0,1,2]]),progress=[]
  const gate=Promise.withResolvers(),transferred=Promise.withResolvers()
  const unpack=f.catalog.packs[0],half=Math.floor(unpack.size/2),totalBytes=f.ref.index.size+unpack.size
  const loading=openIndexedRuntime(f.ref,f.get,new AbortController().signal,{startupDownload:{
    indices:f.indices,catalog:f.catalog,
    getPack:async(pack,_signal,onBytes)=>{
      onBytes(half)
      onBytes(pack.size)
      transferred.resolve()
      await gate.promise
      return f.getPack(pack)
    },
    onProgress:p=>progress.push(p.loadedBytes),
  }})
  await Promise.race([transferred.promise,loading.then(()=>assert.fail('Runtime published before transfer completed'))])
  try {
    assert.ok(progress.includes(f.ref.index.size+half))
    assert.ok(progress.every(bytes=>bytes<totalBytes))
  } finally {
    gate.resolve()
    const runtime=await loading
    runtime.runtimeFs.close()
  }
  assert.equal(progress.at(-1),totalBytes)
})
