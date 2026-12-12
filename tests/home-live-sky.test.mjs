// The guest's &page.stars byte drives the actual homepage, including its
// navigation. The real GDB tests check this byte's source independently.
import assert from 'node:assert/strict'
import test from 'node:test'
import path from 'node:path'
import {createRequire} from 'node:module'
import {build} from 'esbuild'
import {skyStarCounts} from '../src/data/skyStars.ts'

test('one byte is divided between navigation and distant stars; lower-page dust follows the same density',()=>{
  for(const [byte,n,d,below] of [[0,0,0,0],[3,3,0,0],[7,7,0,0],[8,8,0,0],[9,8,1,0],[120,8,112,56],[255,8,247,72]]){
    assert.deepEqual(skyStarCounts(byte,8),{total:byte,navigation:n,distant:d,below})
  }
  assert.equal(skyStarCounts(undefined,8).total,120)
})

const {outputFiles}=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
  import {renderToStaticMarkup} from 'react-dom/server'
  import StarField from './src/sections/StarField'
  import SkyDust from './src/components/SkyDust'
  import {RemixContext} from './src/remix/useRemix'
  import {MotionCtx} from './src/hooks/useMotion'
  import {skyStarCounts} from './src/data/skyStars'
  import {stars} from './src/data/stars'
  export const paint=(dust,quiet)=>renderToStaticMarkup(<MotionCtx.Provider value={{motionOn:false,toggle(){}}}>
    <RemixContext.Provider value={{view:{seed:42,phase:'night',stars:[]},activeStar:null,processes:[],editable:false,setStar(){}}}>
      <StarField boot={{consoleOpen:quiet,page:{dust,skySeed:42,subtitle:'Site',tagline:'From guest'}}}/>
      {!quiet&&<SkyDust count={skyStarCounts(dust,stars.length).below} seed={42}/>}
    </RemixContext.Provider></MotionCtx.Provider>)
`},bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',
alias:{'@':path.resolve('src')},external:['react','react-dom','react-dom/server','react/jsx-runtime'],loader:{'.css':'empty','.md':'text','.txt':'text'}})
const require=createRequire(import.meta.url),mod={exports:{}}
new Function('module','exports','require',outputFiles[0].text)(mod,mod.exports,require)
const {paint}=mod.exports
const attr=(s,name)=>Array.from(s.matchAll(new RegExp(' '+name+'="([^"]*)"','g')),m=>m[1])
const positions=s=>Array.from(s.matchAll(/class="anim-star-drift absolute" style="left:([^;]+);top:([^;]+);/g),m=>m[1]+','+m[2])

test('the same real homepage draws 0, 3, 7 or 120 points in both normal and quiet debugger views',()=>{
  for(const quiet of [false,true]){
    const empty=paint(0,quiet)
    assert.deepEqual(attr(empty,'data-site-star'),[])
    assert.equal(attr(empty,'data-sky-dust').length,0);assert.equal(attr(empty,'data-body-dust').length,0)
    assert.doesNotMatch(empty,/class="constellation-line"|class="shooting-star/)
    const a=paint(3,quiet),b=paint(7,quiet),dense=paint(120,quiet)
    assert.deepEqual(attr(a,'data-site-star'),['identity','research','ctf'])
    assert.equal(attr(b,'data-site-star').length,7)
    assert.deepEqual(attr(b,'data-site-star').slice(0,3),attr(a,'data-site-star'))
    assert.equal(new Set(positions(a)).size,3)
    assert.deepEqual(positions(b).slice(0,3),positions(a),'changing page.stars must not reshuffle existing buttons')
    assert.equal(attr(a,'data-sky-dust').length,0);assert.equal(attr(b,'data-sky-dust').length,0)
    assert.equal(attr(dense,'data-site-star').length,8);assert.equal(attr(dense,'data-sky-dust').length,112)
    assert.equal(attr(dense,'data-body-dust').length,quiet?0:56)
    assert.doesNotMatch(dense,/Sky from the target|Next chart|live-sky-chart/)
  }
})
