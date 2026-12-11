import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import test from 'node:test'
import {gzipSync} from 'node:zlib'
import {loadGdbAssets} from '../src/homeboot/gdbAssets.ts'

test('hosted attach keeps the resident SDK, source and executable without another network check',async t=>{
  const resident={sdk:{},source:'source from boot',elf:Uint8Array.of(127,69,76,70)}
  const calls=[],bytes=gzipSync('test archive')
  const sha256=createHash('sha256').update(bytes).digest('hex'),size=bytes.length
  t.mock.method(globalThis,'fetch',async url=>{
    calls.push(url)
    if(url==='/lab/gdb-runtime/manifest.json')return Response.json({
      version:1,size,sha256,parts:[{file:'part-000.bin',size,sha256}],
    })
    if(url==='/lab/gdb-runtime/part-000.bin')return new Response(bytes)
    throw Error('Unexpected request for a resident asset: '+url)
  })
  const assets=await loadGdbAssets(new AbortController().signal,undefined,resident)
  assert.equal(assets.elf,resident.elf)
  assert.equal(assets.source,resident.source)
  assert.equal(assets.sdk,resident.sdk)
  assert.deepEqual(calls,['/lab/gdb-runtime/manifest.json','/lab/gdb-runtime/part-000.bin'])
})

test('a missing hosted manifest reports the failed asset step', async t => {
  const updates = []
  const resident = {sdk: {}, source: '', elf: new Uint8Array()}
  t.mock.method(globalThis, 'fetch', async () =>
    new Response('<html></html>', {headers: {'Content-Type': 'text/html'}}))
  await assert.rejects(loadGdbAssets(new AbortController().signal, update => updates.push(update), resident),
    /Pwndbg is missing from this build/)
  assert.deepEqual(updates.at(-1), {stage: 'assets', detail: 'Loading the Pwndbg manifest'})
})
