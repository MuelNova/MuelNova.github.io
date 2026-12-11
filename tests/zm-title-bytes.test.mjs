import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {build} from 'esbuild'
import {titleCapacity,titleField} from '../src/homeboot/titleField.ts'
const require=createRequire(import.meta.url)

test('raw title bytes stop at the declared field, even without a terminator',()=>{
  assert.equal(titleCapacity,32)
  const filled='41'.repeat(32)
  assert.equal(titleField(filled+'004344').bytes.length,32)
  assert.equal(titleField(filled+'004344').end,-1)
  assert.equal(titleField('414200'+filled).end,2)
})

test('the raw byte inspector includes the whole title and identifies the first terminator',async()=>{
  const {outputFiles}=await build({entryPoints:['src/homeboot/TitleMemory.tsx'],write:false,bundle:true,jsx:'automatic',platform:'node',format:'cjs',packages:'external',loader:{'.css':'empty'}})
  const module={exports:{}}
  new Function('require','module','exports',outputFiles[0].text)(require,module,module.exports)
  const {default:Title}=module.exports
  const render=hex=>renderToStaticMarkup(createElement(Title,{hex,suggest:()=>assert.fail('rendering may not execute a command')}))
  assert.equal(titleField('0'),null)
  const raw=Buffer.alloc(titleCapacity,65)
  assert.match(render(raw.toString('hex')+'002233'),/No NUL in this field\./)
  raw[17]=0;raw[27]=0
  const markup=render(raw.toString('hex'))
  assert.match(markup,/First NUL at byte 17/)
  assert.match(markup,/page\.title\[31\]/)
  assert.doesNotMatch(markup,/page\.title\[32\]/)
  assert.match(markup,/title="x\/32bx &amp;page.title"/)
})
