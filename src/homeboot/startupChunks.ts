import type {CachedBlob, RuntimeBlob, RuntimeBlobCache, RuntimeBlobReader} from './indexedRuntime.ts'

type Pack = {sha256:string; size:number; chunks:number[]}
export type StartupChunkCatalog = {version:1; indexSha256:string; packs:Pack[]}
export type StartupDownload = {
  indices:readonly number[]
  catalog?:StartupChunkCatalog
  getPack?:(pack:Pick<Pack,'sha256'|'size'>, signal:AbortSignal, onBytes?:(received:number)=>void)=>Promise<Uint8Array<ArrayBuffer>>
  onProgress?:(progress:{loadedBytes:number; totalBytes:number; persistentBytesRead:number})=>void
}

async function checkBlob(ref:Pick<RuntimeBlob,'size'|'sha256'>,bytes:Uint8Array<ArrayBuffer>){
  if(bytes.byteLength!==ref.size)throw Error('Pwndbg blob size mismatch.')
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('')
  if(hash!==ref.sha256)throw Error('Pwndbg blob integrity check failed.')
}

export async function readVerifiedBlob(
  ref:CachedBlob, get:RuntimeBlobReader, signal:AbortSignal, cache?:RuntimeBlobCache,
  checkContents?:(bytes:Uint8Array<ArrayBuffer>)=>Promise<void>,
){
  signal.throwIfAborted()
  async function verify(bytes:Uint8Array<ArrayBuffer>){
    await checkBlob(ref,bytes)
    signal.throwIfAborted()
    if(checkContents)await checkContents(bytes)
    signal.throwIfAborted()
  }
  if(cache){
    try{
      const saved=await cache.read(ref)
      if(saved){
        await verify(saved)
        return {bytes:saved,persistent:true}
      }
    }catch{ /* Replace an unreadable or damaged disk copy with the verified asset. */ }
    signal.throwIfAborted()
  }
  const bytes=await get(ref,signal)
  await verify(bytes)
  if(cache)await cache.write(ref,bytes).catch(()=>{})
  signal.throwIfAborted()
  return {bytes,persistent:false}
}

// Each pack references a subset of the compiled startup profile.
// Individual chunk digests in the verified filesystem index authenticate the boundaries.
function validPacks(catalog:StartupChunkCatalog|undefined,indexHash:string,chunks:RuntimeBlob[],unique:Set<number>){
  if(catalog?.version!==1||catalog.indexSha256!==indexHash||!Array.isArray(catalog.packs)||
    !catalog.packs.length||catalog.packs.length>unique.size)return
  const left=new Set(unique),packDigests=new Set<string>()
  for(const pack of catalog.packs){
    if(!pack||typeof pack.sha256!=='string'||!/^[a-f0-9]{64}$/.test(pack.sha256)||packDigests.has(pack.sha256)||
      !Array.isArray(pack.chunks)||!pack.chunks.length||pack.chunks.length>left.size||
      !Number.isSafeInteger(pack.size)||pack.size<=0||pack.size>25*1024**2)return
    packDigests.add(pack.sha256)
    let size=0
    for(const i of pack.chunks){
      if(!left.delete(i))return
      size+=chunks[i].size
    }
    if(size!==pack.size)return
  }
  if(!left.size)return catalog.packs
}

export async function loadStartupChunks(
  options:StartupDownload, index:RuntimeBlob, chunks:RuntimeBlob[], get:RuntimeBlobReader, cache:RuntimeBlobCache|undefined,
  signal:AbortSignal, packed:Map<string,Uint8Array<ArrayBuffer>>, persistentBytesRead:number,
){
  const seen=new Map<string,RuntimeBlob>(),unique=new Set<number>()
  let totalBytes=index.size
  for(const i of options.indices){
    if(!Number.isSafeInteger(i)||i<0||i>=chunks.length)throw Error('Invalid Pwndbg startup chunk index.')
    const chunk=chunks[i]
    const previous=seen.get(chunk.sha256)
    if(previous){
      if(previous.size!==chunk.size||previous.rawSize!==chunk.rawSize)throw Error('Inconsistent Pwndbg chunk metadata.')
    }else{
      seen.set(chunk.sha256,chunk);unique.add(i);totalBytes+=chunk.size
    }
  }
  if(totalBytes>512*1024**2)throw Error('The compressed Pwndbg startup files exceed the 512 MiB session limit.')
  let loaded=index.size,displayed=loaded
  const inflight=new Map<string,number>()
  function progress(){
    signal.throwIfAborted()
    if(!options.onProgress)return
    let current=loaded
    for(const bytes of inflight.values())current+=bytes
    // An unsuccessful pack may fall back to its smaller chunks. Count each byte once,
    // and reserve completion for the last verified, retained chunk.
    displayed=Math.max(displayed,loaded===totalBytes?totalBytes:Math.min(current,totalBytes-1))
    options.onProgress({loadedBytes:displayed,totalBytes,persistentBytesRead})
  }
  async function loadChunk(i:number){
    const ref=chunks[i]
    const {bytes,persistent}=await readVerifiedBlob(ref,get,signal,cache)
    signal.throwIfAborted()
    packed.set(ref.sha256,bytes)
    loaded+=ref.size
    if(persistent)persistentBytesRead+=ref.size
    progress()
  }
  const getPack=options.getPack
  async function loadPack(pack:Pack,fetchPack:NonNullable<StartupDownload['getPack']>){
    const ref:CachedBlob={sha256:pack.sha256,size:pack.size,rawSize:pack.size,kind:'pack'}
    const read:RuntimeBlobReader=(_,abort)=>fetchPack(pack,abort,received=>{
      if(signal.aborted||!Number.isFinite(received))return
      inflight.set(pack.sha256,Math.max(0,Math.min(received,pack.size)));progress()
    })
    async function checkChunks(bytes:Uint8Array<ArrayBuffer>){
      let offset=0
      for(const i of pack.chunks){
        signal.throwIfAborted()
        const chunk=chunks[i]
        await checkBlob(chunk,bytes.subarray(offset,offset+chunk.size))
        offset+=chunk.size
      }
    }
    let result
    try{
      result=await readVerifiedBlob(ref,read,signal,cache,checkChunks)
    }catch{
      inflight.delete(pack.sha256)
      signal.throwIfAborted()
      // Missing packs during a rollout can be reconstructed from their canonical files.
      for(const i of pack.chunks)await loadChunk(i)
      return
    }
    signal.throwIfAborted()
    let offset=0
    for(const i of pack.chunks){
      const chunk=chunks[i]
      packed.set(chunk.sha256,result.bytes.subarray(offset,offset+chunk.size))
      offset+=chunk.size
    }
    inflight.delete(pack.sha256)
    loaded+=pack.size
    if(result.persistent)persistentBytesRead+=pack.size
    progress()
  }
  const packs=getPack&&validPacks(options.catalog,index.sha256,chunks,unique)
  const jobs=packs&&getPack?packs.map(pack=>()=>loadPack(pack,getPack)):Array.from(unique,i=>()=>loadChunk(i))
  let next=0
  async function worker(){
    while(next<jobs.length){signal.throwIfAborted();await jobs[next++]()}
  }
  progress()
  await Promise.all(Array.from({length:Math.min(4,jobs.length)},worker))
  signal.throwIfAborted()
  return {totalBytes,persistentBytesRead}
}
