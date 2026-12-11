import type {SceneNode, ScenePackage} from './presentation.ts'
import {sceneStyle} from './sceneStyle.ts'
import {mulberry32} from '../data/skyLayout.ts'

declare const __ZM_STARDUST__: string
const dots = typeof __ZM_STARDUST__ === 'string' ? __ZM_STARDUST__ : ''
const {words, table}: {words: Record<string,string>; table: Omit<ScenePackage,'css'>} = dots
  ? JSON.parse(new TextDecoder().decode(Uint8Array.from(dots, (c,i) => (c.charCodeAt(0) - 0x2800) ^ (i % 8) * 31)))
  : {words: {}, table: {version:1, fields:{}, sessionFiles:[], scenes:[]}}

const prefix = words.cssPrefix

function element(tag: string, attrs: Record<string, string | boolean | number>, ...children: SceneNode[]): SceneNode {
  return {tag, attrs, children}
}

function point(index: number, name: SceneNode): SceneNode {
  const base = words.cssPrefix + '-point'
  return element('div', {className: base + ' ' + base + '-' + index, [words.itemAttr]: index},
    element('i', {'aria-hidden': true}),
    element('span', {}, element('small', {}, 'P' + index), ' ', element('bdi', {}, name)))
}

// One path per depth, including the faint band of stars along the arc.
// Build these only for the final frame, never during a normal homepage visit.
function nightSky() {
  const rng = mulberry32(2026)
  function dust(count: number, band = false) {
    return Array.from({length:count},()=>{
      const x = Math.floor(1000*rng())
      const y = band ? 390 - .31*x + 100*(rng()+rng()+rng()-1.5) : rng()*600
      return `M${x} ${Math.round(y)}h.1`
    }).join('')
  }
  return element('svg', {className:prefix+'-sky',viewBox:'0 0 1000 600',preserveAspectRatio:'xMidYMid slice','aria-hidden':true},
    element('path',{d:dust(720)+dust(650,true)}),
    element('path',{d:dust(190)}),
    element('path',{d:dust(50)}))
}

function finale() {
  const arc='M22 56C43 57 56 31 78 32'
  return element('figure', {
    className:prefix+'-'+words.complete, [words.stateAttr]:words.complete, 'aria-label':words.title,
  }, nightSky(),
  element('svg',{className:prefix+'-ridge',viewBox:'0 0 1000 100',preserveAspectRatio:'none','aria-hidden':true},
    element('path',{d:'M0 4 76 34 115 29 220 55 268 45 345 69 400 62 457 73 518 64 558 66 654 43 678 47 793 21 858 39 937 13 1000 19V100H0Z'}),
    element('path',{d:'M0 17 60 27 170 67 241 57 298 61 376 79 483 88 569 73 635 70 706 54 751 57 857 42 901 48 1000 14V100H0Z'}),
    element('path',{d:'M0 29Q127 66 250 75T515 92Q613 80 723 77T1000 39V100H0Z'})),
  element('div', {className:prefix+'-plate'},
    element('svg', {viewBox:'0 0 100 100',preserveAspectRatio:'none','aria-hidden':true},
      element('path',{className:prefix+'-thread',d:arc}),
      element('path',{className:prefix+'-beam',d:arc})),
    point(1,'Muel Nova'), point(2,{offset:0,length:32})),
  element('figcaption', {}, words.credits, element('span', {}, '— Nova')))
}

let finalView: SceneNode | undefined
const scene: ScenePackage = {
  ...table,
  css: dots ? sceneStyle(prefix,words.stateAttr,words.ready) : '',
  scenes: table.scenes.map(item=>item.replace
    ? {...item, get tree(){return finalView ??= finale()}}
    : item),
}

export default scene
