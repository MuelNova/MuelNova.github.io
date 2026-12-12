import assert from 'node:assert/strict'
import path from 'node:path'
import {readFile} from 'node:fs/promises'
import {build} from 'esbuild'

// Actual React page, providers and hooks. Only shell, debugger and daemon I/O is injected.
export async function prepareHomeDom(JSDOM){
  const root=process.cwd()
  const {outputFiles}=await build({stdin:{resolveDir:root,loader:'tsx',contents:`
    import {MemoryRouter} from 'react-router'
    import {createRoot} from 'react-dom/client'
    import {MotionProvider} from './src/components/MotionProvider'
    import Home from './src/pages/Home'
    const root=createRoot(document.getElementById('root'))
    root.render(<MemoryRouter><MotionProvider><Home/></MotionProvider></MemoryRouter>)
    window.unmount=()=>root.unmount()
  `},alias:{'@':path.join(root,'src')},format:'iife',bundle:true,write:false,platform:'browser',jsx:'automatic',
  define:{'process.env.NODE_ENV':'"production"'},loader:{'.css':'empty'},plugins:[{name:'local-page-test',setup(b){
    b.onResolve({filter:/\?raw$/},a=>({path:path.resolve(a.resolveDir,a.path.slice(0,-4)),namespace:'raw'}))
    b.onLoad({filter:/.*/,namespace:'raw'},async a=>({loader:'text',contents:await readFile(a.path,'utf8')}))
    b.onResolve({filter:/^\.\/siteShell(?:\.ts)?$/},()=>({path:'shell',namespace:'command-transport'}))
    b.onLoad({filter:/.*/,namespace:'command-transport'},()=>({loader:'js',contents:'export const openSiteShell=(...args)=>window.openSiteShellTransport(...args)'}))
    b.onLoad({filter:/\/homeboot\/siteDaemon\.ts$/},()=>({loader:'js',contents:'export const startSiteDaemon=(signal,frame)=>window.openDaemon(signal,frame)'}))
    b.onLoad({filter:/\/homeboot\/gdbSession\.ts$/},()=>({loader:'js',contents:'export const openGdbSession=(signal,update,_loader,location,daemon,standby)=>window.openFake(signal,update,location,daemon,standby)'}))
  }}]})
  const dom=new JSDOM('<div id="root"></div>',{runScripts:'outside-only',pretendToBeVisual:true,url:'https://example.invalid/'})
  const w=dom.window,d=w.document, q=s=>d.querySelector(s), until=async fn=>{for(let i=0;i<180;i++){if(fn())return;await new Promise(r=>setTimeout(r,5))}assert.fail('Page update timed out: '+fn)}
  Object.assign(w,{TextEncoder,TextDecoder,scrollTo(){},IntersectionObserver:class{observe(){}unobserve(){}disconnect(){}},ResizeObserver:class{observe(){}disconnect(){}},
    matchMedia:q=>({matches:q.includes('prefers-reduced-motion'),addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}})})
  const shellStats={opened:0,closed:0,commands:[]}
  w.openSiteShellTransport=async(_daemon,_signal,events)=>{
    shellStats.opened++;events.ready()
    return {async send(line){shellStats.commands.push(line);events.output('shell output: '+line+'\n');events.ready()},
      interrupt(){events.ready()},close(){shellStats.closed++}}
  }
  w.HTMLElement.prototype.scrollIntoView=()=>{}
  const start=()=>w.eval(outputFiles[0].text)
  // Keyboard focus is an explicit preview intent; a plain visit stays static.
  async function startLive(){
    start()
    await until(()=>q('.sky-lab-link'))
    q('.sky-lab-link').focus()
    await until(()=>q('[data-site-source="frame"]'))
  }
  return {w,d,q,until,shellStats,start,startLive,close:()=>{w.unmount?.();dom.window.close()}}
}
