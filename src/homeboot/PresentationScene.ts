import {createElement,type ReactNode} from 'react'
import type {Scene,SceneNode} from './presentation.ts'

const tags=new Set(['div','span','small','figure','figcaption','i','bdi','code','svg','path'])
const attr=/^(className|viewBox|preserveAspectRatio|pathLength|d|(?:data|aria)-[a-z][a-z0-9-]*)$/
const decoder=new TextDecoder()
function render(node:SceneNode,bytes:Uint8Array|null|undefined,key:number):ReactNode{
  if(typeof node==='string')return node
  if('offset' in node){
    if(!bytes||!Number.isInteger(node.offset)||!Number.isInteger(node.length)||node.offset<0||node.length<0||node.offset+node.length>bytes.length)return null
    const s=bytes.subarray(node.offset,node.offset+node.length),end=s.indexOf(0)
    return decoder.decode(end<0?s:s.subarray(0,end))
  }
  if(!tags.has(node.tag))return null
  const attrs=Object.fromEntries(Object.entries(node.attrs).filter(([name])=>attr.test(name)))
  return createElement(node.tag,{...attrs,key},...node.children.map((child,i)=>render(child,bytes,i)))
}
export function PresentationScene({scene,committed}:{scene?:Scene;committed?:Uint8Array|null}){
  return scene?.tree?render(scene.tree,committed,0):null
}
