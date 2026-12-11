import {siteFieldSize} from './siteLayout.ts'

const utf8 = new TextEncoder()

export type ProjectText = 'name'|'desc'|'url'|'lang'|'tag'
type SiteTextField='css'|'sky_kana'|'sky_hint'|'profile_name'|'github'|'blog'|'gpg'|'footer_line'|'skip_to_content'|'side_quests_title'
  |`sections[${number}].${'kana'|'title'}`|`milestones[${number}].${'year'|'title'|'desc'|'color'}`|`interests[${number}].${'icon'|'title'|'desc'|'accent'}`
  |`sky[${number}].${'kicker'|'label'|'title'|'body'|'foot'}`|`about[${number}]`|`facts[${number}].${'k'|'v'}`
  |`skills[${number}].group`|`skills[${number}].items[${number}]`|`links[${number}].${'label'|'handle'|'url'}`|`nav_labels[${number}]`
export type TextField = SiteTextField|'title'|'subtitle'|'tagline'|'cv_title'|'cv_text'|'cv_markdown'|`projects[${number}].${ProjectText}`
export type ColorField = 'tint'|'bg'|'ink'|'accent'

type FieldExample={field:SiteTextField;label:string;example:string}
function field(field:SiteTextField,label:string,example:string):FieldExample{return {field,label,example}}
const listed=<T>(count:number,item:(i:number)=>T[])=>Array.from({length:count},(_,i)=>item(i)).flat()
export const siteSections:readonly {name:string;items:FieldExample[]}[]=[
  {name:'Sky',items:[field('sky_kana','Heading','Night sky'),field('sky_hint','Hint','Follow a star'),
    ...listed(8,i=>(['kicker','label','title','body','foot'] as const).map(k=>field(`sky[${i}].${k}`,`Star ${i+1} · ${k}`,'Northern lights')))]},
  {name:'About',items:[...listed(3,i=>[field(`about[${i}]`,`Paragraph ${i+1}`,'Notes from my workbench')]),
    ...listed(4,i=>[field(`facts[${i}].k`,`Fact ${i+1} · label`,'Focus'),field(`facts[${i}].v`,`Fact ${i+1} · value`,'Building tools')])]},
  {name:'Journey',items:listed(4,i=>(['year','title','desc','color'] as const).map(k=>field(`milestones[${i}].${k}`,`Milestone ${i+1} · ${k}`,k==='color'?'#94dfff':k==='year'?'2026':'Night sky')))},
  {name:'Interests',items:listed(3,i=>(['icon','title','desc','accent'] as const).map(k=>field(`interests[${i}].${k}`,`Interest ${i+1} · ${k}`,k==='accent'?'#94dfff':k==='icon'?'*':'Night sky')))},
  {name:'Skills',items:listed(4,i=>[field(`skills[${i}].group`,`Group ${i+1} · heading`,'Toolbox'),
    ...listed(6,j=>[field(`skills[${i}].items[${j}]`,`Group ${i+1} · item ${j+1}`,'GDB')])])},
  {name:'Languages',items:listed(6,j=>[field(`skills[0].items[${j}]`,`Language ${j+1}`,'Rust')])},
  {name:'Contact',items:listed(4,i=>[field(`links[${i}].label`,`Link ${i+1} · label`,'Find me here'),
    field(`links[${i}].handle`,`Link ${i+1} · handle`,'@guest'),field(`links[${i}].url`,`Link ${i+1} · URL`,'https://example.org/')])},
  {name:'GitHub',items:[field('github','Profile URL','https://github.com/'),field('links[0].url','Contact link URL','https://github.com/')]},
  {name:'Profile',items:[field('profile_name','Name','Nova'),field('blog','Blog URL','https://example.org/'),field('gpg','GPG fingerprint','Public fingerprint')]},
  {name:'Navigation',items:[...listed(7,i=>[field(`nav_labels[${i}]`,`Link ${i+1}`,'Overview')]),...listed(6,i=>(['kana','title'] as const).map(k=>field(`sections[${i}].${k}`,`Section ${i+1} · ${k}`,'Overview'))),field('footer_line','Footer','Made under the stars'),field('skip_to_content','Skip link','Skip to main'),field('side_quests_title','Side projects heading','Side projects')]},
  {name:'CSS',items:[field('css','Site stylesheet','h1 { letter-spacing: .08em; }')]},
]
const textPaths=new Set<string>(siteSections.flatMap(s=>s.items.map(x=>x.field)))

// Short fields use one line. Larger text areas keep actual newlines until
// insertion, when they are escaped in a single editable GDB command.
export function multilineField(field:TextField){
  return (siteFieldSize('page.'+field)??0)>=256
}
export function textCommand(field:TextField, value:string) {
  const allowed = textPaths.has(field) || /^(?:title|subtitle|tagline|cv_title|cv_text|cv_markdown|projects\[(?:[0-9]|1[01])\]\.(?:name|desc|url|lang|tag))$/.test(field)
  const limit = allowed ? siteFieldSize('page.'+field)??0 : 0
  const bytes=utf8.encode(value),byteLength=bytes.length
  const multi=multilineField(field)
  const invalidChar=Array.from(value).some(c=>{
    const n=c.codePointAt(0)!
    return (n<32 && !(multi && (n===9||n===10||n===13)))||(n>=127&&n<=159)||(n>=0xd800&&n<=0xdfff)
  })
  const error=!limit?'Unknown page field.':invalidChar?'Remove unsupported control characters.':
    byteLength>limit?'Use at most '+limit+' UTF-8 bytes.':''
  if(error)return {error,size:byteLength,limit,command:null}
  // A C string literal includes its NUL. At capacity, initialize exactly the
  // bytes in this array instead. Decimal bytes keep even full CV and CSS
  // commands within the console's single-command limit.
  const prefix='set var page.'+field+' = '
  if(byteLength===limit)return {error:'',size:byteLength,limit,command:prefix+'{'+bytes.join(',')+'}'}
  // The guest uses C.UTF-8. JSON and GDB C strings share the quote, backslash,
  // tab and newline escapes here. Keep Unicode line separators on one CLI line.
  const quoted=JSON.stringify(value).replace(/\u2028/g,'\\342\\200\\250').replace(/\u2029/g,'\\342\\200\\251')
  return {error:'',size:byteLength,limit,command:prefix+quoted}
}

export function colorCommand(field:ColorField, hex:string) {
  if (!['tint','bg','ink','accent'].includes(field) || !/^[0-9a-f]{6}$/i.test(hex)) throw Error('Invalid page color.')
  return 'set var page.'+field+' = {'+hex.match(/../g)!.map(s=>parseInt(s,16)).join(', ')+'}'
}
