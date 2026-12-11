import {useLayoutEffect,useRef,useState,type KeyboardEvent,type PointerEvent,type RefObject} from 'react'
import {adjustPanel,fitPanel,type Viewport,type WindowAction,type WindowBox} from './panelGeometry'
import './panelWindow.css'

const keys:Record<string,readonly [number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}
const edges=['n','s','e','w','ne','nw','sw','se'] as const
const help='Use arrow keys. Hold Shift for larger steps. Home or double-click restores the default window.'
function viewport():Viewport{
  return {width:document.documentElement.clientWidth||window.innerWidth,height:document.documentElement.clientHeight||window.innerHeight}
}
type Gesture={id:number;handle:HTMLElement;op:WindowAction;x:number;y:number;start:WindowBox;before:WindowBox|null}
const variableNames=['--gd-left','--gd-top','--gd-width','--gd-height'] as const
export function usePanelWindow(root:RefObject<HTMLElement|null>,full:boolean){
  const box=useRef<WindowBox|null>(null), gesture=useRef<Gesture|null>(null), raf=useRef(0)
  const [small,setSmall]=useState(false)
  const host=()=>root.current?.closest<HTMLElement>('.site-debug-dock')??root.current
  function paint(){
    const el=host();if(!el)return
    const v=viewport(),r=box.current
    if(!r||v.width<=740){
      el.removeAttribute('data-window-custom')
      variableNames.forEach(key=>el.style.removeProperty(key));setSmall(false)
      return
    }
    const {x,y,width,height}=fitPanel(r,v)
    ;[x,y,width,height].forEach((n,i)=>el.style.setProperty(variableNames[i],n+'px'))
    el.setAttribute('data-window-custom','');setSmall(width<=740)
  }
  function reset(){
    release();box.current=null;paint()
  }
  function release(){
    const g=gesture.current;gesture.current=null
    if(g?.handle.hasPointerCapture?.(g.id))g.handle.releasePointerCapture(g.id)
    if(raf.current){cancelAnimationFrame(raf.current);raf.current=0}
  }
  useLayoutEffect(()=>{
    const layout=()=>{
      release()
      paint()
    }
    window.addEventListener('resize',layout)
    return ()=>{window.removeEventListener('resize',layout);release()}
    // The current preferred geometry and host are both held in refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[])
  useLayoutEffect(()=>{release()},[full])
  function measure():WindowBox|null{
    const rect=host()?.getBoundingClientRect()
    if(!rect||rect.width<=0||rect.height<=0)return null
    return fitPanel({x:rect.left,y:rect.top,width:rect.width,height:rect.height},viewport())
  }
  function down(e:PointerEvent<HTMLElement>,op:WindowAction){
    if(full||viewport().width<=740||e.button!==0||e.isPrimary===false||gesture.current)return
    if(op==='move'&&(e.target as Element).closest('button:not(.gd-move-grip),input,select,a,textarea,summary'))return
    const start=measure();if(!start)return
    const handle=e.currentTarget
    gesture.current={id:e.pointerId,handle,op,x:e.clientX,y:e.clientY,start,before:box.current}
    handle.setPointerCapture?.(e.pointerId);e.preventDefault()
    if(op==='move')root.current?.querySelector<HTMLElement>('.gd-move-grip')?.focus({preventScroll:true})
    else if(op==='se')handle.focus({preventScroll:true})
  }
  function update(e:PointerEvent<HTMLElement>){
    const g=gesture.current;if(g?.id!==e.pointerId||!g)return
    const dx=e.clientX-g.x,dy=e.clientY-g.y
    if(!dx&&!dy&&box.current===g.before)return
    box.current=adjustPanel(g.start,g.op,dx,dy,viewport())
    if(!raf.current)raf.current=requestAnimationFrame(()=>{raf.current=0;paint()})
  }
  function end(e:PointerEvent<HTMLElement>){
    if(gesture.current?.id!==e.pointerId)return
    update(e);release();paint()
  }
  function cancel(e:PointerEvent<HTMLElement>){
    const g=gesture.current;if(!g||g.id!==e.pointerId)return
    box.current=g.before;release();paint()
  }
  function keyboard(e:KeyboardEvent<HTMLElement>,op:WindowAction){
    if(full||viewport().width<=740||e.altKey||e.ctrlKey||e.metaKey)return
    if(e.key==='Home'){e.preventDefault();reset();return}
    if(!Object.hasOwn(keys,e.key))return
    const r=measure();if(!r)return
    e.preventDefault();e.stopPropagation()
    const [x,y]=keys[e.key],step=e.shiftKey?48:12
    box.current=adjustPanel(r,op,x*step,y*step,viewport());paint()
  }
  const bind=(op:WindowAction)=>({
    onPointerDown:(e:PointerEvent<HTMLElement>)=>down(e,op),onPointerMove:update,onPointerUp:end,onPointerCancel:cancel,onLostPointerCapture:cancel
  })
  const keysFor=(op:WindowAction)=>({onKeyDown:(e:KeyboardEvent<HTMLElement>)=>keyboard(e,op),
    'aria-keyshortcuts':'ArrowLeft ArrowRight ArrowUp ArrowDown Home',onDoubleClick:reset})
  return {
    small:!full&&small,
    header:full?{}:bind('move'),
    grip:!full&&<><button type="button" className="gd-move-grip" aria-label="Move terminal window" title={'Drag to move. '+help} {...keysFor('move')}><span aria-hidden="true">⠿</span></button>
      <button type="button" className="gd-reset-window" aria-label="Reset terminal window" title="Restore the default position and size" onClick={()=>{
        reset();root.current?.querySelector<HTMLElement>('.gd-move-grip')?.focus({preventScroll:true})
      }}>↺</button></>,
    handles:!full&&edges.map(edge=>edge==='se'
      ?<button key={edge} type="button" className="gd-size-grip" data-edge={edge} aria-label="Resize terminal window" title={'Drag to resize. '+help} {...bind(edge)} {...keysFor(edge)}/>
      :<span key={edge} className="gd-size-grip" data-edge={edge} aria-hidden="true" {...bind(edge)}/>)
  }
}
