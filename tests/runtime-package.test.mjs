import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'

const run = promisify(execFile)
const source = new URL('../experiments/runtime/prepare.mjs', import.meta.url)
const [pkg, lock] = await Promise.all(['package.json', 'package-lock.json'].map(async file =>
  JSON.parse(await readFile(new URL('../' + file, import.meta.url), 'utf8'))))
const version = pkg.dependencies.unkernel

test('unkernel is pinned and required by installation, dev, build and release', () => {
  const root = lock.packages[''], entry = lock.packages['node_modules/unkernel']
  assert.match(version, /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/)
  assert.equal(root.dependencies.unkernel, version)
  assert.equal(entry.version, version)
  assert.equal(entry.resolved, 'https://registry.npmjs.org/unkernel/-/unkernel-' + version + '.tgz')
  assert.equal(entry.optional, undefined)
  assert.ok(!root.optionalDependencies?.unkernel && !pkg.optionalDependencies?.unkernel)
  for (const hook of ['postinstall', 'predev', 'prebuild']) assert.match(pkg.scripts[hook], /runtime\/prepare\.mjs/)
  assert.match(pkg.scripts['build:release'], /npm run test:linux:required/)
  assert.match(pkg.scripts['test:linux:required'], /tests\/debug-live\.test\.mjs/)
})

// The test package has the distribution's file layout and a tiny valid wasm module.
// It exercises packaging only. The release suite boots the actual runtime.
async function fixture(t, installed = true) {
  const dir = await mkdtemp(path.join(tmpdir(), 'zm-runtime-package-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const sdk = path.join(dir, 'node_modules/unkernel'), scriptDir = path.join(dir, 'experiments/runtime')
  const target = path.join(dir, 'public/lab/runtime'), script = path.join(scriptDir, 'prepare.mjs')
  await Promise.all([mkdir(scriptDir, { recursive: true }), mkdir(target, { recursive: true })])
  await Promise.all([
    copyFile(source, script),
    writeFile(path.join(dir, 'package.json'), JSON.stringify({ dependencies: { unkernel: version } })),
    writeFile(path.join(target, 'state.json'), JSON.stringify({ available: true, version: 'previous' })),
  ])
  if (installed) {
    await mkdir(path.join(sdk, 'dist'), { recursive: true })
    await Promise.all([
      writeFile(path.join(sdk, 'package.json'), JSON.stringify({ name: 'unkernel', version, exports: { './web': './dist/web.mjs' } })),
      writeFile(path.join(sdk, 'dist/web.mjs'), 'export const fixture = true\n'),
      writeFile(path.join(sdk, 'dist/unkernel.wasm'), Buffer.from([0,97,115,109,1,0,0,0,1,1,0])),
      ...['LICENSE', 'LICENSE-MIT', 'THIRD-PARTY.md'].map(f => writeFile(path.join(sdk, f), 'fixture')),
    ])
  }
  return { sdk, target, prepare: () => run(process.execPath, [script], { cwd: dir, env: { ...process.env, NODE_PATH: '' } }),
    state: async () => JSON.parse(await readFile(path.join(target, 'state.json'), 'utf8')) }
}

test('missing required package fails and clears a previously available manifest', async t => {
  const f = await fixture(t, false)
  await assert.rejects(f.prepare(), /required unkernel distribution/)
  assert.deepEqual(await f.state(), { available: false, version: null })
})

test('a previous output cannot conceal a missing kernel or a version mismatch', async t => {
  const f = await fixture(t)
  await f.prepare()
  assert.deepEqual(await f.state(), { available: true, version })
  const manifest = path.join(f.sdk, 'package.json')
  const data = JSON.parse(await readFile(manifest, 'utf8'))
  await writeFile(manifest, JSON.stringify({ ...data, version: '0.0.1' }))
  await assert.rejects(f.prepare(), /Unexpected unkernel version/)
  assert.equal((await f.state()).available, false)
  await writeFile(manifest, JSON.stringify(data))
  const wasm = path.join(f.sdk, 'dist/unkernel.wasm')
  await writeFile(wasm, 'broken payload')
  await assert.rejects(f.prepare(), /invalid WebAssembly header/)
  await rm(wasm)
  await assert.rejects(f.prepare(), /ENOENT/)
  assert.equal((await f.state()).available, false)
  assert.ok((await readFile(path.join(f.target, 'unkernel.wasm'))).length > 8)
})
