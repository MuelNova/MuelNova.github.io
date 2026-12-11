// Public/lab/zm.c and this decoder share the byte layout in siteLayout.
// The independent home-boot teaching target still uses its own 36-byte frame.
import {siteStringReader} from './siteString.ts'
import type {Project} from '../data/content.ts'
import {publicPageBytes,siteFields,siteFieldRange,siteLayout,sectionKeys,type SiteLayout} from './siteLayout.ts'
export const SITE_FRAME_BYTES = siteLayout.size
type Decoded<T> =
  T extends {kind:'text'|'rgb'} ? string :
  T extends {kind:'byte'} ? number :
  T extends {kind:'array'; item:{kind:'byte'}} ? Uint8Array :
  T extends {kind:'array'; item:infer I} ? Decoded<I>[] :
  T extends {kind:'record'; fields:infer F} ? {[K in keyof F]:Decoded<F[K]>} : never
type Raw = Decoded<typeof siteLayout>
export interface SiteFrame {
  title:string; tint:string; dust:number; subtitle:string; tagline:string
  bg:string; ink:string; accent:string
  cvTitle:string; cvText:string; cvMarkdown:string; projects:Project[]
  skyKana:string; skyHint:string; skyPhase:number; skySeed:number; skyCards:Raw['sky']
  about:{paragraphs:string[];facts:Raw['facts']}; milestones:Raw['milestones']; interests:Raw['interests']
  skills:Raw['skills']; socials:Raw['links'];profile:{name:string;github:string;blog:string;gpg:string}
  navLabels:string[];sectionTitles:Record<typeof sectionKeys[number],{title:string;kana:string}>
  footerLine:string;skipToContent:string;sideQuestsTitle:string;css:string
  extension:Uint8Array
}
const hexPattern = /^[0-9a-f]+$/i
const fromHex = (Uint8Array as unknown as {fromHex?:(input:string)=>Uint8Array}).fromHex
const nibble = (c:number) => c <= 57 ? c-48 : (c|32)-87

type Snapshot = {readonly hex:string; readonly bytes:Uint8Array}

export function readSiteSnapshot(hex:unknown):Snapshot|null {
  if (typeof hex !== 'string' || hex.length !== SITE_FRAME_BYTES * 2) return null
  if (fromHex) {
    // The native decoder validates every digit while converting the snapshot.
    try {
      return {hex, bytes:fromHex.call(Uint8Array,hex)}
    } catch (error) {
      if (error instanceof SyntaxError) return null
      throw error
    }
  }
  if (!hexPattern.test(hex)) return null
  const bytes = new Uint8Array(SITE_FRAME_BYTES)
  for (let i = 0; i < bytes.length; i++) {
    const offset = i * 2
    bytes[i] = nibble(hex.charCodeAt(offset)) * 16 + nibble(hex.charCodeAt(offset + 1))
  }
  return {hex,bytes}
}

function snapshotOf(frame:string|Snapshot):Snapshot {
  if (typeof frame !== 'string') return frame
  const snapshot = readSiteSnapshot(frame)
  if (!snapshot) throw Error('Incomplete homepage frame.')
  return snapshot
}

export function decodeSiteTitle(frame:string|Snapshot):string {
  const {bytes} = snapshotOf(frame)
  return siteStringReader(bytes.subarray(0, publicPageBytes))(0)
}

const tint = siteFieldRange('page.tint')!
const stars = siteFieldRange('page.stars')!
export function decodeSiteControls(hex:unknown) {
  const frame = readSiteSnapshot(hex)
  if (!frame) return null
  // A draft can edit only the declared title storage.
  return {
    title: siteStringReader(frame.bytes.subarray(0,siteFields.title.size))(0),
    tint: '#' + frame.hex.slice(2*tint.offset,2*(tint.offset+tint.size)).toLowerCase(),
    dust: frame.bytes[stars.offset],
  }
}

export function decodeSiteFrame(frame:string|Snapshot):SiteFrame {
  const {hex, bytes} = snapshotOf(frame)
  const readTextAt = siteStringReader(bytes.subarray(0, publicPageBytes))
  let pos = 0
  function read(field:SiteLayout):unknown {
    if (field.kind === 'record') {
      const record:Record<string,unknown> = {}
      for (const key of Object.keys(field.fields)) record[key] = read(field.fields[key])
      return record
    }
    if (field.kind === 'array') {
      if (field.item.kind === 'byte') {
        const start = pos
        pos += field.size
        return bytes.slice(start,pos)
      }
      const items = new Array(field.count)
      for (let i=0; i<items.length; i++) items[i] = read(field.item)
      return items
    }
    const start = pos
    pos += field.size
    if (field.kind === 'byte') return bytes[start]
    if (field.kind === 'rgb') return '#' + hex.slice(2*start,2*pos).toLowerCase()
    return readTextAt(start)
  }
  const p = read(siteLayout) as Raw
  return {
    title:p.title,tint:p.tint,dust:p.stars,subtitle:p.subtitle,tagline:p.tagline,bg:p.bg,ink:p.ink,accent:p.accent,
    cvTitle:p.cv_title,cvText:p.cv_text,cvMarkdown:p.cv_markdown,
    projects:p.projects.map(({stars,...project})=>stars===255?project:{...project,stars}),
    skyKana:p.sky_kana,skyHint:p.sky_hint,skyPhase:p.sky_phase<=4?p.sky_phase:0,skySeed:p.sky_seed,skyCards:p.sky,
    about:{paragraphs:p.about,facts:p.facts},milestones:p.milestones,interests:p.interests,
    skills:p.skills.map(g=>({...g,items:g.items.filter(Boolean)})),socials:p.links,
    profile:{name:p.profile_name,github:p.github,blog:p.blog,gpg:p.gpg},navLabels:p.nav_labels,
    sectionTitles:Object.fromEntries(sectionKeys.map((k,i)=>[k,p.sections[i]])) as SiteFrame['sectionTitles'],
    footerLine:p.footer_line,skipToContent:p.skip_to_content,sideQuestsTitle:p.side_quests_title,css:p.css,
    extension:p.extension,
  }
}

export function safeProjectUrl(value:string):string|undefined{
  if(!/^https?:\/\//i.test(value)||/[\s\\]/u.test(value)||Array.from(value,c=>c.charCodeAt(0)).some(n=>n<32||n===127))return
  try{
    const url=new URL(value)
    return (url.protocol==='https:'||url.protocol==='http:')&&!url.username&&!url.password?url.href:undefined
  }catch{return undefined}
}
export function safeContactUrl(value:string):string|undefined{
  return /^mailto:[a-z0-9._+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(value)?value:safeProjectUrl(value)
}
