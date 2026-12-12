import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import test from 'node:test'
import {layoutSky, randomLayout} from '../src/data/skyLayout.ts'
import {stars} from '../src/data/stars.ts'
import {prepareHomeDom} from './fixtures/home-dom.mjs'

test('seeded hit areas including labels and drift clear the controls and one another', () => {
  for (const [width,height,heroWidth,heroHeight] of [
    [320,568,288,198], [320,568,288,270], [375,667,320,208], [390,844,344,226],
    [568,320,318,154], [667,375,327,158], [740,320,325,156], [844,390,344,154],
    [768,1024,404,228], [1024,600,416,213], [1280,720,478,246], [1440,900,590,282],
  ]) {
    const mobile = width <= 700
    const launcherTop = height - (mobile ? 60 : 68)
    const launchX = mobile ? width/2 : width-165
    const frame = {width,height,heroWidth,heroHeight,navBottom:76,launcherTop,launcherWidth:260,hintTop:height-100}
    for (let seed=0; seed<128; seed++) {
      const {points,buttonWidth,buttonHeight,center,scale,drift,showHint} = layoutSky(stars,seed,frame)
      assert.ok(buttonWidth >= 68 && buttonHeight >= 44)
      const obstacles = [
        [launchX-130,launcherTop,launchX+130,height],
        [(width-heroWidth*scale)/2,center-heroHeight*scale/2,(width+heroWidth*scale)/2,center+heroHeight*scale/2],
      ]
      if (showHint) obstacles.push([0,frame.hintTop,width,height])
      for (const {id} of stars) {
        const cx = points[id].x*width/100, cy = points[id].y*height/100+8
        const l = cx-buttonWidth/2, r = cx+buttonWidth/2+(drift?6:0)
        const t = cy-buttonHeight/2-(drift?10:0), b = cy+buttonHeight/2
        const label = `${width}x${height} seed ${seed} ${id}`
        assert.ok(l>=0 && r<=width && t>=frame.navBottom && b<=height,label)
        assert.ok(obstacles.every(([x,y,right,bottom]) => r<=x || l>=right || b<=y || t>=bottom),label)
        obstacles.push([l,t,r,b])
      }
    }
  }
})

test('remix poster positions remain reproducible in both aspect ratios', () => {
  const a = randomLayout(stars,42)
  assert.deepEqual(randomLayout(stars,42),a)
  assert.notDeepEqual(randomLayout(stars,0),a)
  for (const {id} of stars) {
    for (const key of ['x','y','mx','my']) assert.ok(a[id][key]>0 && a[id][key]<100)
  }
})

let JSDOM
try { ({JSDOM}=createRequire(import.meta.url)(process.env.ZM_JSDOM_PATH || 'jsdom')) }
catch (error) { if (error.code!=='MODULE_NOT_FOUND' || process.env.ZM_JSDOM_PATH) throw error }

test('previews yield to one pinned star, and every card has a section destination', {skip:!JSDOM}, async () => {
  const {w,d,q,start,until,close} = await prepareHomeDom(JSDOM)
  try {
    start()
    const button = id => q(`[data-site-star="${id}"]`)
    const active = () => q('.star-card[data-open="true"]')
    await until(()=>button('projects'))
    assert.equal(q('.hero-main a'),null)
    assert.ok(q('nav a[href="#publications"]'))
    assert.match(q('footer').textContent,/MADE WITH MAGIC & HEART/)
    const star = button('projects')
    const hover = el => el.dispatchEvent(new w.MouseEvent('mouseover',{bubbles:true}))
    hover(star)
    await until(active)
    assert.equal(active().querySelectorAll('li').length,3)
    star.click()
    await until(()=>star.getAttribute('aria-label').includes('collapse'))
    hover(button('cv'))
    assert.equal(active().querySelector('.star-destination').dataset.flightSource,'projects')
    star.click()
    await until(()=>!active())
    star.focus()
    await until(active)
    active().querySelector('button').focus()
    w.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape'}))
    await until(()=>!active())
    assert.equal(d.activeElement,star)
    const targets = new Set()
    for (const {id} of stars) {
      button(id).click()
      await until(active)
      assert.equal(d.querySelectorAll('.star-card[data-open="true"]').length,1)
      const link = active().querySelector('.star-destination')
      assert.equal(link.dataset.flightSource,id)
      assert.ok(q(link.hash))
      if(id==='research')assert.equal(link.hash,'#publications')
      if(id==='cv'){
        assert.deepEqual([...active().querySelectorAll('a[download]')].map(a=>a.pathname),['/cv.pdf','/cv.md','/cv.txt'])
        assert.doesNotMatch(active().textContent,/curl|man page/)
      }
      targets.add(link.hash)
      q('#sky').click()
      await until(()=>!active())
    }
    assert.deepEqual(targets,new Set(['#projects','#about','#journey','#publications','#skills','#cv','#contact']))
  } finally { close() }
})

test('project art and captions follow pointer and keyboard selection in both groups', {skip:!JSDOM}, async () => {
  const {w,d,q,start,until,close} = await prepareHomeDom(JSDOM)
  try {
    start()
    await until(()=>q('.project-preview'))
    const rows = [...d.querySelectorAll('[data-project-index]')]
    const prints = new Set()
    for (const row of rows) {
      const link = row.querySelector('a')
      assert.equal(link.querySelector('svg').getAttribute('aria-hidden'),'true')
      if (row.dataset.projectIndex % 2) link.focus()
      else link.dispatchEvent(new w.MouseEvent('mouseover',{bubbles:true}))
      await until(()=>q('.project-preview').dataset.previewIndex===row.dataset.projectIndex)
      assert.equal(q('.project-caption').textContent,link.querySelector('.project-name').textContent)
      prints.add(q('.project-preview .project-stamp').innerHTML)
    }
    assert.equal(prints.size,rows.length)
  } finally { close() }
})

test('"Publish!" counts spells without adding papers, with or without motion', {skip:!JSDOM}, async () => {
  const {w,q,start,until,close} = await prepareHomeDom(JSDOM)
  try {
    start()
    const result = () => q('.paper-caption p')?.textContent
    const replay = () => q('.paper-caption button')
    await until(()=>result())
    assert.equal(q('.paper-scene').dataset.phase,'still')
    assert.equal(replay().textContent,'"Publish!"')
    assert.equal(result(),'0 papers · 1 spell')
    replay().click()
    await until(()=>result()==='0 papers · 2 spells')
    assert.equal(q('.paper-scene').dataset.phase,'still')
    q('nav button[aria-pressed]').click()
    await until(()=>w.document.documentElement.dataset.motion==='on')
    for (const n of [3,4]){
      replay().click()
      await until(()=>replay().getAttribute('aria-disabled')==='true')
      replay().click()
      assert.equal(result(),`0 papers · ${n-1} spells`)
      q('.paper-meteor').dispatchEvent(new w.Event('animationend',{bubbles:true}))
      await until(()=>replay().getAttribute('aria-disabled')==='false')
      assert.equal(result(),`0 papers · ${n} spells`)
    }
  } finally { close() }
})

test('a coarse-pointer sheet contains keyboard focus and returns it after a downward swipe', {skip:!JSDOM}, async () => {
  const {w,d,q,start,until,close} = await prepareHomeDom(JSDOM)
  const media = w.matchMedia
  w.matchMedia = query => query.includes('pointer: coarse') ? {...media(query),matches:true} : media(query)
  try {
    start()
    await until(()=>q('[data-site-star="projects"]'))
    const star = q('[data-site-star="projects"]')
    const sheet = () => q('.star-card-mobile[data-open="true"]')
    star.click()
    await until(sheet)
    const closeButton = sheet().querySelector('button')
    assert.equal(d.activeElement,closeButton)
    closeButton.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true}))
    assert.equal(d.activeElement,sheet().querySelector('.star-destination'))
    const heading = sheet().querySelector('.star-heading')
    heading.dispatchEvent(Object.assign(new w.Event('touchstart',{bubbles:true}),{touches:[{clientX:90,clientY:100}]}))
    heading.dispatchEvent(Object.assign(new w.Event('touchend',{bubbles:true}),{changedTouches:[{clientX:94,clientY:190}]}))
    await until(()=>!sheet())
    assert.equal(d.activeElement,star)
  } finally { close() }
})
