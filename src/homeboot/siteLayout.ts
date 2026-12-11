// C byte-array fields (every record has alignment 1). Each array is fixed
// length so the GDB path, browser decoder and native initializer agree.
export type SiteLayout =
  | {kind:'text'|'byte'|'rgb';size:number}
  | {kind:'array';size:number;count:number;item:SiteLayout}
  | {kind:'record';size:number;fields:Record<string,SiteLayout>}

const text=(size:number)=>({kind:'text' as const,size})
const byte={kind:'byte',size:1} as const,rgb={kind:'rgb',size:3} as const
const array=<T extends SiteLayout>(count:number,item:T)=>({kind:'array' as const,size:count*item.size,count,item})
const record=<T extends Record<string,SiteLayout>>(fields:T)=>({kind:'record' as const,size:Object.values(fields).reduce((n,f)=>n+f.size,0),fields})
const project=record({name:text(48),desc:text(160),url:text(112),lang:text(24),tag:text(48),stars:byte})
const publicFields={
  title:text(32),tint:rgb,stars:byte,subtitle:text(96),tagline:text(192),bg:rgb,ink:rgb,accent:rgb,
  cv_title:text(48),cv_text:text(4096),cv_markdown:text(3072),projects:array(12,project),
  sky_kana:text(64),sky_hint:text(96),sky_phase:byte,sky_seed:byte,
  sky:array(8,record({kicker:text(32),label:text(64),title:text(80),body:text(256),foot:text(128)})),
  about:array(3,text(512)),facts:array(4,record({k:text(32),v:text(112)})),
  milestones:array(4,record({year:text(24),title:text(80),desc:text(160),color:text(16)})),
  interests:array(3,record({icon:text(16),title:text(64),desc:text(160),accent:text(16)})),
  skills:array(4,record({group:text(40),items:array(6,text(48))})),
  links:array(4,record({label:text(32),handle:text(80),url:text(160)})),
  profile_name:text(64),github:text(160),blog:text(160),gpg:text(96),
  nav_labels:array(7,text(48)),sections:array(6,record({kana:text(48),title:text(80)})),
  footer_line:text(128),skip_to_content:text(64),side_quests_title:text(64),css:text(8192),
}
export const publicPageBytes=record(publicFields).size
export const siteFields={...publicFields,extension:array(36,byte)}
export const sectionKeys=['about','journey','projects','skills','cv','contact'] as const
export const siteLayout=record(siteFields)
export function siteFieldRange(path:string):{offset:number;size:number}|undefined{
  if(path.length>256||!/^page(?:\.|\[|$)/.test(path))return
  let offset=0,node:SiteLayout=siteLayout,pos=4
  const parts=/\.([A-Za-z_]\w*)|\[(0|[1-9]\d*)\]/gy
  while(pos<path.length){
    parts.lastIndex=pos
    const match=parts.exec(path)
    if(!match)return
    pos=parts.lastIndex
    if(match[1]){
      if(node.kind!=='record'||!Object.hasOwn(node.fields,match[1]))return
      const key=match[1]
      for(const [name,field] of Object.entries(node.fields)){if(name===key)break;offset+=field.size}
      node=node.fields[key]
    }else{
      const i=Number(match[2])
      if(node.kind==='array'){
        if(i>=node.count)return
        offset+=i*node.item.size;node=node.item
      }else if((node.kind==='text'||node.kind==='rgb')&&i<node.size){
        offset+=i;node=byte
      }else return
    }
  }
  return {offset,size:node.size}
}
export const siteFieldSize=(path:string)=>siteFieldRange(path)?.size
