// Bundle the real homepage, workbench and lab into one offline HTML export.
// Run after npm install: node experiments/preview/remix.mjs [output.html].
// ZM_NODE_MODULES and ZM_TAILWIND_MODULES may select preinstalled local copies.
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {runInNewContext} from 'node:vm'
import { fileURLToPath } from 'node:url'
import { embeddedDebugData } from './debug-assets.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const modules = path.resolve(process.env.ZM_NODE_MODULES || path.join(root, 'node_modules'))
const req = createRequire(path.join(modules, '..', 'package.json'))
const twRequire = createRequire(path.join(path.resolve(process.env.ZM_TAILWIND_MODULES || modules), '..', 'package.json'))
const tw = twRequire('tailwindcss')
const twVersion = twRequire('tailwindcss/package.json').version
const esbuild = req('esbuild')
const output = path.resolve(process.argv[2] || path.join(root, 'dist/remix-preview.html'))
const src = path.join(root, 'src')
const read = file => readFile(path.join(root, file))
const [elf, trace, pdf, txt, favicon] = await Promise.all(['public/lab/nova','public/lab/nova-trace.json','public/cv.pdf','public/cv.txt','public/favicon.svg'].map(read))
const dataUrl = (mime, file) => 'data:' + mime + ';base64,' + file.toString('base64')

async function cssFor(source) {
  if (twVersion.startsWith('3.')) {
    const css = await req('postcss')([tw(path.join(root, 'tailwind.config.js')), req('autoprefixer')]).process(source, { from:path.join(src, 'index.css') })
    return css.css
  }
  // Some offline environments have the v4 compiler only. Compile the utilities
  // actually used by React rather than leaving unexpanded @tailwind directives.
  if (!twVersion.startsWith('4.')) throw Error('Unsupported Tailwind version ' + twVersion)
  const [theme,preflight] = await Promise.all(['theme.css','preflight.css'].map(name=>readFile(twRequire.resolve('tailwindcss/'+name),'utf8')))
  const entries = await readdir(src, {recursive:true})
  const texts = await Promise.all(entries.filter(f=>/\.(tsx?|jsx?)$/.test(f)).map(f=>readFile(path.join(src,f),'utf8')))
  const candidates = new Set(texts.flatMap(text=>text.match(/[^\s"'=<>{}`;,]+/g)||[]))
  const configModule={exports:{}}
  // This repository's config uses CommonJS in a type:module package. Read its
  // theme through the compatibility config hook. The source uses no utilities
  // from the optional animation plugin; all page animations are authored CSS.
  runInNewContext(await readFile(path.join(root,'tailwind.config.js'),'utf8'),{
    module:configModule,require:(name)=>{
      if(name==='tailwindcss-animate')return ()=>{}
      throw Error('Unsupported config dependency '+name)
    }
  })
  const config={...configModule.exports,content:[],plugins:[]}
  const styled = source.replace('@tailwind base;', theme+'\n@config "site-theme";\n@layer base {'+preflight+'}')
                       .replace('@tailwind components;', '')
  const {build} = await tw.compile(styled,{
    loadModule:async(id)=>{
      if(id!=='site-theme')throw Error('Unexpected stylesheet module '+id)
      return {module:config,base:root,path:path.join(root,'tailwind.config.js')}
    }
  })
  return build([...candidates])
}

const {outputFiles} = await esbuild.build({
  stdin: {loader:'tsx',resolveDir:root,sourcefile:'remix-offline-entry.tsx',contents:`
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import {MemoryRouter} from 'react-router'; import App from '@/App'; import '@/index.css';
    createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={[/^#(meteor|elf)$/.test(location.hash) ? "/lab"+location.hash : "/remix"+location.hash]}><App/></MemoryRouter>);`},
  alias:{'@':src},nodePaths:[modules],jsx:'automatic',platform:'browser',format:'iife',
  target:'es2022',bundle:true,minify:true,write:false,outdir:'bundle',legalComments:'eof',
  define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'portable-assets',setup(build){
    build.onResolve({filter:/\?raw$/}, args=>({path:path.resolve(args.resolveDir,args.path.slice(0,-4)),namespace:'text-file'}))
    build.onLoad({filter:/.*/,namespace:'text-file'}, async args=>({contents:await readFile(args.path,'utf8'),loader:'text'}))
    build.onLoad({filter:/\/src\/index\.css$/},async args=>({contents:await cssFor(await readFile(args.path,'utf8')),loader:'css',resolveDir:src}))
    build.onResolve({filter:/^\.\/pages\/KernelLab$/}, args=>args.importer.endsWith('/src/App.tsx') ? {path:'embedded-lab',namespace:'portable'} : undefined)
    build.onResolve({filter:/^\.\/pages\/NovaDebugger$/}, args=>args.importer.endsWith('/src/App.tsx') ? {path:'embedded-debug',namespace:'portable'} : undefined)
    build.onLoad({filter:/^embedded-debug$/,namespace:'portable'}, ()=>({loader:'tsx',resolveDir:src,contents:`
      import NovaDebugger from './pages/NovaDebugger';
      ${embeddedDebugData(elf, trace)}
      export default function PortableDebugger(){return <NovaDebugger embedded={embedded}/>;}`}))
    build.onLoad({filter:/^embedded-lab$/,namespace:'portable'}, ()=>({loader:'tsx',resolveDir:src,contents:`
      import KernelLab from './pages/KernelLab'; import {useLayoutEffect} from 'react'; import {useLocation} from 'react-router';
      const raw=${JSON.stringify(elf.toString('base64'))};
      const embedded={bytes:Uint8Array.from(atob(raw),c=>c.charCodeAt(0)),url:'data:application/octet-stream;base64,'+raw};
      export default function PortableLab(){const loc=useLocation();useLayoutEffect(()=>{
        const prior=window.location.hash;
        if(loc.hash==='#elf'||loc.hash==='#meteor')window.location.hash=loc.hash;
        return ()=>{try{let u=new URL(window.location.href);u.hash=prior;history.replaceState(null,'',u.href)}catch{}};
      },[loc.hash]);return <KernelLab embedded={embedded}/>;}`}))
    build.onLoad({filter:/\/src\/pages\/KernelLab\.tsx$/},async args=>({loader:'tsx',resolveDir:path.dirname(args.path),contents:(await readFile(args.path,'utf8')).replace('<a href="https://zm.md/" className="kl-home"><Icon name="arrow" />访问 zm.md</a>','<Link to="/" className="kl-home"><Icon name="arrow" />回到预览主页</Link>')}))
    build.onLoad({filter:/\/src\/sections\/CliSection\.tsx$/},async args=>{
      let s=await readFile(args.path,'utf8')
      s=s.replace('fetch("/cv.pdf", { method: "HEAD" })',`Promise.resolve({ok:true,headers:new Headers({'content-length':'${pdf.length}'})})`)
         .replace('href="/cv.pdf"', 'href='+JSON.stringify(dataUrl('application/pdf',pdf)))
         .replace('href={profile.cvTxt}', 'download="cv.txt" href='+JSON.stringify(dataUrl('text/plain',txt)))
      return {contents:s,loader:'tsx',resolveDir:path.dirname(args.path)}
    })
  }}]
})
const js=outputFiles.find(f=>f.path.endsWith('.js')).text.replace(/<\/script/gi,'<\\/script')
const css=outputFiles.find(f=>f.path.endsWith('.css')).text
const hash=createHash('sha256').update(js).digest('base64')
const content=`<!doctype html><html lang="zh-CN" data-offline-remix data-motion="on"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data: blob:; frame-src 'self' about:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'"><meta name="theme-color" content="#0b0713"><title>zm.md · Remix</title><link rel="icon" href="${dataUrl('image/svg+xml',favicon)}"><style>${css.replace(/<\/style/gi,'<\\/style')}</style></head><body><div id="root"></div><noscript>打开 JavaScript 即可在浏览器内体验 Remix。</noscript><script>${js}</script></body></html>\n`
await mkdir(path.dirname(output),{recursive:true}); await writeFile(output,content)
console.log(output+' ('+Buffer.byteLength(content)+' bytes, Tailwind '+twVersion+')')
