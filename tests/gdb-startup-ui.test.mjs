import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { build } from 'esbuild'
import { emptyGdbState, emptyStartup, updateStartup } from '../src/homeboot/gdbTypes.ts'

const require = createRequire(import.meta.url)

// No browser, WASM, guest, or optional DOM emulator is needed for these checks.
test('startup events retain bounded real messages, clear stale transfer data and preserve an unchanged state', () => {
  const initial = emptyStartup(100)
  const transfer = updateStartup(initial, {stage:'download',loadedBytes:2**20,totalBytes:3*2**20,detail:'Part 1'})
  assert.equal(updateStartup(transfer,{loadedBytes:-5}),transfer)
  const cacheHit = updateStartup(transfer,{persistentBytesRead:2**19})
  assert.notEqual(cacheHit,transfer)
  assert.equal(updateStartup(cacheHit,{loadedBytes:transfer.loadedBytes,persistentBytesRead:2**19}),cacheHit)
  assert.equal(updateStartup(cacheHit,{lines:['cache checked']}).persistentBytesRead,2**19)
  const compile = updateStartup(cacheHit, {detail:'Compiling the kernel'})
  assert.equal(compile.persistentBytesRead,undefined)
  assert.equal(updateStartup(cacheHit,{stage:'attach'}).persistentBytesRead,undefined)
  assert.equal(compile.loadedBytes, undefined)
  assert.equal(compile.totalBytes, undefined)
  const moreLogs = updateStartup(transfer, {lines:['[kernel] status']})
  assert.equal(moreLogs.loadedBytes,transfer.loadedBytes)
  assert.equal(moreLogs.totalBytes,transfer.totalBytes)
  const boot = updateStartup(transfer, {stage:'boot',lines:['[kernel] kernel message\r\n[guest] ready', '\x1b[31m[GDB] startup\x1b[0m']})
  assert.equal(boot.startedAt,100)
  assert.equal(boot.loadedBytes,undefined)
  assert.equal(boot.totalBytes,undefined)
  assert.equal(boot.detail,'')
  assert.deepEqual(boot.lines,['[kernel] kernel message','[guest] ready','[GDB] startup'])
  assert.deepEqual(initial.lines,[])
  const bounded=updateStartup(boot,{lines:Array.from({length:96},(_,i)=>'line '+i).concat('x'.repeat(5000))})
  assert.equal(bounded.lines.length,48)
  assert.equal(bounded.lines[0],'line 49')
  assert.equal(bounded.lines.at(-1).length,320)
})

test('startup UI reports only known transfer totals, actual log output and usable failure details', async () => {
  const compiled=await build({entryPoints:['src/homeboot/GdbPanel.tsx'],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty'}})
  const module={exports:{}}
  new Function('require','module','exports',compiled.outputFiles[0].text)(require,module,module.exports)
  const render=(desk)=>renderToStaticMarkup(createElement(module.exports.default,{desk}))
  const desk=emptyGdbState()
  assert.equal(desk.pluginStatus,'loading')
  const starting=render(desk)
  assert.match(starting,/Checking browser support/)
  assert.match(starting,/\d+:\d{2} elapsed/)
  assert.doesNotMatch(starting,/<progress|Latest boot messages|time remaining/i)
  const transfer=updateStartup(desk.startup,{stage:'download',loadedBytes:4*2**20,totalBytes:8*2**20})
  const download=render({...desk,startup:transfer})
  assert.match(download,/<progress[^>]*value="4194304"[^>]*max="8388608"/)
  assert.match(download,/4\.0 MiB \/ 8\.0 MiB/)
  const unknown=render({...desk,startup:updateStartup(desk.startup,{stage:'download',loadedBytes:1024})})
  assert.match(unknown,/1\.0 KiB/)
  assert.doesNotMatch(unknown,/<progress|Infinity|NaN/)
  const blocks=updateStartup(desk.startup,{stage:'pwndbg',loadedBytes:24*2**20,persistentBytesRead:20*2**20})
  assert.match(render({...desk,startup:blocks}),/24\.0 MiB read · 20\.0 MiB from browser cache/)
  const cold=updateStartup(blocks,{persistentBytesRead:0})
  assert.match(render({...desk,startup:cold}),/24\.0 MiB read/)
  assert.doesNotMatch(render({...desk,startup:cold}),/from browser cache|downloaded/i)
  const boot=updateStartup(transfer,{stage:'boot',lines:['[kernel] actual <tag>']})
  const booting=render({...desk,startup:boot})
  assert.match(booting,/<details class="gd-boot-log"><summary>Diagnostics<\/summary>/)
  assert.match(booting,/Latest boot messages/)
  const failed=render({...desk,startup:boot,status:'error',error:'setup failed'})
  assert.match(failed,/Booting Linux/)
  assert.match(failed,/<details class="gd-boot-log" open=""[^>]*><summary>Boot log<\/summary>/)
  assert.match(failed,/\[kernel\] actual &lt;tag&gt;/)
  assert.match(failed,/role="alert"[^>]*>setup failed/)
  assert.doesNotMatch(failed,/<progress|4\.0 MiB/)
  for(const [stage,label] of [['connect','Using the running Linux guest'],['attach','Attaching to zm.md'],['pwndbg','Loading Pwndbg']]){
    const existing=render({...desk,startup:updateStartup(desk.startup,{stage})})
    assert.ok(existing.includes(label))
    assert.doesNotMatch(existing,/Booting Linux|Starting Pwndbg|Checking browser support/)
  }
  const ready=render({...desk,startup:boot,status:'stopped',pluginStatus:'ready',prompt:'pwndbg> ',busy:false})
  assert.match(ready,/<details class="gd-boot-log"><summary>Diagnostics<\/summary>[^]*?Boot log output/)
  assert.doesNotMatch(ready,/Latest boot messages|elapsed/)
})
