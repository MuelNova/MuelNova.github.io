// A single-file build of the homepage. Only the asset source changes: Linux,
// memory reads/writes, and the React controls are the same as the hosted page.
import {createHash} from 'node:crypto'
import {mkdir,readFile,rename,rm,stat} from 'node:fs/promises'
import {createWriteStream} from 'node:fs'
import {Readable} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {skyDefine} from '../../scripts/starlight.ts'
import {collectEmbeddedBlobs,encodeEmbeddedFile} from './embedded-assets.mjs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
import {build} from 'esbuild'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import autoprefixer from 'autoprefixer'

const root=fileURLToPath(new URL('../../',import.meta.url))
const args=process.argv.slice(2), external=args.includes('--external-runtime')
if(args.some(a=>a.startsWith('--')&&a!=='--external-runtime')||args.filter(a=>!a.startsWith('--')).length>1)
  throw Error('Usage: node experiments/preview/home-live.mjs [--external-runtime] [output.html]')
const output=path.resolve(args.find(a=>!a.startsWith('--'))??path.join(root,external?'dist/pwndbg-launcher.html':'dist/home-live.html'))
const src=path.join(root,'src')
const req=createRequire(import.meta.url)
const pkgDir=path.dirname(req.resolve('unkernel/package.json'))
const read=f=>readFile(path.join(root,f))
const runtimeDir='public/lab/gdb-runtime/'
let runtime, sourceInfo, files=[]
if(!external){
  try {
    const [manifest,info]=await Promise.all(['manifest.json','SOURCE.txt'].map(name=>read(runtimeDir+name)))
    runtime=JSON.parse(manifest)
    sourceInfo=info.toString()
    if(runtime.indexed){
      files=await collectEmbeddedBlobs(path.join(root,runtimeDir),runtime.indexed)
    }else{
      if(runtime.launcher!=='/usr/bin/zm-pwndbg')throw Error('Missing the Pwndbg guest launcher.')
      files=[{id:'gdb-overlay',ref:runtime,path:path.join(root,runtimeDir,'root.tar.gz')}]
    }
  } catch(e) {if(e.code==='ENOENT')throw Error('Prepare the Pwndbg runtime or use --external-runtime. Missing: '+e.path);throw e}
}
const target={executable:'zm.md',source:'zm.c',initialStop:'attach',restartStop:'_start'}
const [pkg,installed,kernel,elf,guestSource,pdf,txt,favicon,...licenses]=await Promise.all([
  read('package.json'),readFile(path.join(pkgDir,'package.json')),readFile(req.resolve('unkernel/unkernel.wasm')),
  ...['public/lab/'+target.executable,'public/lab/'+target.source,'public/cv.pdf','public/cv.txt','public/favicon.svg'].map(read),
  ...['LICENSE','LICENSE-MIT','THIRD-PARTY.md'].map(n=>readFile(path.join(pkgDir,n),'utf8')),
])
if(JSON.parse(pkg).dependencies.unkernel!==JSON.parse(installed).version)throw Error('Unexpected unkernel version')
if(elf.readUInt32BE(0)!==0x7f454c46 || elf.readUInt16LE(18)!==183)throw Error('Expected the ARM64 zm.md executable')
let embeddedLoaderUsed=false
const data=(mime,b)=>'data:'+mime+';base64,'+b.toString('base64')
const {outputFiles}=await build({
  stdin:{resolveDir:root,loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client'
    import {MemoryRouter} from 'react-router'
    import {MotionProvider} from '@/components/MotionProvider'
    import Home from '@/pages/Home'
    import '@/index.css'
    createRoot(document.getElementById('root')).render(<MemoryRouter><MotionProvider><Home/></MotionProvider></MemoryRouter>)
  `},
  alias:{'@':src},jsx:'automatic',platform:'browser',format:'iife',target:'es2022',bundle:true,minify:true,write:false,outdir:'bundle',
  define:{'process.env.NODE_ENV':'"production"','import.meta.url':'document.baseURI',...skyDefine()},
  plugins:[{name:'local-resources',setup(b){
    b.onResolve({filter:/\?raw$/},a=>({path:path.resolve(a.resolveDir,a.path.slice(0,-4)),namespace:'raw'}))
    b.onLoad({filter:/.*/,namespace:'raw'},async a=>({contents:await readFile(a.path,'utf8'),loader:'text'}))
    b.onLoad({filter:/\/src\/index\.css$/},async a=>({contents:(await postcss([tailwindcss(path.join(root,'tailwind.config.js')),autoprefixer()]).process(await readFile(a.path,'utf8'),{from:a.path})).css,loader:'css',resolveDir:src}))
    b.onLoad({filter:/[/\\]homeboot[/\\]gdbAssets\.ts$/},()=> {
      embeddedLoaderUsed=true
      return {loader:'ts',resolveDir:root,contents:`
      import {readEmbedded} from './experiments/preview/browser-embedded.ts'
      import {offlineLoaders} from './experiments/preview/offline-gdb-assets.ts'
      ${external?"import {pickArchive} from './experiments/preview/pick-pwndbg.ts'":''}
      ${runtime?.indexed?"import {openIndexedRuntime} from './src/homeboot/indexedRuntime.ts'":''}
      export const {loadDaemonAssets,loadGdbAssets}=offlineLoaders(async(signal,report)=>{
        signal.throwIfAborted()
        if(typeof WebAssembly==='undefined'||typeof WebAssembly.Suspending!=='function')throw Error('This browser cannot run Linux.')
        report({stage:'assets',detail:'Reading local Linux kernel',loadedBytes:0,totalBytes:${kernel.length}})
        const [sdk,elf,sourceBytes,kernelBytes]=await Promise.all([import('unkernel/web'),readEmbedded('zm-elf',signal),
          readEmbedded('zm-source',signal),readEmbedded('home-kernel',signal,(n,total)=>report({stage:'assets',detail:'Reading local Linux kernel',loadedBytes:n,totalBytes:total}))])
        signal.throwIfAborted()
        return {elf,source:new TextDecoder().decode(sourceBytes),
          sdk:{checkSupport:sdk.checkSupport,createKernel:opts=>sdk.createKernel({...opts,kernel:kernelBytes})}}
      },async(signal,report)=>{
        signal.throwIfAborted()
        ${external?`report({stage:'assets',detail:'Choose a local Pwndbg archive'})
        const archive=await pickArchive(signal)`:runtime?.indexed?`report({stage:'assets',detail:'Opening local runtime index'})
        const archive=await openIndexedRuntime(${JSON.stringify(runtime.indexed)},
          (blob,active)=>readEmbedded('runtime-'+blob.sha256,active),signal)`:`report({stage:'assets',detail:'Reading local runtime archive'})
        const archive={overlay:await readEmbedded('gdb-overlay',signal,(n,total)=>report({stage:'assets',detail:'Reading local runtime archive',loadedBytes:n,totalBytes:total})),variant:'overlay'}`}
        return archive
      })
    `}
    })
    b.onLoad({filter:/\/src\/sections\/CliSection\.tsx$/},async a=>{
      const source=(await readFile(a.path,'utf8')).replace('fetch("/cv.pdf", { method: "HEAD" })',`Promise.resolve({ok:true,headers:new Headers({'content-length':'${pdf.length}'})})`)
        .replace('href="/cv.pdf"','href='+JSON.stringify(data('application/pdf',pdf))).replace('href={profile.cvTxt}','download="cv.txt" href='+JSON.stringify(data('text/plain',txt)))
      return {contents:source,loader:'tsx',resolveDir:path.dirname(a.path)}
    })
  }}],
})
if(!embeddedLoaderUsed) throw Error('Homepage did not import the GNU GDB session. The old preview was left intact.')
const js=outputFiles.find(f=>f.path.endsWith('.js')).text.replace(/<\/script/gi,'<\\/script')
const css=outputFiles.find(f=>f.path.endsWith('.css')).text.replace(/<\/style/gi,'<\\/style')
const hash=createHash('sha256').update(js).digest('base64')
const version=JSON.parse(installed).version
const notices=JSON.stringify({package:'unkernel',version,target,source:'https://github.com/pithings/unkernel/tree/v'+version,
  debugger:external?{mode:'local file'}:{manifest:runtime,source:sourceInfo},
  notices:Object.fromEntries(['LICENSE','LICENSE-MIT','THIRD-PARTY.md'].map((n,i)=>[n,licenses[i]]))}).replace(/</g,'\\u003c')
const header=`<!doctype html><html lang="en" data-motion="on"${external?' data-local-runtime':''}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="theme-color" content="#0b0713"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'"><title>MuelNova — zm.md</title><link rel="icon" href="${data('image/svg+xml',favicon)}"><style>${css}</style></head><body><div id="root"></div><script type="application/json" id="licenses">${notices}</script><script>${js}</script>`
async function* html(){
  yield header
  for(const [id,bytes] of [['zm-elf',elf],['zm-source',guestSource],['home-kernel',kernel]]){
    yield '<script type="application/octet-stream" id="'+id+'">'
    yield bytes.toString('base64')
    yield '</script>'
  }
  for(const file of files)yield* encodeEmbeddedFile(file)
  yield '</body></html>\n'
}
await mkdir(path.dirname(output),{recursive:true})
const temporary=output+'.'+process.pid+'.tmp'
try { await pipeline(Readable.from(html()),createWriteStream(temporary,{flags:'wx'}));await rename(temporary,output) } finally { await rm(temporary,{force:true}) }
console.log(output,(await stat(output)).size,'bytes, unkernel',version,external?'(choose a local Pwndbg package)':runtime.indexed?'(indexed Pwndbg)':'(bundled Pwndbg)')
