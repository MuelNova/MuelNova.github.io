// All geometry is in layout viewport CSS pixels, including the small strip
// with Minimize/Close above the terminal. The document remains scrollable.
export type WindowBox={x:number;y:number;width:number;height:number}
export type Viewport={width:number;height:number}
export type WindowAction='move'|'n'|'s'|'w'|'e'|'nw'|'ne'|'sw'|'se'
export const panelMargin=8
const clamp=(n:number,min:number,max:number)=>Math.min(max,Math.max(min,n))
function limits(v:Viewport){
  const gap=Math.min(panelMargin,Math.max(0,(v.width-1)/2),Math.max(0,(v.height-1)/2))
  const right=v.width-gap,bottom=v.height-gap
  return {gap,right,bottom,minW:Math.min(430,right-gap),minH:Math.min(220,bottom-gap)}
}
export function fitPanel(box:WindowBox,v:Viewport):WindowBox{
  const {gap,right,bottom,minW,minH}=limits(v)
  const width=clamp(box.width,minW,right-gap),height=clamp(box.height,minH,bottom-gap)
  return {x:clamp(box.x,gap,right-width),y:clamp(box.y,gap,bottom-height),width,height}
}
export function adjustPanel(input:WindowBox,action:WindowAction,dx:number,dy:number,v:Viewport):WindowBox{
  const r=fitPanel(input,v)
  if(action==='move')return fitPanel({...r,x:r.x+dx,y:r.y+dy},v)
  const {gap,right,bottom,minW,minH}=limits(v)
  let x=r.x,y=r.y,x2=x+r.width,y2=y+r.height
  if(action.includes('w'))x=clamp(x+dx,gap,x2-minW)
  if(action.includes('e'))x2=clamp(x2+dx,x+minW,right)
  if(action.includes('n'))y=clamp(y+dy,gap,y2-minH)
  if(action.includes('s'))y2=clamp(y2+dy,y+minH,bottom)
  return {x,y,width:x2-x,height:y2-y}
}
