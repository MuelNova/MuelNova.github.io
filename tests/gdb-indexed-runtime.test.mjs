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
  return {blobs,reads,chunks,get,manifest,reference}
}
test('indexed Fs reads only metadata on open and actual requested data, enforcing immutable bounded caching',async()=>{
  const f=fixture(), r=f.reference(),life=new AbortController()
  const {runtimeFs:fs,stats}=await openIndexedRuntime(r,f.get,life.signal,{cacheBytes:4,compressedCacheBytes:0})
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
