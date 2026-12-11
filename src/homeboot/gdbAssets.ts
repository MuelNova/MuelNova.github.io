import {getLiveAvailability,type SDK} from '../lib/guestRuntime.ts'
import type {StartupUpdate} from './gdbTypes.ts'
import type {openIndexedRuntime,IndexedReference,StartupReference} from './indexedRuntime.ts'
import {browserBlobCache} from './gdbBlobCache.ts'
import {gdbStartupProfile} from './gdbStartupProfile.ts'
import {dataSaverEnabled} from './debuggerPrewarm.ts'
type CommonAssets = {sdk:SDK; elf:Uint8Array; source:string}
export type GdbAssets = CommonAssets & ({overlay:Uint8Array; variant?:'overlay'|'portable'} | Awaited<ReturnType<typeof openIndexedRuntime>>)
type Part = {file:string;size:number;sha256:string}
type Manifest = {version:number;size:number;sha256:string;parts:Part[];indexed?:IndexedReference;startup?:StartupReference}
declare const __ZM_STARTUP_PACKS_SHA256__:string
async function digest(bytes:Uint8Array<ArrayBuffer>){
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
}
async function trustedStartup(plan:StartupReference|undefined){
  if(!plan||typeof __ZM_STARTUP_PACKS_SHA256__==='undefined'||!__ZM_STARTUP_PACKS_SHA256__)return
  // The bundled fingerprint binds page offsets and pack hashes to this build's verified files.
  const actual=await digest(new TextEncoder().encode(JSON.stringify(plan)))
  return actual===__ZM_STARTUP_PACKS_SHA256__?plan:undefined
}
type Report=(e:StartupUpdate)=>void
async function getLab(path:string,abort:AbortSignal,immutable=false){
  const r=await fetch('/lab/'+path,{signal:abort,cache:immutable?'force-cache':'default'})
  if(!r.ok || r.headers.get('content-type')?.includes('text/html'))throw Error(path.includes('gdb-runtime')?'Pwndbg is missing from this build.':'Could not load '+path+'.')
  return r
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
  const get=(path:string,abort=signal,immutable=false)=>getLab(path,abort,immutable)
  async function bundle(){
    // The resident page needs only its ELF and source. Fetch the filesystem
    // reader alongside the manifest when a debugger is requested.
    report?.({stage:'assets',detail:'Loading the Pwndbg manifest'})
    const [m, {openIndexedRuntime}]=await Promise.all([
      get('gdb-runtime/manifest.json').then(response=>response.json() as Promise<Manifest>),
      import('./indexedRuntime.ts'),
    ])
    if(m.version===1&&m.indexed){
      // Immutable filenames enable HTTP cache reuse across fresh guests.
      // Use this indexed manifest as published: never hide a corrupted chunk.
      report?.({stage:'download',detail:'Reading runtime index'})
      const startup=await trustedStartup(m.startup)
      const generation=startup?__ZM_STARTUP_PACKS_SHA256__:m.indexed.index?.sha256
      const indexed=await openIndexedRuntime(m.indexed,async(blob,abort)=>{
        const raw=await (await get('gdb-runtime/indexed/'+blob.sha256+'.gz.bin',abort,true)).arrayBuffer()
        return new Uint8Array(raw)
      },signal,{startup,blobCache:browserBlobCache(generation)})
      report?.({stage:'verify',detail:'Runtime index verified',loadedBytes:m.indexed.index.size,totalBytes:m.indexed.index.size})
      if (!dataSaverEnabled(globalThis.navigator)) {
        if(indexed.hasStartupPages)void indexed.prefetchStartupPages()
        else if(indexed.indexSha256===gdbStartupProfile.indexSha256)void indexed.prefetchChunks(gdbStartupProfile.chunks)
      }
      return indexed
    }
    if(m.version!==1||!Number.isSafeInteger(m.size)||m.size<=0||m.size>512*1024**2||!Array.isArray(m.parts)||!m.parts.length||
      m.parts.length>128||!m.parts.every((p,i)=>p.file==='part-'+String(i).padStart(3,'0')+'.bin' && Number.isSafeInteger(p.size) && p.size>0 && p.size<=24*1024**2 && /^[a-f0-9]{64}$/.test(p.sha256))||
      m.parts.reduce((n,p)=>n+p.size,0)!==m.size)throw Error('Invalid Pwndbg package manifest.')
    const result=new Uint8Array(m.size)
    let offset=0
    report?.({stage:'download',loadedBytes:0,totalBytes:m.size})
    for(const part of m.parts){
      const bytes=new Uint8Array(await (await get('gdb-runtime/'+part.file)).arrayBuffer())
      if(bytes.length!==part.size||await digest(bytes)!==part.sha256)throw Error('Pwndbg package integrity check failed.')
      result.set(bytes,offset);offset+=bytes.length
      report?.({stage:'download',loadedBytes:offset,totalBytes:m.size})
    }
    report?.({stage:'verify',loadedBytes:offset,totalBytes:m.size})
    if(result[0]!==31||result[1]!==139||await digest(result)!==m.sha256)throw Error('Invalid Pwndbg archive.')
    return {overlay:result,variant:'overlay' as const}
  }
  // A running page already has the SDK, ELF and matching source. Attaching
  // must use that exact set even if a deploy has changed the HTTP responses.
  const [common,runtime]=await Promise.all([resident??loadDaemonAssets(signal),bundle()])
  return {...common,...runtime}
}
