// /display/paint: one file open per packet. A 4-byte little-endian uint32
// identifies the actual completed draw call. Its payload is one bounded
// range of the C frame and contains no command, markup, offset or pointer.
import {siteFields,siteFieldRange,siteLayout} from './siteLayout.ts'

export const PAINT_STAGES=['title','stars','hero','theme','cv',
  'project0','project1','project2','project3','project4','project5',
  'project6','project7','project8','project9','project10','project11',
  'sky','about','journey','skills','contact','navigation','css'] as const
export type PaintStage=typeof PAINT_STAGES[number]
type Key=keyof typeof siteFields
type Range={offset:number;size:number}
const field=(key:Key):Range=>siteFieldRange('page.'+key)!
function span(first:Key,last:Key):Range{
  const start=field(first),end=field(last)
  return {offset:start.offset,size:end.offset+end.size-start.offset}
}
const ranges:Range[]=[field('title'),span('tint','stars'),span('subtitle','tagline'),span('bg','accent'),
  span('cv_title','cv_markdown'),...Array.from({length:siteFields.projects.count},(_,i)=>siteFieldRange('page.projects['+i+']')!),
  span('sky_kana','sky'),span('about','facts'),span('milestones','interests'),field('skills'),span('links','gpg'),
  span('nav_labels','side_quests_title'),field('css')]
export const MAX_PAINT_PACKET_BYTES=4+Math.max(...ranges.map(r=>r.size))
export const paintStageId=(stage:PaintStage)=>PAINT_STAGES.indexOf(stage)+1
export const paintRange=(id:number):Readonly<Range>|undefined=>Number.isInteger(id)&&id>=1&&id<=ranges.length?ranges[id-1]:undefined
export const paintPacketSize=(id:number):number|undefined=>{const r=paintRange(id);return r?4+r.size:undefined}
export function applyPaintPacket(packet:Uint8Array,frame:Uint8Array):PaintStage|undefined{
  if(packet.length<4||packet.length>MAX_PAINT_PACKET_BYTES||frame.length!==siteLayout.size)return
  const id=new DataView(packet.buffer,packet.byteOffset,4).getUint32(0,true),r=paintRange(id)
  if(!r||packet.length!==4+r.size)return
  frame.set(packet.subarray(4),r.offset)
  return PAINT_STAGES[id-1]
}
