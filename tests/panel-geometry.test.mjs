import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {fitPanel,adjustPanel} from '../src/homeboot/panelGeometry.ts'
const r={x:220,y:160,width:740,height:410},v={width:1280,height:820}
test('moving and every resize edge keep the complete window on screen and usable',()=>{
  assert.deepEqual(adjustPanel(r,'move',-9000,9000,v),{x:8,y:402,width:740,height:410})
  for(const op of ['n','e','s','w','nw','ne','sw','se']){
    for(const n of [9000,-9000]){
      const b=adjustPanel(r,op,n,n,v)
      assert.ok(b.x>=8&&b.y>=8&&b.x+b.width<=1272&&b.y+b.height<=812)
      assert.ok(b.width>=430&&b.height>=220)
      if(op.includes('w'))assert.equal(b.x+b.width,r.x+r.width)
      if(op.includes('n'))assert.equal(b.y+b.height,r.y+r.height)
      if(!op.includes('w'))assert.equal(b.x,r.x)
      if(!op.includes('n'))assert.equal(b.y,r.y)
    }
  }
  assert.deepEqual(fitPanel(r,{width:320,height:180}),{x:8,y:8,width:304,height:164})
})
const require=createRequire(import.meta.url)
let JSDOM
try{({JSDOM}=require(process.env.ZM_JSDOM_PATH||'jsdom'))}catch(e){if(e.code!=='MODULE_NOT_FOUND'||process.env.ZM_JSDOM_PATH)throw e}
test('the same terminal moves, resizes, cancels, restores, and survives shell/debugger, compact, minimized and full-screen transitions',{skip:!JSDOM},async()=>{
  const {outputFiles}=await require('esbuild').build({
    stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
      import {createRoot} from 'react-dom/client'
      import GdbPanel from './src/homeboot/GdbPanel'
      const root=createRoot(document.getElementById('site-debug-panel'))
      window.show=(mode)=>root.render(mode==='shell'?<GdbPanel shell={{status:'ready',log:[],run:async()=>{},interrupt(){}}}/>:<GdbPanel desk={{status:'loading',busy:true,log:[]}}/>)
    `},bundle:true,write:false,platform:'browser',jsx:'automatic',format:'iife',target:'es2022',loader:{'.css':'empty'},define:{'process.env.NODE_ENV':'"production"'}
  })
  const dom=new JSDOM('<aside class="site-debug-dock"><div id="site-debug-panel"></div></aside>',{url:'https://example.invalid/',runScripts:'outside-only',pretendToBeVisual:true})
  const w=dom.window,d=w.document,host=d.querySelector('aside'),panel=d.querySelector('#site-debug-panel')
  Object.assign(w,{TextEncoder,TextDecoder,innerWidth:1280,innerHeight:820})
  const style=()=>['--gd-left','--gd-top','--gd-width','--gd-height'].map(k=>parseFloat(host.style.getPropertyValue(k)))
  host.getBoundingClientRect=()=>{
    const [left,top,width,height]=host.hasAttribute('data-window-custom')?style():[r.x,r.y,r.width,r.height]
    return {left,top,width,height,right:left+width,bottom:top+height}
  }
  const captures=new Map()
  w.HTMLElement.prototype.setPointerCapture=function(id){captures.set(id,this)}
  w.HTMLElement.prototype.hasPointerCapture=function(id){return captures.get(id)===this}
  w.HTMLElement.prototype.releasePointerCapture=function(id){captures.delete(id)}
  const fire=(el,type,x,y,id=4)=>{
    const ev=new w.MouseEvent(type,{bubbles:true,cancelable:true,clientX:x,clientY:y,button:0})
    Object.defineProperty(ev,'pointerId',{value:id});el.dispatchEvent(ev)
  }
  const key=(el,key,shiftKey=false)=>el.dispatchEvent(new w.KeyboardEvent('keydown',{key,shiftKey,bubbles:true,cancelable:true}))
  const query=s=>d.querySelector(s)
  async function until(f){for(let i=0;i<100;i++){if(f())return;await new Promise(r=>setTimeout(r,5))}assert.fail(String(f))}
  try{
    w.eval(outputFiles[0].text);w.show('shell');await until(()=>query('.gd-move-grip'))
    const header=query('.gd-header'),identity=query('.gd-identity'),move=()=>query('.gd-move-grip'),se=()=>query('.gd-size-grip[data-edge=se]')
    fire(query('.gd-window-actions button'),'pointerdown',0,0)
    assert.equal(captures.size,0,'header controls remain ordinary buttons')
    fire(identity,'pointerdown',100,60);assert.equal(captures.get(4),header)
    fire(header,'pointermove',150,90);fire(header,'pointerup',150,90)
    assert.equal(captures.size,0);assert.deepEqual(style(),[270,190,740,410])
    fire(se(),'pointerdown',2,2);fire(se(),'pointerup',42,82)
    assert.deepEqual(style(),[270,190,780,490])
    fire(move(),'pointerdown',100,60);fire(header,'pointermove',120,100);fire(header,'pointercancel',120,100)
    assert.deepEqual(style(),[270,190,780,490]);assert.equal(captures.size,0)
    // Both movement and resizing have a keyboard equivalent.
    key(move(),'ArrowLeft',true);key(se(),'ArrowDown')
    assert.deepEqual(style(),[222,190,780,502])
    for(let i=0;i<3;i++)key(se(),'ArrowLeft',true)
    await until(()=>query('[data-layout=strip]'));assert.deepEqual(style(),[222,190,636,502])
    assert.equal(query('[aria-label="Shell actions"]').hidden,false)
    assert.equal(query('.gd-terminal').hasAttribute('inert'),false)
    assert.equal(query('.gd-drawer-shade'),null)
    query('[aria-label="debugger"]').click()
    await until(()=>query('[aria-label="Shell command"]').value==='debugger')
    assert.equal(d.activeElement,query('[aria-label="Shell command"]'))
    w.show('debugger');await until(()=>query('[data-mode=gdb][data-layout=drawer]'));assert.deepEqual(style(),[222,190,636,502])
    panel.hidden=true;panel.hidden=false;assert.deepEqual(style(),[222,190,636,502])
    query('[aria-label="Enter full screen"]').click();await until(()=>query('[data-fullscreen]'))
    assert.equal(move(),null);assert.equal(se(),null)
    fire(identity,'pointerdown',1,1);assert.equal(captures.size,0)
    query('[aria-label="Exit full screen"]').click();await until(()=>move());assert.deepEqual(style(),[222,190,636,502])
    w.innerWidth=375;w.dispatchEvent(new w.Event('resize'));await until(()=>!host.hasAttribute('data-window-custom'))
    fire(move(),'pointerdown',1,1);assert.equal(captures.size,0)
    w.innerWidth=1280;w.dispatchEvent(new w.Event('resize'));await until(()=>host.hasAttribute('data-window-custom'))
    assert.deepEqual(style(),[222,190,636,502])
    key(move(),'Home');await until(()=>!host.hasAttribute('data-window-custom'))
    assert.equal(host.style.getPropertyValue('--gd-width'),'')
    key(move(),'ArrowLeft');await until(()=>host.hasAttribute('data-window-custom'))
    query('[aria-label="Reset terminal window"]').click();await until(()=>!host.hasAttribute('data-window-custom'))
    assert.equal(d.activeElement,move())
  }finally{w.close()}
})
