// Read-only 9p export of the official Linux ARM64 portable distribution.
// File metadata is small and shared eagerly. File bodies are fetched, checked
// and inflated on guest reads. Startup hints can fetch compressed bytes early.
import type {Fs,FsAttr,FsDirEntry} from 'unkernel'
import {loadStartupFiles,readVerifiedBlob,startupChunkFiles,startupPageFiles,type StartupDownload,type StartupProgress} from './startupChunks.ts'
export type {StartupChunkCatalog} from './startupChunks.ts'

export type RuntimeBlob = {sha256:string; size:number; rawSize:number}
export type IndexedReference = {version:1; index:RuntimeBlob}
export type StartupReference = {version:1;indexSha256:string;pageSize:number;packs:(RuntimeBlob & {pages:number[]})[]}
export type CachedBlob = RuntimeBlob & {kind?:'pack'}
export interface RuntimeBlobCache {
  read(ref:CachedBlob):Promise<Uint8Array<ArrayBuffer>|undefined>
  write(ref:CachedBlob,bytes:Uint8Array<ArrayBuffer>):Promise<void>
}
type RuntimeOptions = {prepareStartupPages?:{onProgress?:StartupProgress;overlap?:boolean};startupDownload?:StartupDownload;blobCache?:RuntimeBlobCache;cacheBytes?:number;compressedCacheBytes?:number;startup?:StartupReference;onReadRange?:(offset:number,length:number)=>void}
export type RuntimeBlobReader = (ref:RuntimeBlob, signal:AbortSignal, onBytes?:(received:number)=>void)=>Promise<Uint8Array<ArrayBuffer>>
type Item = ['d',number] | ['f',number,number,number] | ['l',number,string] | ['h',string]
type Index = {version:1;chunkSize:number;total:number;interp:string;chunks:RuntimeBlob[];entries:Record<string,Item>}
const MAX_INDEX=48*1024**2, MAX_CHUNK=4*1024**2
const whole=(n:unknown,max:number):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=max
const validPath=(s:unknown):s is string=>typeof s==='string'&&s[0]==='/'&&!s.includes('\0')&&!s.includes('\\')&&
  (s==='/'||s.slice(1).split('/').every(p=>p&&p!=='.'&&p!=='..'))
function validBlob(b:RuntimeBlob,max:number){return b&&/^[0-9a-f]{64}$/.test(b.sha256)&&whole(b.rawSize,max)&&
  b.rawSize>0&&whole(b.size,max+65536)&&b.size>0}
const fsError=(code:string)=>Object.assign(new Error(code),{code})
const bad=()=>new Error('Invalid indexed Pwndbg runtime.')

async function inflate(ref:RuntimeBlob,bytes:Uint8Array<ArrayBuffer>,signal:AbortSignal){
  signal.throwIfAborted()
  const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const raw=new Uint8Array(ref.rawSize)
  let i=0
  try {
    for(;;){
      signal.throwIfAborted()
      const {done,value}=await reader.read()
      if(done)break
      if(value.byteLength>raw.length-i)throw bad()
      raw.set(value,i);i+=value.byteLength
    }
    if(i!==raw.length)throw bad()
    return raw
  }catch(e){await reader.cancel(e).catch(()=>{});throw e}finally{reader.releaseLock()}
}

const STARTUP_PAGE_BYTES=32*1024
function startupPlan(startup:StartupReference|undefined, indexHash:string, total:number){
  if(startup?.version!==1||startup.indexSha256!==indexHash||startup.pageSize!==STARTUP_PAGE_BYTES||
      !Array.isArray(startup.packs)||!startup.packs.length||startup.packs.length>64)return
  const pages=new Map<number,{blob:RuntimeBlob;offset:number}>()
  const packs=new Set<string>()
  const last=Math.ceil(total/STARTUP_PAGE_BYTES)-1
  for(const blob of startup.packs){
    if(!validBlob(blob,MAX_CHUNK)||packs.has(blob.sha256)||!Array.isArray(blob.pages)||
        !blob.pages.length||blob.pages.length>MAX_CHUNK/STARTUP_PAGE_BYTES)return
    packs.add(blob.sha256)
    let offset=0
    for(const page of blob.pages){
      if(!whole(page,last)||pages.has(page))return
      pages.set(page,{blob,offset})
      offset+=Math.min(STARTUP_PAGE_BYTES,total-page*STARTUP_PAGE_BYTES)
    }
    if(offset!==blob.rawSize)return
  }
  return {pages,packs,blobs:startup.packs}
}

export async function openIndexedRuntime(ref:IndexedReference,get:RuntimeBlobReader,signal:AbortSignal,options:RuntimeOptions={}){
  if(ref?.version!==1||!validBlob(ref.index,MAX_INDEX))throw bad()
  const stats={bytesLoaded:ref.index.size,chunksLoaded:0,persistentBytesRead:0,cacheHits:0,cachedBytes:0,compressedCacheHits:0,compressedCachedBytes:0,inflations:0}
  async function verified(blob:RuntimeBlob,abort:AbortSignal){
    const {bytes,persistent}=await readVerifiedBlob(blob,get,abort,options.blobCache)
    if(persistent)stats.persistentBytesRead+=bytes.length
    return bytes
  }
  const index:Index=JSON.parse(new TextDecoder().decode(await inflate(ref.index,await verified(ref.index,signal),signal)))
  if(index?.version!==1||!whole(index.chunkSize,MAX_CHUNK)||index.chunkSize<1||!whole(index.total,2500_000_000)||index.total<1||
    !Array.isArray(index.chunks)||index.chunks.length>16384||index.chunks.length!==Math.ceil(index.total/index.chunkSize)||
    !index.chunks.every((b,i)=>validBlob(b,MAX_CHUNK)&&b.rawSize===Math.min(index.total-i*index.chunkSize,index.chunkSize))||
    !index.entries||typeof index.entries!=='object'||Array.isArray(index.entries)||!validPath(index.interp)||!index.interp.startsWith('/opt/pwndbg/'))throw bad()
  const maxBytes=options.cacheBytes??32*1024**2, maxPacked=options.compressedCacheBytes??48*1024**2
  if(!whole(maxBytes,512*1024**2)||!whole(maxPacked,512*1024**2))throw bad()
  const nodes=new Map<string,{item:Item;ino:number}>(), listing=new Map<string,FsDirEntry[]>()
  for(const [path,item] of Object.entries(index.entries)){
    if(nodes.size>=150000||!validPath(path)||!Array.isArray(item))throw bad()
    if(item[0]==='h'){if(!validPath(item[1]))throw bad()}
    else if(!whole(item[1],0o777)||
      !(item[0]==='d'||item[0]==='f'&&whole(item[2],index.total)&&whole(item[3],index.total-item[2])||
        item[0]==='l'&&typeof item[2]==='string'&&item[2].length>0&&!item[2].includes('\0')))throw bad()
    nodes.set(path,{item,ino:nodes.size+1})
    if(item[0]==='d')listing.set(path,[])
  }
  if(!listing.has('/')||!nodes.has('/bin/pwndbg')||!nodes.has(index.interp.slice('/opt/pwndbg'.length)))throw bad()
  index.entries={} // The path map now owns the metadata. Release the duplicate JSON dictionary.
  // Tar hard links name one inode, even when its other name occurs later.
  for(const [path,n] of nodes){
    if(n.item[0]!=='h')continue
    let root=n;const seen=new Set<string>()
    while(root.item[0]==='h'){
      const target=root.item[1]
      if(seen.has(target)||!nodes.has(target))throw bad()
      seen.add(target);root=nodes.get(target)!
    }
    if(root.item[0]!=='f')throw bad()
    nodes.set(path,root)
  }
  const typeOf=(i:Item):FsAttr['type']=>i[0]==='d'?'dir':i[0]==='l'?'symlink':'file'
  for(const [path,{item,ino}] of nodes){
    if(path==='/')continue
    const slash=path.lastIndexOf('/'),parent=listing.get(path.slice(0,slash)||'/')
    if(!parent)throw bad()
    parent.push({name:path.slice(slash+1),type:typeOf(item),ino})
  }
  const startup=options.startupDownload&&!options.prepareStartupPages?undefined:startupPlan(options.startup,ref.index.sha256,index.total)
  const unavailablePacks=new Set<string>()
  const cache=new Map<string,Uint8Array<ArrayBuffer>>(),packed=new Map<string,Uint8Array<ArrayBuffer>>(),pending=new Map<string,Promise<Uint8Array<ArrayBuffer>>>()
  // Startup files stay resident; demand reads use the remaining compressed LRU budget.
  const prepared=new Map<string,Uint8Array<ArrayBuffer>>()
  let preparedBytes=0
  let startupReady:Promise<void>|undefined,cancelPreparation:((cause:unknown)=>void)|undefined
  const waitingPages=new Map<string,{ready:Promise<void>;release:()=>void}>()
  function touch(map:Map<string,Uint8Array<ArrayBuffer>>,key:string){
    const hit=map.get(key);if(hit){map.delete(key);map.set(key,hit)}return hit
  }
  function remember(map:Map<string,Uint8Array<ArrayBuffer>>,key:string,data:Uint8Array<ArrayBuffer>,budget:number,field:'cachedBytes'|'compressedCachedBytes'){
    if(data.length>budget)return
    while(map.size&&stats[field]+data.length>budget){
      const oldest=map.keys().next().value!
      stats[field]-=map.get(oldest)!.length;map.delete(oldest)
    }
    map.set(key,data);stats[field]+=data.length
  }
  const lifetime=new AbortController()
  const verifying=new Map<string,ReturnType<typeof readVerifiedBlob>>(),fromDisk=new Set<string>()
  type Slot={resolve:()=>void;reject:(error:unknown)=>void}
  const demandSlots:Slot[]=[],preloadSlots:Slot[]=[]
  let activeTransfers=0
  async function verifyInSlot(ref:RuntimeBlob,reader:RuntimeBlobReader,demand:boolean){
    if(activeTransfers<4)activeTransfers++
    else await new Promise<void>((resolve,reject)=>(demand?demandSlots:preloadSlots).push({resolve,reject}))
    try{
      const result=await readVerifiedBlob(ref,reader,lifetime.signal,options.blobCache)
      stats.bytesLoaded+=ref.size;stats.chunksLoaded++
      if(result.persistent){stats.persistentBytesRead+=ref.size;fromDisk.add(ref.sha256)}
      else fromDisk.delete(ref.sha256)
      return result
    }finally{
      const next=demandSlots.shift()??preloadSlots.shift()
      if(next)next.resolve()
      else activeTransfers--
    }
  }
  function sharedRead(ref:RuntimeBlob,reader:RuntimeBlobReader,demand=false){
    const key=ref.sha256,bytes=prepared.get(key)??packed.get(key)
    if(bytes)return Promise.resolve({bytes,persistent:fromDisk.has(key)})
    const ongoing=verifying.get(key)
    if(ongoing)return ongoing
    const task=verifyInSlot(ref,reader,demand).finally(()=>verifying.delete(key))
    verifying.set(key,task)
    return task
  }
  const downloads=new Map<string,{task:Promise<Uint8Array<ArrayBuffer>>;speculative:boolean}>()
  const prefetchQueue=new Map<string,RuntimeBlob>()
  let prefetchTask:Promise<void>|undefined
  const cancel=()=>close()
  function close(cause?:unknown){
    lifetime.abort(cause??signal.reason)
    cancelPreparation?.(lifetime.signal.reason)
    waitingPages.clear()
    for(const slot of [...demandSlots.splice(0),...preloadSlots.splice(0)])slot.reject(lifetime.signal.reason)
    verifying.clear();fromDisk.clear()
    signal.removeEventListener('abort',cancel)
    cache.clear();packed.clear();prepared.clear();pending.clear();downloads.clear();prefetchQueue.clear();unavailablePacks.clear()
    stats.cachedBytes=stats.compressedCachedBytes=0
  }
  signal.addEventListener('abort',cancel,{once:true})
  if(signal.aborted)cancel()

  function compressed(blob:RuntimeBlob,speculative:boolean):Promise<Uint8Array<ArrayBuffer>>{
    lifetime.signal.throwIfAborted()
    const key=blob.sha256,hit=prepared.get(key)??touch(packed,key)
    if(hit){if(!speculative)stats.compressedCacheHits++;return Promise.resolve(hit)}
    if(startupReady&&cancelPreparation&&startup?.packs.has(key)&&!unavailablePacks.has(key)){
      // Profiled reads join the page's transfer. Other reads take the next free
      // slot ahead of further speculative packs.
      let waiter=waitingPages.get(key)
      if(!waiter){
        let release!:()=>void
        const ready=new Promise<void>(resolve=>{release=resolve})
        waiter={ready,release};waitingPages.set(key,waiter)
      }
      return Promise.race([waiter.ready,startupReady]).then(()=>{
        lifetime.signal.throwIfAborted()
        const bytes=prepared.get(key)
        if(!bytes)throw Error('Pwndbg page pack was replaced with canonical blocks.')
        if(!speculative)stats.compressedCacheHits++
        return bytes
      })
    }
    const downloading=downloads.get(key)
    if(downloading){
      // A transient prefetch failure still gives the guest its normal read attempt.
      if(!speculative&&downloading.speculative&&!startup?.packs.has(key))return downloading.task.catch(()=>compressed(blob,false))
      return downloading.task
    }
    const early=!!cancelPreparation
    const fetch=early?sharedRead(blob,get,true).then(result=>result.bytes):verified(blob,lifetime.signal)
    const task=fetch.then(bytes=>{
      lifetime.signal.throwIfAborted()
      if(!early){stats.chunksLoaded++;stats.bytesLoaded+=bytes.length}
      if(!prepared.has(key)&&bytes.length<=maxPacked-preparedBytes)remember(packed,key,bytes,maxPacked,'compressedCachedBytes')
      return bytes
    }).finally(()=>downloads.delete(key))
    downloads.set(key,{task,speculative})
    return task
  }

  async function prefetchWorker(){
    for(const [key,blob] of prefetchQueue){
      prefetchQueue.delete(key)
      if(cache.has(key)||packed.has(key)||downloads.has(key))continue
      try{await compressed(blob,true)}catch{
        if(startup?.packs.has(key)&&!lifetime.signal.aborted)unavailablePacks.add(key)
      }
    }
  }

  // Demand reads go directly to compressed(), even while all four workers are busy.
  // Keep each startup working set within the compressed cache; inflate only on use.
  function prefetch(blobs:readonly RuntimeBlob[]):Promise<void>{
    if(lifetime.signal.aborted||!maxPacked)return Promise.resolve()
    let remaining=maxPacked
    for(const blob of blobs){
      const key=blob.sha256
      if(prefetchQueue.has(key)||downloads.has(key)||cache.has(key)||packed.has(key)||unavailablePacks.has(key)||blob.size>remaining)continue
      prefetchQueue.set(key,blob);remaining-=blob.size
    }
    if(!prefetchTask&&prefetchQueue.size){
      prefetchTask=(async()=>{
        do{
          await Promise.all(Array.from({length:Math.min(4,prefetchQueue.size)},prefetchWorker))
        }while(prefetchQueue.size)
        prefetchTask=undefined
      })()
    }
    return prefetchTask??Promise.resolve()
  }

  function prefetchChunks(indices:readonly number[]){
    if(startup||options.startupDownload)return Promise.resolve()
    return prefetch(indices.filter(i=>whole(i,index.chunks.length-1)).map(i=>index.chunks[i]))
  }
  function prefetchStartupPages(){
    return startup&&!options.prepareStartupPages?prefetch(startup.blobs):Promise.resolve()
  }

  function rawBlob(blob:RuntimeBlob):Promise<Uint8Array<ArrayBuffer>>{
    lifetime.signal.throwIfAborted()
    const key=blob.sha256
    const hit=touch(cache,key)
    if(hit){stats.cacheHits++;return Promise.resolve(hit)}
    const ongoing=pending.get(key)
    if(ongoing)return ongoing
    const task=(async()=>{
      const bytes=await compressed(blob,false)
      const raw=await inflate(blob,bytes,lifetime.signal)
      lifetime.signal.throwIfAborted()
      stats.inflations++
      remember(cache,key,raw,maxBytes,'cachedBytes')
      return raw
    })().finally(()=>pending.delete(key))
    pending.set(key,task);return task
  }
  async function readSegment(pos:number,length:number){
    const regular=index.chunks[Math.floor(pos/index.chunkSize)]
    const page=startup?.pages.get(Math.floor(pos/STARTUP_PAGE_BYTES))
    if(page&&!unavailablePacks.has(page.blob.sha256)&&!cache.has(regular.sha256)){
      try{
        const data=await rawBlob(page.blob)
        const within=pos%STARTUP_PAGE_BYTES,start=page.offset+within
        return data.subarray(start,start+Math.min(length,STARTUP_PAGE_BYTES-within))
      }catch{
        lifetime.signal.throwIfAborted()
        // The index refers to the full filesystem independently of these optional copies.
        unavailablePacks.add(page.blob.sha256)
      }
    }
    if(page&&unavailablePacks.has(page.blob.sha256)&&cancelPreparation)await startupReady
    const start=pos%index.chunkSize
    return (await rawBlob(regular)).subarray(start,start+length)
  }
  function node(path:string){const n=nodes.get(path);if(!n)throw fsError('ENOENT');return n}
  const runtimeFs:Fs={
    getattr(path){const {item,ino}=node(path);return {type:typeOf(item),ino,mode:item[1] as number,
      size:item[0]==='f'?item[3]:item[0]==='l'?new TextEncoder().encode(item[2]).length:0,version:1,uid:0,gid:0}},
    readdir(path){node(path);const d=listing.get(path);if(!d)throw fsError('ENOTDIR');return d},
    readlink(path){const {item}=node(path);if(item[0]!=='l')throw fsError('EINVAL');return item[2]},
    open(path,flags){
      const {item}=node(path)
      if(flags.write||flags.truncate||flags.append)throw fsError('EROFS')
      if(item[0]!=='f')throw fsError(item[0]==='d'?'EISDIR':'EINVAL')
      const [, ,offset,size]=item
      return {async read(at,length){
        lifetime.signal.throwIfAborted()
        if(!Number.isSafeInteger(at)||at<0||!Number.isSafeInteger(length)||length<0)throw fsError('EINVAL')
        const n=Math.min(length,Math.max(0,size-at))
        if(!n)return new Uint8Array(0)
        const pos=offset+at
        options.onReadRange?.(pos,n)
        const first=await readSegment(pos,n)
        if(first.length===n)return first
        const out=new Uint8Array(n)
        out.set(first)
        let written=first.length
        while(written<n){
          const next=await readSegment(pos+written,n-written)
          out.set(next,written);written+=next.length
        }
        return out
      }}
    },
    close,
  }
  const eagerPages=!!startup&&!!options.prepareStartupPages
  const hasPreparedStartup=eagerPages||!!options.startupDownload
  async function prepare(){
    const files=eagerPages?startupPageFiles(startup.blobs,STARTUP_PAGE_BYTES,index.chunkSize,index.chunks,unavailablePacks)
      :startupChunkFiles(options.startupDownload!,ref.index,index.chunks,prepared,lifetime.signal)
    const report=eagerPages?options.prepareStartupPages?.onProgress:options.startupDownload?.onProgress
    const {totalBytes,persistentBytesRead}=await loadStartupFiles(files,ref.index,get,options.blobCache,
      lifetime.signal,prepared,stats.persistentBytesRead,report,key=>{
        waitingPages.get(key)?.release()
        waitingPages.delete(key)
      },cancelPreparation?sharedRead:undefined)
    lifetime.signal.throwIfAborted()
    if(!cancelPreparation){
      stats.bytesLoaded=totalBytes;stats.persistentBytesRead=persistentBytesRead
      stats.chunksLoaded=prepared.size
    }
    // Early demand files can already be in the LRU. A recovery block may also
    // have become pinned; account for each resident compressed file once.
    preparedBytes=totalBytes-ref.index.size
    for(const key of prepared.keys())packed.delete(key)
    let resident=preparedBytes
    for(const bytes of packed.values())resident+=bytes.length
    for(const [key,bytes] of packed){
      if(resident<=maxPacked)break
      resident-=bytes.length;packed.delete(key)
    }
    stats.compressedCachedBytes=resident
  }
  if(eagerPages&&options.prepareStartupPages?.overlap){
    startupReady=new Promise<void>((resolve,reject)=>{
      cancelPreparation=reject
      prepare().then(resolve,reject)
    }).catch(error=>{close(error);throw error}).finally(()=>{
      cancelPreparation=undefined
      waitingPages.clear();fromDisk.clear()
    })
    // The mount is already usable; its owner may await completion later.
    void startupReady.catch(()=>{})
  }else if(hasPreparedStartup){
    try{await prepare()}catch(error){close(error);throw error}
  }
  return {variant:'indexed' as const,indexSha256:ref.index.sha256,runtimeFs,interp:index.interp,launcher:'/opt/pwndbg/bin/pwndbg',stats,prefetchChunks,prefetchStartupPages,hasStartupPages:!!startup,hasPreparedStartup,startupReady}
}
