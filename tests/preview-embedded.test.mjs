import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {gzipSync} from 'node:zlib'
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {collectEmbeddedBlobs,encodeVerifiedTag} from '../experiments/preview/embedded-assets.mjs'
import {readEmbedded} from '../experiments/preview/browser-embedded.ts'

const sha = b => createHash('sha256').update(b).digest('hex')
const encode=async (parts,ref)=>{let text='';for await(const s of encodeVerifiedTag('unit',parts,ref))text+=s;return text}
test('streaming export preserves base64 tails, verifies length and rejects same-size corrupt content',async()=>{
  const data=Buffer.from('content-addressed blocks')
  for (const width of [1,2,3,4,7,18]){
    const parts=[]
    for(let i=0;i<data.length;i+=width)parts.push(data.subarray(i,i+width))
    const text=await encode(parts,{sha256:sha(data),size:data.length})
    assert.equal(text,'<script type="application/octet-stream" id="unit">'+data.toString('base64')+'</script>')
  }
  await assert.rejects(encode([data],{sha256:sha(data),size:data.length+1}),/Stale or truncated/)
  await assert.rejects(encode([data],{sha256:'0'.repeat(64),size:data.length}),/Stale or truncated/)
})
test('indexed export uses only the referenced blocks once and verifies the index',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'zm-export-test-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await mkdir(join(dir,'indexed'))
  const ref={sha256:sha('a'),size:2,rawSize:1}
  const raw=Buffer.from(JSON.stringify({chunks:[ref,ref]}))
  const compressed=gzipSync(raw), index={sha256:sha(compressed),size:compressed.length,rawSize:raw.length}
  await writeFile(join(dir,'indexed',index.sha256+'.gz.bin'),compressed)
  await writeFile(join(dir,'indexed','old-file.gz.bin'),'unused')
  const blobs=await collectEmbeddedBlobs(dir,{version:1,index})
  assert.deepEqual(blobs.map(item=>item.id),['runtime-'+index.sha256,'runtime-'+ref.sha256])
  await assert.rejects(collectEmbeddedBlobs(dir,{version:1,index:{...index,size:index.size+1}}),/match/)
})
test('local payload reader touches only the requested tag, supports cancellation and reports actual bytes',async t=>{
  const seen=[], raw=Buffer.alloc(1024*1024,23), doc=new EventTarget()
  const prior=globalThis.document, priorObserver=globalThis.MutationObserver
  doc.readyState='loading';doc.body={}
  let finished=false, change, observers=0
  const tag={get nextSibling(){return finished ? {} : null},textContent:raw.toString('base64')}
  doc.getElementById=id=>{seen.push(id);return id==='runtime-a'?tag:null}
  globalThis.document=doc
  globalThis.MutationObserver=class {
    constructor(cb){change=cb}
    observe(){observers++}disconnect(){observers--}
  }
  t.after(()=>{
    if(prior===undefined)delete globalThis.document;else globalThis.document=prior
    if(priorObserver===undefined)delete globalThis.MutationObserver;else globalThis.MutationObserver=priorObserver
  })
  const ctrl=new AbortController(), waiter=readEmbedded('runtime-a',ctrl.signal);ctrl.abort()
  await assert.rejects(waiter,{name:'AbortError'});assert.equal(observers,0)
  const signal=new AbortController().signal, early=readEmbedded('runtime-a',signal)
  assert.equal(observers,1)
  finished=true;change()
  assert.ok(raw.equals(await early));assert.equal(observers,0)
  assert.equal(doc.readyState,'loading','One requested file is available before the rest of the document')
  doc.readyState='complete';seen.length=0
  const bytes=[], decoded=await readEmbedded('runtime-a',signal,(loaded,total)=>bytes.push([loaded,total]))
  assert.ok(raw.equals(decoded));assert.deepEqual(bytes.at(-1),[raw.length,raw.length])
  assert.deepEqual(seen,['runtime-a'])
  await assert.rejects(readEmbedded('not-found',signal),/Missing local preview asset/)
})

test('ordinary offline browsing only decodes common bytes and debuggers reuse the resident kernel',async()=>{
  const {offlineLoaders}=await import('../experiments/preview/offline-gdb-assets.ts')
  let reads=0,pickers=0,resume
  const kernel={}
  const loader=offlineLoaders(async(signal,report)=>{
    reads++
    report({loadedBytes:1})
    if(reads===1)await new Promise(r=>{resume=r})
    signal.throwIfAborted()
    return {kernel}
  },async()=>{pickers++;return {debugger:true}})
  const resident=new AbortController(),progress=[]
  const first=loader.loadDaemonAssets(resident.signal,e=>progress.push(e))
  assert.deepEqual(progress,[{loadedBytes:1}])
  assert.equal(pickers,0,'No Pwndbg index or file picker on ordinary visits')
  const repeated=loader.loadDaemonAssets(resident.signal)
  assert.equal(reads,1);resume()
  assert.equal((await first).kernel,(await repeated).kernel)
  const assets=await loader.loadGdbAssets(resident.signal)
  assert.equal(assets.kernel,kernel);assert.equal(assets.debugger,true)
  assert.equal(reads,1);assert.equal(pickers,1)
  resident.abort()
  const newRun=new AbortController()
  await loader.loadDaemonAssets(newRun.signal)
  assert.equal(reads,2,'The new daemon has its own kernel lifetime')
  assert.equal(pickers,1);newRun.abort()
})

test('failed or canceled common loads do not poison a later offline visit',async()=>{
  const {offlineLoaders}=await import('../experiments/preview/offline-gdb-assets.ts')
  let n=0, pending
  const loader=offlineLoaders(async signal=>{
    if(++n===1)throw Error('test read failed')
    if(n===2)return new Promise((_,reject)=>{pending=signal;signal.addEventListener('abort',()=>reject(signal.reason))})
    return {ok:true}
  },async()=>{throw Error('The daemon must not open a debugger package')})
  const life=new AbortController()
  await assert.rejects(loader.loadDaemonAssets(life.signal),/test read failed/)
  const p=loader.loadDaemonAssets(life.signal)
  await Promise.resolve();life.abort()
  await assert.rejects(p,{name:'AbortError'});assert.equal(pending.aborted,true)
  const third=new AbortController()
  assert.deepEqual(await loader.loadDaemonAssets(third.signal),{ok:true})
  third.abort()
})
