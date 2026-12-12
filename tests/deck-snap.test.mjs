import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import test from 'node:test'
import {deckTarget} from '../src/hooks/deckSnap.ts'
import {prepareHomeDom} from './fixtures/home-dom.mjs'

// 800px viewport, two full screens, a long catalogue, then short chapters.
const panels = [
  {top:0,height:800}, {top:800,height:800}, {top:1600,height:1300},
  {top:2900,height:600}, {top:3500,height:500},
]
const target = (from,y) => deckTarget(panels,from,y,800,3400)

test('a nudge returns to the current stop; a deliberate gesture advances one chapter',()=>{
  assert.equal(target(0,45),0)
  assert.equal(target(800,756),800)
  assert.equal(target(0,100),800)
  assert.equal(target(800,690),0)
  assert.equal(target(800,920),1600)
})

test('a tall chapter scrolls freely and snaps to the edge facing the reader',()=>{
  assert.equal(target(1600,1730),1730)
  assert.equal(target(2075,1860),1860)
  assert.equal(target(2100,2140),2100)
  assert.equal(target(2100,2220),2900)
  assert.equal(target(2900,2780),2100)
  assert.equal(target(1600,1480),800)
})

test('flings land locally, direction changes work mid-glide, and the footer is reachable',()=>{
  assert.equal(target(0,1460),1600)
  assert.equal(target(0,1960),1960)
  assert.equal(target(3400,890),800)
  assert.equal(target(620,490),0)
  assert.equal(target(2900,3000),3400)
  assert.equal(target(3400,3300),2900)
})

let JSDOM
try { ({JSDOM}=createRequire(import.meta.url)(process.env.ZM_JSDOM_PATH || 'jsdom')) }
catch (error) { if (error.code!=='MODULE_NOT_FOUND' || process.env.ZM_JSDOM_PATH) throw error }

test('passive wheels count the first delta and a glide yields to reversals and keys', {skip:!JSDOM}, async()=>{
  const {w,d,q,start,until,close} = await prepareHomeDom(JSDOM)
  try {
    const media = w.matchMedia
    w.matchMedia = query => ({...media(query),matches:query.includes('pointer: fine')})
    w.innerHeight = 800
    Object.defineProperty(d.documentElement,'scrollHeight',{value:4200})
    start()
    await until(()=>d.documentElement.dataset.motion==='on')
    q('#sky').getBoundingClientRect = ()=>({top:-w.scrollY,height:800})
    q('#about').getBoundingClientRect = ()=>({top:800-w.scrollY,height:800})
    w.scrollTo = ({top}) => { w.scrollY = top }
    // Chromium can update scrollY before delivering the passive wheel event.
    function wheel(deltaY) {
      w.scrollY += deltaY
      w.dispatchEvent(new w.WheelEvent('wheel',{deltaY}))
      w.dispatchEvent(new w.Event('scroll'))
    }
    wheel(120)
    await until(()=>w.scrollY>600)
    // Reverse before the preceding animation frame's scroll event arrives.
    wheel(-120)
    const reversed = w.scrollY
    await until(()=>w.scrollY<reversed)
    w.dispatchEvent(new w.KeyboardEvent('keydown',{key:'ArrowUp'}))
    const stopped = w.scrollY
    await new Promise(resolve=>w.requestAnimationFrame(()=>w.requestAnimationFrame(resolve)))
    assert.equal(w.scrollY,stopped)
  } finally { close() }
})
