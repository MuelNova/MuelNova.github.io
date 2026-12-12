import {getLiveAvailability,type SDK} from '../lib/guestRuntime.ts'
import type {StartupUpdate} from './gdbTypes.ts'
import type {openIndexedRuntime,IndexedReference,StartupChunkCatalog,StartupReference} from './indexedRuntime.ts'
import {browserBlobCache} from './gdbBlobCache.ts'
import {gdbStartupProfile} from './gdbStartupProfile.ts'
type CommonAssets = {sdk:SDK; elf:Uint8Array; source:string}
export type GdbAssets = CommonAssets & ({overlay:Uint8Array; variant?:'overlay'|'portable'} | Awaited<ReturnType<typeof openIndexedRuntime>>)
type Part = {file:string;size:number;sha256:string}
type Manifest = {version:number;size:number;sha256:string;parts:Part[];indexed?:IndexedReference;startupChunks?:StartupChunkCatalog;startup?:StartupReference}
declare const __ZM_STARTUP_PACKS_SHA256__:string
async function digest(bytes:Uint8Array<ArrayBuffer>){
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
}
// The page numbers define where these bytes appear in the guest filesystem.
async function trustedStartup(plan:StartupReference|undefined){
  if(!plan||typeof __ZM_STARTUP_PACKS_SHA256__==='undefined'||!__ZM_STARTUP_PACKS_SHA256__)return
  const hash=await digest(new TextEncoder().encode(JSON.stringify(plan)))
  return hash===__ZM_STARTUP_PACKS_SHA256__?plan:undefined
}
type Report=(e:StartupUpdate)=>void
async function getLab(path:string,abort:AbortSignal,immutable=false){
  const r=await fetch('/lab/'+path,{signal:abort,cache:immutable?'force-cache':'default'})
  if(!r.ok || r.headers.get('content-type')?.includes('text/html'))throw Error(path.includes('gdb-runtime')?'Pwndbg is missing from this build.':'Could not load '+path+'.')
  return r
}
// A busy connection may queue one pack behind its siblings. Allow one more
// interval for the first byte only if another pack actually made progress.
type PackBatch = {updates:number}
async function readRuntimeFile(path:string, signal:AbortSignal, size?:number, onBytes?:(received:number)=>void, batch?:PackBatch){
  const timeout=new AbortController()
  const active=AbortSignal.any([signal,timeout.signal])
  const initialUpdates=batch?.updates
  let timer:ReturnType<typeof setTimeout>|undefined
  function keepAlive(firstByte=false){
    clearTimeout(timer)
    timer=setTimeout(()=>{
      if(firstByte&&batch&&batch.updates!==initialUpdates)return keepAlive()
      timeout.abort(Error('Pwndbg download stalled. Please retry.'))
    },60_000)
  }
  keepAlive(true)
  try{
    const response=await getLab('gdb-runtime/'+path,active,path.startsWith('indexed/'))
    if(!response.body)throw Error('Empty Pwndbg file: '+path)
    const reader=response.body.getReader()
    const buffer=size===undefined?undefined:new Uint8Array(size)
    const chunks:Uint8Array[]=[]
    let received=0
    try{
      for(;;){
        const {done,value}=await reader.read()
        if(done)break
        if(!value.length)continue
        keepAlive()
        if(batch)batch.updates++
        if(buffer){
          if(received+value.length>buffer.length)throw Error('Pwndbg blob size mismatch.')
          buffer.set(value,received)
        }else chunks.push(value)
        received+=value.length
        onBytes?.(received)
      }
    }catch(error){
      await reader.cancel(error).catch(()=>{})
      throw error
    }finally{reader.releaseLock()}
    active.throwIfAborted()
    if(buffer){
      if(received!==buffer.length)throw Error('Pwndbg blob size mismatch.')
      return buffer
    }
    const data=new Uint8Array(received)
    let offset=0
    for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.length}
    return data
  }finally{clearTimeout(timer)}
}
export async function loadDaemonAssets(signal:AbortSignal,report?:Report):Promise<CommonAssets>{
  report?.({stage:'check'})
  const status=await getLiveAvailability(signal)
  if(!status.available)throw Error(status.reason)
  report?.({stage:'assets',detail:'Reading zm.md'})
  const url='/lab/runtime/web.mjs'
  const [sdk,elf,source]=await Promise.all([import(/* @vite-ignore */ url) as Promise<SDK>,
    getLab('zm.md',signal).then(r=>r.arrayBuffer()).then(b=>new Uint8Array(b)),getLab('zm.c',signal).then(r=>r.text())])
  if(elf[0]!==127||elf[1]!==69||elf[2]!==76||elf[3]!==70)throw Error('Invalid zm.md executable.')
  return {sdk,elf,source}
}
export async function loadGdbAssets(signal:AbortSignal,report?:Report,resident?:CommonAssets):Promise<GdbAssets>{
  signal.throwIfAborted()
  async function bundle(){
    // The resident page needs only its ELF and source. Fetch the filesystem
    // reader alongside the manifest when a debugger is requested.
    report?.({stage:'assets',detail:'Loading the Pwndbg manifest'})
    const [m, {openIndexedRuntime}]=await Promise.all([
      readRuntimeFile('manifest.json',signal).then(bytes=>JSON.parse(new TextDecoder().decode(bytes)) as Manifest),
      import('./indexedRuntime.ts'),
    ])
    if(m.version===1&&m.indexed){
      report?.({stage:'download',detail:'Reading runtime index'})
      const startup=await trustedStartup(m.startup)
      const batch:PackBatch={updates:0}
      const packs=new Set(startup?.packs.map(pack=>pack.sha256))
      let plannedBytes:number|undefined
      const onProgress=(progress:Pick<StartupUpdate,'loadedBytes'|'totalBytes'|'persistentBytesRead'>)=>{
        plannedBytes??=progress.totalBytes
        // Only replacement blocks can change the total after the first report.
        const detail=progress.totalBytes!==plannedBytes
          ?'Loading startup files with fallback blocks':'Loading Pwndbg startup files'
        report?.({stage:'download',detail,...progress})
      }
      return openIndexedRuntime(m.indexed,
        (blob,abort,onBytes)=>readRuntimeFile('indexed/'+blob.sha256+'.gz.bin',abort,blob.size,onBytes,
          packs.has(blob.sha256)?batch:undefined),
        signal,{
          blobCache:browserBlobCache(m.indexed.index?.sha256),
          startup,prepareStartupPages:startup?{overlap:true,onProgress}:undefined,
          startupDownload:!startup&&m.indexed.index?.sha256===gdbStartupProfile.indexSha256?{
            indices:gdbStartupProfile.chunks,
            catalog:m.startupChunks,
            getPack:(pack,abort,onBytes)=>readRuntimeFile('indexed/'+pack.sha256+'.pack.bin',abort,pack.size,onBytes),
            onProgress,
          }:undefined,
        })
    }
    if(m.version!==1||!Number.isSafeInteger(m.size)||m.size<=0||m.size>512*1024**2||!Array.isArray(m.parts)||!m.parts.length||
      m.parts.length>128||!m.parts.every((p,i)=>p.file==='part-'+String(i).padStart(3,'0')+'.bin' && Number.isSafeInteger(p.size) && p.size>0 && p.size<=24*1024**2 && /^[a-f0-9]{64}$/.test(p.sha256))||
      m.parts.reduce((n,p)=>n+p.size,0)!==m.size)throw Error('Invalid Pwndbg package manifest.')
    const result=new Uint8Array(m.size)
    let offset=0
    report?.({stage:'download',loadedBytes:0,totalBytes:m.size})
    for(const part of m.parts){
      const bytes=await readRuntimeFile(part.file,signal,part.size,received=>{
        if(received<part.size)report?.({stage:'download',loadedBytes:offset+received,totalBytes:m.size})
      })
      if(bytes.length!==part.size||await digest(bytes)!==part.sha256)throw Error('Pwndbg package integrity check failed.')
      result.set(bytes,offset);offset+=bytes.length
      if(offset<m.size)report?.({stage:'download',loadedBytes:offset,totalBytes:m.size})
    }
    report?.({stage:'verify',detail:'Verifying the Pwndbg archive'})
    if(result[0]!==31||result[1]!==139||await digest(result)!==m.sha256)throw Error('Invalid Pwndbg archive.')
    report?.({stage:'verify',loadedBytes:offset,totalBytes:m.size})
    return {overlay:result,variant:'overlay' as const}
  }
  // A running page already has the SDK, ELF and matching source. Attaching
  // must use that exact set even if a deploy has changed the HTTP responses.
  const [common,runtime]=await Promise.all([resident??loadDaemonAssets(signal),bundle()])
  return {...common,...runtime}
}
