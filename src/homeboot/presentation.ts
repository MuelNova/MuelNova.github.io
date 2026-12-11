import pack from './sceneData.ts'

export type Miss = 'late' | 'almost'
type Test=readonly ['stars',number]|readonly ['published'|'stopped',number,number]|readonly ['function',string]|readonly ['miss',Miss]
type Attrs=Record<string,string|number|boolean>
export type SceneNode=string|{offset:number;length:number}|{tag:string;attrs:Attrs;children:SceneNode[]}
export type Scene={when:Test[];replace?:boolean;exposure?:boolean;rootProps?:Attrs;label?:string;labelProps?:Attrs;tree?:SceneNode}
export type ScenePackage={version:1;fields:Record<string,{offset:number;size:number;indexed?:boolean}>;sessionFiles:string[];css:string;scenes:Scene[]}
export const presentationFiles=pack.sessionFiles
export const presentation=pack.scenes.length ? {selectScene,css:pack.css} : undefined
const fields=pack.fields
export function extensionRange(path:string):{offset:number;size:number}|undefined {
  const m=/^page\.([\w.]+)(?:\[(\d+)\])?$/.exec(path)
  if(!m||!Object.hasOwn(fields,m[1]))return
  const item=fields[m[1]]
  if(!m[2])return {offset:item.offset,size:item.size}
  if(!item.indexed)return
  const index=Number(m[2])
  if(m[2]!==String(index)||!Number.isSafeInteger(index)||index<0||index>=item.size)return
  return {offset:item.offset+index,size:1}
}
export type SceneInputs={stars?:number;committed?:Uint8Array|null;stopped?:Uint8Array|null;func?:string;miss?:Miss}
function selectScene(input:SceneInputs):Scene|undefined{
  return pack.scenes.find(scene=>scene.when.every(gate=>{
    switch(gate[0]){
      case 'stars':return input.stars===gate[1]
      case 'miss':return input.miss===gate[1]
      case 'function':return input.func===gate[1]
      case 'published':return input.committed?.[gate[1]]===gate[2]
      case 'stopped':return input.stopped?.[gate[1]]===gate[2]
    }
  }))
}
