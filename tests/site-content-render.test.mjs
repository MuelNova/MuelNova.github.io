// Uses the production React components and the shipped ELF's initial Page, without booting Linux.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import path from 'node:path'
import test from 'node:test'
import {build} from 'esbuild'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {symbols} from './fixtures/home-elf.mjs'
import {prepareHomeDom} from './fixtures/home-dom.mjs'
import {decodeSiteFrame} from '../src/homeboot/siteFrame.ts'

const require=createRequire(import.meta.url)
const [elf,bundle]=await Promise.all([
  readFile(new URL('../public/lab/zm.md',import.meta.url)),
  build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
    import {SiteContentProvider} from '@/homeboot/SiteContent'
    import Nav from '@/components/Nav'
    import Footer from '@/components/Footer'
    import About from '@/sections/About'
    import Journey from '@/sections/Journey'
    import Skills from '@/sections/Skills'
    import Projects from '@/sections/Projects'
    import Contact from '@/sections/Contact'
    import CliSection from '@/sections/CliSection'
    import StarField from '@/sections/StarField'
    import {RemixContext} from '@/remix/useRemix'
    import {MotionCtx} from '@/hooks/useMotion'
    export default function Document({page, activeStar}){
      const remix={activeStar, view:{phase:'night',seed:42,stars:[],order:'main-first',subtitle:'Fallback role'},processes:[]}
      return <MotionCtx.Provider value={{motionOn:false}}><RemixContext.Provider value={remix}><SiteContentProvider page={page}>
        <div data-guest-site><Nav/><StarField boot={{page,consoleOpen:false}}/><About/><Journey/><Skills/>
        <Projects site={page}/><Contact/><CliSection site={page}/><Footer/></div>
      </SiteContentProvider></RemixContext.Provider></MotionCtx.Provider>
    }`}, bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',tsconfig:'tsconfig.app.json',
    external:['react','react/jsx-runtime','react-dom'],loader:{'.css':'empty'},plugins:[{name:'raw-text',setup(b){
      b.onResolve({filter:/\?raw$/},args=>({path:path.resolve(args.resolveDir,args.path.slice(0,-4)),namespace:'raw-text'}))
      b.onLoad({filter:/.*/,namespace:'raw-text'},async args=>({loader:'text',contents:await readFile(args.path,'utf8')}))
    }}]})
])
const fixture={exports:{}}
new Function('require','module','exports',bundle.outputFiles[0].text)(require,fixture,fixture.exports)
const entry=symbols(elf).get('page')
const fresh=()=>decodeSiteFrame(elf.subarray(entry.offset,entry.offset+entry.size).toString('hex'))
const render=(page,activeStar=null)=>renderToStaticMarkup(createElement(fixture.exports.default,{page,activeStar}))

test('full page renders guest values in the star cards, main sections, navigation, footer and local stylesheet',()=>{
  const p=fresh()
  p.skyKana='A new sky';p.skyHint='Look up';p.skyPhase=4;p.skySeed=6
  p.skyCards[0]={...p.skyCards[0],kicker:'WHO',title:'A new star title',body:'Observing the sky'}
  p.skyCards[3]={...p.skyCards[3],body:'Open these projects',foot:'End of projects'}
  p.navLabels[1]='Biography'
  p.about.paragraphs[0]='About <guest>';p.about.facts[0]={k:'Office',v:'Window seat'}
  p.milestones[0]={...p.milestones[0],year:'2031',title:'Move',desc:'A new city'}
  p.interests[0]={...p.interests[0],icon:'♪',title:'Choir',desc:'Singing'}
  p.skills[0]={group:'Language lab',items:['Nim','Ada']}
  p.projects[0]={...p.projects[0],name:'Sky log',url:'https://example.org/project'}
  p.socials[0]={label:'Profile',handle:'@guest',url:'https://example.org/contact'}
  p.profile={name:'Site Guest',github:'https://example.org/code',blog:'https://example.org/notes',gpg:'FADE'}
  p.sectionTitles.about={kana:'Profile',title:'About the guest'}
  p.sectionTitles.cv={kana:'Resume',title:'CV terminal'}
  p.footerLine='A guest footer';p.sideQuestsTitle='Smaller projects'
  p.css='#about { color: #abcdef; }'
  const html=render(p)
  for(const text of ['A new sky','Look up','Biography',
    'About &lt;guest&gt;','Window seat','A new city','Choir','♪','Language lab','Nim','Ada','Sky log','@guest','Site Guest','FADE',
    'About the guest','CV terminal','A guest footer','Smaller projects'])assert.ok(html.includes(text),text)
  assert.doesNotMatch(html,/A new star title|Observing the sky|Open these projects|End of projects/)
  const identity=render(p,'identity')
  assert.match(identity,/A new star title/);assert.match(identity,/Observing the sky/)
  const projects=render(p,'projects')
  assert.match(projects,/Open these projects/);assert.match(projects,/End of projects/)
  for (const url of ['https://example.org/code','https://example.org/project','https://example.org/contact','https://example.org/notes'])
    assert.ok(html.includes('href="'+url+'"'),url)
  assert.match(html,/data-sky-phase="dawn"/)
  assert.match(html,/<style[^>]*data-site-styles[^>]*>[\s\S]*?\[data-guest-site\][\s\S]*?#about[\s\S]*?#abcdef[\s\S]*?<\/style>/)
})
test('unsafe URLs stay inactive in nav, footer, contact, projects and all star cards',()=>{
  const p=fresh()
  const bad='javascript:alert(31337)'
  p.profile.github=bad;p.profile.blog=bad
  p.projects[0].url=bad;p.socials[0].url=bad
  p.socials[1].url='mailto:contact@example.org'
  const html=render(p)
  for(const output of [html,render(p,'projects'),render(p,'contact')])assert.ok(!output.includes('31337'))
  assert.ok(render(p,'contact').includes('href="mailto:contact@example.org"'))
  assert.ok(render(null).includes('Muel Nova'),'Page stays available before the guest publishes.')
})

let JSDOM
try{({JSDOM}=require(process.env.ZM_JSDOM_PATH||'jsdom'))}
catch(error){if(error.code!=='MODULE_NOT_FOUND'||process.env.ZM_JSDOM_PATH)throw error}
test('only opened star cards mount, with working links, Escape and mobile backdrop', {skip:!JSDOM}, async()=>{
  const pageHex=elf.subarray(entry.offset,entry.offset+entry.size).toString('hex')
  for(const mobile of [false,true]){
    const {w,q,d,until,startLive,close}=await prepareHomeDom(JSDOM)
    const media=w.matchMedia
    w.matchMedia=query=>query==='(max-width: 640px)'?{...media(query),matches:mobile}:media(query)
    w.openDaemon=async(signal,publish)=>{
      publish(pageHex)
      return {pid:24,signal,frameHex:pageHex,close(){}}
    }
    try{
      await startLive()
      await until(()=>q('[data-site-source="frame"]')&&q('[data-site-star="projects"]'))
      const visible=()=>q(mobile?'.star-card-mobile[data-open="true"]':'.star-card[data-open="true"]')
      const star=q('[data-site-star="projects"]')
      assert.equal(q('.star-card,.star-card-mobile'),null)
      star.click()
      await until(visible)
      assert.equal(star.getAttribute('aria-expanded'),'true')
      assert.equal(visible().querySelector('h3').textContent,fresh().skyCards[3].title)
      assert.equal(visible().querySelector('a').getAttribute('href'),fresh().projects[0].url)
      if(mobile){
        assert.ok(visible().parentElement.hasAttribute('data-guest-site'))
        q('.star-card-backdrop[data-open="true"]').click()
      }else{
        w.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape'}))
      }
      await until(()=>!visible())
      assert.equal(star.getAttribute('aria-expanded'),'false')
      assert.equal(d.querySelectorAll('[role="dialog"][inert]').length,1)
    }finally{close()}
  }
})

test('tab title follows the active guest name and restores browser metadata when the page closes',{skip:!JSDOM},async()=>{
  const {outputFiles}=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client'
    import {flushSync} from 'react-dom'
    import {SiteContentProvider} from './src/homeboot/SiteContent'
    const root=createRoot(document.getElementById('app'))
    window.setPage=page=>flushSync(()=>root.render(<SiteContentProvider page={page}><p>Homepage</p></SiteContentProvider>))
    window.closePage=()=>flushSync(()=>root.unmount())
  `},bundle:true,write:false,jsx:'automatic',tsconfig:'tsconfig.app.json',format:'iife',define:{'process.env.NODE_ENV':'"production"'}})
  const dom=new JSDOM('<title>Original metadata</title><div id="app"></div>',{runScripts:'outside-only'})
  const w=dom.window
  try{
    w.eval(outputFiles[0].text); w.setPage(null);assert.equal(w.document.title,'Original metadata')
    w.setPage({title:'Guest'});assert.equal(w.document.title,'Guest · zm.md')
    w.setPage({title:'<Live>'});assert.equal(w.document.title,'<Live> · zm.md')
    w.setPage({title:''});assert.equal(w.document.title,'zm.md')
    w.closePage();assert.equal(w.document.title,'Original metadata')
  }finally{dom.window.close()}
})
