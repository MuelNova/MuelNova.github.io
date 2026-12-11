import { readFile } from 'node:fs/promises'
import { renderText, renderMarkdown } from '../../scripts/render-cv.mjs'
import * as content from '../../src/data/content.ts'
import { heroStar, stars } from '../../src/data/stars.ts'

const css = await readFile(new URL('../../src/index.css', import.meta.url), 'utf8')
const palette = css.match(/:root\s*\{([^}]*)\}/)?.[1]
if (!palette) throw Error('Missing CSS root palette')
function rgb(name, depth = 0) {
  if (depth > 8) throw Error('Invalid color reference: ' + name)
  const value = palette.match(new RegExp('--' + name + '\\s*:\\s*([^;]+);'))?.[1]?.trim()
  const ref = /^var\(--([\w-]+)\)$/.exec(value)
  if (ref) return rgb(ref[1], depth + 1)
  if (!/^#[\da-f]{6}$/i.test(value)) throw Error('Expected a six-digit RGB color for --' + name)
  return value.slice(1).match(/../g).map(hex => parseInt(hex, 16))
}
if (content.projects.length !== 6 || content.sideProjects.length !== 6) throw Error('Update the fixed six + six project layout')
if ([...content.projects,...content.sideProjects].some(p=>p.stars===255)) throw Error('255 is reserved for an unspecified project star count')
const {sectionKeys,siteFields}=await import('../../src/homeboot/siteLayout.ts')
const {PAINT_STAGES,paintRange}=await import('../../src/homeboot/paintProtocol.ts')
const {about,profile,chrome}=content
console.log(JSON.stringify({layout:siteFields,stages:PAINT_STAGES.map((name,i)=>({name,...paintRange(i+1)})),defaults:{
  title: heroStar.name, tint: rgb('yellow'), stars: 120, subtitle: heroStar.role, tagline: heroStar.line,
  bg: rgb('bg'), ink: rgb('ink'), accent: rgb('accent'), cv_title: content.sectionTitles.cv.title,
  cv_text: renderText(), cv_markdown: renderMarkdown(), projects: [...content.projects, ...content.sideProjects].map(p=>({...p,stars:p.stars??255})),
  sky_kana:heroStar.kana,sky_hint:heroStar.hint,sky_phase:0,sky_seed:0,
  sky:stars.map(s=>({kicker:s.kicker,label:s.label,title:s.content.title,body:s.content.body??'',foot:s.content.foot??''})),
  about:about.paragraphs,facts:about.facts,milestones:content.milestones,interests:content.interests,
  skills:content.skills.map(g=>({group:g.group,items:Array.from({length:6},(_,i)=>g.items[i]??'')})),
  links:content.socials,profile_name:profile.name,github:profile.github,blog:profile.blog,gpg:profile.gpg,
  nav_labels:content.nav.map(n=>n.label),sections:sectionKeys.map(k=>content.sectionTitles[k]),
  footer_line:chrome.footerLine,skip_to_content:chrome.skipToContent,side_quests_title:content.sideQuestsTitle,css:'',extension:Array(36).fill(0),
}}))
