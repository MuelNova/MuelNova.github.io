import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {openHomeBoot,decodePage,encodeTitle} from '../src/homeboot/session.ts'

test('home fields have fixed byte widths, even for multibyte titles',()=>{
  for(const t of ['Hello sky','夜空','a'.repeat(31)+'🌙','']){
    const hex=encodeTitle(t)+'fabb000a'
    assert.equal(hex.length,72)
    assert.deepEqual(decodePage(hex),{title:t.startsWith('aaa')?'a'.repeat(31):t,tint:'#fabb00',dust:10})
  }
  assert.throws(()=>decodePage('00'),/Invalid memory/)
})
test('a cancelled restart cannot start Linux',async()=>{
  await assert.rejects(openHomeBoot(AbortSignal.abort(),()=>assert.fail()),{name:'AbortError'})
})

let installed = true
try{createRequire(import.meta.url).resolve('unkernel/node')}
catch(e){if(e.code!=='MODULE_NOT_FOUND'||process.env.REQUIRE_KERNEL==='1'||process.env.npm_lifecycle_event==='test:linux:required') throw e;installed=false}
test('unkernel runs both homepage breakpoints and emits modified memory on continue',{skip:!installed},async()=>{
  const [sdk,elf]=await Promise.all([import('unkernel/node'),readFile(new URL('../public/lab/home-boot',import.meta.url))])
  const s=await openHomeBoot(new AbortController().signal,async()=>({sdk,elf}))
  try {
    const base=s.initial.address
    assert.ok(base>0n);assert.deepEqual(decodePage(s.initial.hex),{title:'Muel Nova',tint:'#ffe066',dust:120})
    const hex=encodeTitle('Hello, sky')+'2277ee00'
    const a=await s.run('write',hex);assert.deepEqual(await s.run('read'),a)
    const b=await s.run('step');assert.deepEqual(b,{address:base,stage:1,hex})
    await assert.rejects(s.run('write',s.initial.hex),/Invalid write/)
    const c=await s.run('continue');assert.deepEqual(c,{address:base,stage:2,hex})
  } finally {s.close()}
})
