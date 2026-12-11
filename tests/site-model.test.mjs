import assert from 'node:assert/strict'
import test from 'node:test'
import {siteFieldRange as r,siteFieldSize as size,siteLayout} from '../src/homeboot/siteLayout.ts'
import {decodeSiteFrame,SITE_FRAME_BYTES as frameBytes,safeContactUrl,safeProjectUrl} from '../src/homeboot/siteFrame.ts'
import {safeSiteCss} from '../src/homeboot/siteCss.ts'

test('GDB field paths follow the bounded C structure at the compiled offsets',()=>{
  assert.equal(siteLayout.size,33375)
  for(const [p,offset,n] of [['page',0,33375],['page.title',0,32],['page.tint',32,3],['page.stars',35,1],
    ['page.projects[0].name',7549,48],['page.sky[0].label',12459,64],['page.about[0]',16907,512],
    ['page.github',23371,160],['page.skills[0].items[0]',20947,48],['page.links[0].handle',22251,80],['page.css',25147,8192],['page.extension',33339,36],['page.extension[35]',33374,1]]){
    assert.deepEqual(r(p),{size:n,offset});assert.equal(size(p),n)
  }
  assert.equal(size('page.skills[3].items[5][47]'),1)
  for(const p of ['page.title[32]','page.skills[4]','page..skills','page.about[3]','page.css[8192]','page.title[0][1]','page.__proto__','page.css;','other.title','page.title[01]'])assert.equal(size(p),undefined,p)
})
test('the complete frame decodes CV, content sections, URLs, theme and stylesheet independently',()=>{
  const b=Buffer.alloc(frameBytes)
  const put=(p,v)=>{const {offset,size}=r('page.'+p);b.write(v,offset,size)}
  for(const [p,v] of Object.entries({'cv_title':'Resume','sky[0].title':'Sky','about[0]':'I am Nova','facts[0].v':'Hello',
    'milestones[0].year':'2026','interests[2].desc':'Systems','skills[0].items[0]':'C99','links[0].handle':'@reader',
    'profile_name':'Nova','github':'https://example.org/nova','nav_labels[6]':'Write me','sections[5].title':'Say hello','footer_line':'Bye','css':'#about { color: pink }'}))put(p,v)
  const frame=decodeSiteFrame(b.toString('hex'))
  assert.deepEqual([frame.cvTitle,frame.skyCards[0].title,frame.about.paragraphs[0],frame.about.facts[0].v,frame.milestones[0].year,frame.interests[2].desc,frame.skills[0].items,frame.socials[0].handle,frame.profile.name,frame.profile.github,frame.navLabels[6],frame.sectionTitles.contact.title,frame.footerLine,frame.css],['Resume','Sky','I am Nova','Hello','2026','Systems',['C99'],'@reader','Nova','https://example.org/nova','Write me','Say hello','Bye','#about { color: pink }'])
})
test('guest URLs are explicit HTTP(S) links or a simple mailto contact',()=>{
  assert.equal(safeProjectUrl('https://example.org/project'),'https://example.org/project')
  assert.equal(safeContactUrl('mailto:reader+site@example.org'),'mailto:reader+site@example.org')
  for(const x of ['javascript:alert(1)','//example.org','https://user@example.org/x','data:text/html,test','mailto:x@example.org?body=spam','https://example.org/\nurl'])assert.equal(safeContactUrl(x),undefined)
})
test('guest CSS applies inside the site only and never accepts a resource loader or active markup',()=>{
  assert.equal(safeSiteCss('body { color: #adf; } #about > p, .chip-star:hover { font-size: 18px; }'),'[data-guest-site]{color:#adf}\n[data-guest-site] #about > p,[data-guest-site] .chip-star:hover{font-size:18px}')
  assert.equal(safeSiteCss(':root { --accent: #f00; --brand: coral; } @media (max-width: 640px) { #sky { display:grid; grid-template-columns: repeat(2, minmax(0, 1fr)); color: var(--brand); transition: color 200ms ease; } }'),
    '[data-guest-site]{--accent:#f00;--zm-guest-brand:coral}\n@media (max-width: 640px){[data-guest-site] #sky{display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));color:var(--zm-guest-brand);transition:color 200ms ease}}')
  assert.equal(safeSiteCss('#sky{background:var(--foreign-image)}'),'[data-guest-site] #sky{background:var(--zm-guest-foreign-image)}')
  for(const x of ['@import "https://bad.invalid";','#sky{background-image:url(https://bad.invalid/a)}','#sky{background-image:image-set("https://bad.invalid/a" 1x)}',
    'body + aside{color:red}',':root ~ aside{color:red}','#sky{position:fixed}',':has(#secret){color:red}','body{color:red} </style><script>','x'.repeat(8193)])assert.equal(safeSiteCss(x),'',x)
})
