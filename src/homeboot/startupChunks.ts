import type {CachedBlob, RuntimeBlob, RuntimeBlobCache, RuntimeBlobReader, StartupReference} from './indexedRuntime.ts'

type Pack = {sha256:string; size:number; chunks:number[]}
export type StartupChunkCatalog = {version:1; indexSha256:string; packs:Pack[]}
export type StartupProgress = (progress:{loadedBytes:number; totalBytes:number; persistentBytesRead:number})=>void
export type StartupDownload = {
  indices:readonly number[]
  catalog?:StartupChunkCatalog
  getPack?:(pack:Pick<Pack,'sha256'|'size'>, signal:AbortSignal, onBytes?:(received:number)=>void)=>Promise<Uint8Array<ArrayBuffer>>
  onProgress?:StartupProgress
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

// Both layouts prepare immutable files into the same resident compressed cache. A
// missing pack replaces its planned bytes with just the canonical files it covered.
type StartupFile = {
  ref:CachedBlob
  read?:RuntimeBlobReader
  verify?:(bytes:Uint8Array<ArrayBuffer>)=>Promise<void>
  retain?:(bytes:Uint8Array<ArrayBuffer>)=>void
  fallback?:()=>RuntimeBlob[]
}
export async function loadStartupFiles(
  files:StartupFile[], index:RuntimeBlob, get:RuntimeBlobReader, cache:RuntimeBlobCache|undefined,
  signal:AbortSignal, prepared:Map<string,Uint8Array<ArrayBuffer>>, persistentBytesRead:number,
  onProgress?:StartupProgress, onFileReady?:(sha256:string)=>void,
  sharedRead?:(ref:RuntimeBlob,read:RuntimeBlobReader)=>ReturnType<typeof readVerifiedBlob>,
){
  const replacements=new Map<string,RuntimeBlob>(),inflight=new Map<string,number>()
  let total=index.size+files.reduce((sum,file)=>sum+file.ref.size,0),loaded=index.size,displayed=loaded
  function progress(){
    signal.throwIfAborted()
    if(total>512*1024**2)throw Error('The compressed Pwndbg startup files exceed the 512 MiB session limit.')
    if(!onProgress)return
    let current=loaded
    for(const bytes of inflight.values())current+=bytes
    displayed=loaded===total?total:Math.min(total-1,Math.max(displayed,current))
    onProgress({loadedBytes:displayed,totalBytes:total,persistentBytesRead})
  }
  async function load(file:StartupFile){
    const {ref}=file,id=ref.sha256
    const read:RuntimeBlobReader=(blob,abort)=>(file.read??get)(blob,abort,received=>{
      if(signal.aborted||!Number.isFinite(received))return
      inflight.set(id,Math.max(0,Math.min(received,ref.size)));progress()
    })
    let result
    try{
      result=await (sharedRead?sharedRead(ref,read):readVerifiedBlob(ref,read,signal,cache,file.verify))
    }catch(error){
      inflight.delete(id)
      signal.throwIfAborted()
      if(!file.fallback)throw error
      total-=ref.size
      for(const replacement of file.fallback()){
        if(!prepared.has(replacement.sha256)&&!replacements.has(replacement.sha256)){
          replacements.set(replacement.sha256,replacement)
          total+=replacement.size
        }
      }
      progress()
      return
    }
    signal.throwIfAborted()
    if(file.retain)file.retain(result.bytes)
    else prepared.set(ref.sha256,result.bytes)
    onFileReady?.(ref.sha256)
    inflight.delete(id)
    loaded+=ref.size
    if(result.persistent)persistentBytesRead+=ref.size
    progress()
  }
  progress()
  async function run(batch:StartupFile[]){
    let next=0
    async function worker(){
      while(next<batch.length){signal.throwIfAborted();await load(batch[next++])}
    }
    await Promise.all(Array.from({length:Math.min(4,batch.length)},worker))
  }
  await run(files)
  const recovery:StartupFile[]=[]
  for(const ref of replacements.values()){
    // A successful page pack can also be an entire canonical block.
    if(prepared.has(ref.sha256)){total-=ref.size;progress()}
    else recovery.push({ref})
  }
  await run(recovery)
  signal.throwIfAborted()
  return {totalBytes:total,persistentBytesRead}
}

export function startupChunkFiles(options:StartupDownload,index:RuntimeBlob,chunks:RuntimeBlob[],prepared:Map<string,Uint8Array<ArrayBuffer>>,signal:AbortSignal):StartupFile[]{
  const seen=new Map<string,RuntimeBlob>(),unique=new Set<number>()
  for(const i of options.indices){
    if(!Number.isSafeInteger(i)||i<0||i>=chunks.length)throw Error('Invalid Pwndbg startup chunk index.')
    const chunk=chunks[i],previous=seen.get(chunk.sha256)
    if(previous){
      if(previous.size!==chunk.size||previous.rawSize!==chunk.rawSize)throw Error('Inconsistent Pwndbg chunk metadata.')
    }else{seen.set(chunk.sha256,chunk);unique.add(i)}
  }
  const getPack=options.getPack
  const packs=getPack&&validPacks(options.catalog,index.sha256,chunks,unique)
  if(!getPack||!packs)return Array.from(seen.values(),ref=>({ref}))
  return packs.map(pack=>{
    const members=pack.chunks.map(i=>chunks[i])
    return {
      ref:{sha256:pack.sha256,size:pack.size,rawSize:pack.size,kind:'pack'},
      read:(_,abort,onBytes)=>getPack(pack,abort,onBytes),
      verify:async bytes=>{
        let offset=0
        for(const chunk of members){
          signal.throwIfAborted()
          await checkBlob(chunk,bytes.subarray(offset,offset+chunk.size))
          offset+=chunk.size
        }
      },
      retain:bytes=>{
        let offset=0
        for(const chunk of members){
          prepared.set(chunk.sha256,bytes.subarray(offset,offset+chunk.size))
          offset+=chunk.size
        }
      },
      fallback:()=>members,
    }
  })
}

export function startupPageFiles(packs:StartupReference['packs'],pageSize:number,chunkSize:number,chunks:RuntimeBlob[],unavailable:Set<string>):StartupFile[]{
  return packs.map(pack=>({
    ref:pack,
    fallback:()=>{
      unavailable.add(pack.sha256)
      const members=new Set<RuntimeBlob>()
      for(const page of pack.pages){
        const first=Math.floor(page*pageSize/chunkSize)
        const end=Math.min(chunks.length,Math.ceil((page+1)*pageSize/chunkSize))
        for(let i=first;i<end;i++)members.add(chunks[i])
      }
      return [...members]
    },
  }))
}
