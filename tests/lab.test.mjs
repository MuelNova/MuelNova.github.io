// Run with Node 22.18+ (built-in TypeScript stripping): node --test tests/lab.test.mjs
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { inspectElf, inspectNova } from '../src/lib/showcaseLab.ts'
import { openLinux } from '../src/lib/linuxLab.ts'

const readGuest = name => readFile(new URL('../public/lab/' + name, import.meta.url))
const [nova, meteor] = await Promise.all([readGuest('nova'), readGuest('meteor')])

test('shipped guest programs have 64-bit little-endian AArch64 ELF headers', () => {
  for (const bytes of [nova, meteor]) {
    assert.deepEqual([...bytes.subarray(0, 6)], [0x7f, 69, 76, 70, 2, 1])
    assert.equal(bytes.readUInt16LE(16), 2) // executable
    assert.equal(bytes.readUInt16LE(18), 183) // AArch64
  }
})

test('inspection reads the actual section table and strings, including an offset byte view', () => {
  const bytes = Buffer.concat([Buffer.alloc(17), nova]).subarray(17)
  const { sections, strings } = inspectElf(bytes)
  const sectionNames = sections.map(line => line.trim().split(/\s+/)[0])
  for (const name of ['.text', '.rodata', '.sidequests', '.symtab', '.shstrtab']) {
    assert.ok(sectionNames.includes(name), name)
  }
  assert.ok(strings.some(value => value.includes('Muel Nova')))
  assert.ok(strings.some(value => value.includes('rhinebar')))
  const changed = Buffer.from(bytes)
  changed.write('starcode', changed.indexOf('rhinebar'), 'ascii')
  assert.ok(inspectElf(changed).strings.some(value => value.includes('starcode')))
})

test('empty files, truncation and HTML fallback documents report an inspection error', () => {
  for (const bytes of [new Uint8Array(), nova.subarray(0, 55), nova.subarray(0, 128), Buffer.from('<!doctype html>')]) {
    assert.throws(() => inspectElf(bytes), /ELF/)
  }
})

test('local inspection fetches only the download, preserving the supplied signal', async t => {
  const controller = new AbortController()
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/lab/nova')
    assert.equal(options.signal, controller.signal)
    return new Response(nova)
  })
  assert.deepEqual(await inspectNova(controller.signal), inspectElf(nova))
  assert.equal(fetch.mock.callCount(), 1)
})

test('failed asset fetch reports its HTTP status', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }))
  await assert.rejects(inspectNova(), /404/)
})

test('a browser missing JSPI never stages or loads a VM', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(WebAssembly, 'Suspending')
  let loaded = false
  try {
    delete WebAssembly.Suspending
    await assert.rejects(openLinux(undefined, () => { loaded = true }), /JSPI/)
    assert.equal(loaded, false)
  } finally {
    if (descriptor) Object.defineProperty(WebAssembly, 'Suspending', descriptor)
  }
})

test('public guest binaries bypass CV negotiation, even for curl', async () => {
  const { default: worker } = await import('../worker/index.js')
  const env = { ASSETS: { fetch: req => {
    const file = new URL(req.url).pathname.split('/').pop()
    return new Response(file === 'nova' ? nova : meteor, { headers: { 'content-type': 'application/octet-stream' } })
  } } }
  for (const [name, expected] of [['nova', nova], ['meteor', meteor]]) {
    const response = await worker.fetch(new Request('https://example.test/lab/' + name, { headers: { 'user-agent': 'curl/8' } }), env)
    assert.equal(response.headers.get('content-type'), 'application/octet-stream')
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected)
  }
})

test('existing curl, Markdown and PDF routes remain intact beside the lab', async () => {
  const { default: worker } = await import('../worker/index.js')
  const env = { ASSETS: { fetch: req => new Response(new URL(req.url).pathname) } }
  for (const [name, expected, mime] of [['/', '/cv.txt', 'text/plain'], ['/cv.md', '/cv.md', 'text/markdown']]) {
    const response = await worker.fetch(new Request('https://example.test' + name, { headers: { 'user-agent': 'curl/8' } }), env)
    assert.equal(await response.text(), expected)
    assert.ok(response.headers.get('content-type').startsWith(mime))
  }
  const pdf = await worker.fetch(new Request('https://example.test/pdf'), env)
  assert.equal(pdf.status, 302)
  assert.equal(new URL(pdf.headers.get('location')).pathname, '/cv.pdf')
})

test('CV routing preserves validators, partial reads and negotiated variants', async () => {
  const { default: worker } = await import('../worker/index.js')
  const env = { ASSETS: { fetch: async request => {
    if (request.headers.has('if-none-match')) return new Response(null, {status:304, headers:{ETag:'"cv"'}})
    if (request.headers.has('range')) return new Response('cv', {status:206, headers:{'Content-Range':'bytes 0-1/123'}})
    return new Response('homepage', {headers:{'content-type':'text/html', Vary:'Accept-Encoding'}})
  } } }
  const get = (path,headers={}) => worker.fetch(new Request('https://example.test'+path,{headers}),env)
  const cached=await get('/',{'user-agent':'curl/8','if-none-match':'"cv"'})
  assert.equal(cached.status,304)
  assert.equal(cached.headers.get('etag'),'"cv"')
  assert.match(cached.headers.get('vary'),/user-agent/i)
  const range=await get('/cv/',{range:'bytes=0-1'})
  assert.equal(range.status,206)
  assert.equal(range.headers.get('content-range'),'bytes 0-1/123')
  const html=await get('/')
  assert.match(html.headers.get('vary'),/accept-encoding/i)
  assert.match(html.headers.get('vary'),/user-agent/i)
  assert.equal((await get('/cv.md')).status,404)
})
