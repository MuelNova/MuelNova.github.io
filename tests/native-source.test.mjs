import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {copyFile, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

test('the native release is reusable and changing any frame source invalidates it', async t => {
  const repo = new URL('../', import.meta.url)
  const root = await mkdtemp(path.join(os.tmpdir(), 'zm-native-sources-'))
  t.after(() => rm(root, {recursive:true, force:true}))
  const native = path.join(root, 'experiments/home-gdb-target')
  await Promise.all([native,'public/lab','scripts'].map(dir=>mkdir(path.resolve(root,dir), {recursive:true})))
  const inputs = ['frame.c','frame-state.h','frame.stars']
  const files = ['public/lab/zm.c','public/lab/zm.md','scripts/starlight.ts',
    ...['build.py','build-state.json',...inputs].map(name=>'experiments/home-gdb-target/'+name)]
  await Promise.all(files.map(name => copyFile(new URL(name, repo), path.join(root,name))))

  // Freeze the public schema and defaults for this isolated build fixture.
  const defaults = spawnSync(process.execPath, ['experiments/home-gdb-target/site-defaults.mjs'], {cwd:repo})
  assert.equal(defaults.status, 0, defaults.stderr.toString())
  await writeFile(path.join(native,'site-defaults.mjs'),
    'process.stdout.write('+JSON.stringify(defaults.stdout.toString())+')\n')
  // A stale target must start a rebuild, which requires author input before Clang.
  const run = () => spawnSync('python3', [path.join(native,'build.py'),'--if-needed'],
    {cwd:root, encoding:'utf8', env:{...process.env, CI:'1', ZM_STAR_KEY:'', NODE:process.execPath}})
  const initial = run()
  assert.equal(initial.status, 0, initial.stderr)
  assert.match(initial.stdout, /up to date/)

  const binary = path.join(root, 'public/lab/zm.md')
  const released = await readFile(binary)
  for (const name of inputs) {
    const file = path.join(native, name)
    const original = await readFile(file)
    await writeFile(file, Buffer.concat([original, Buffer.from('\n')]))
    const changed = run()
    assert.notEqual(changed.status, 0, name)
    assert.match(changed.stderr, /ZM_STAR_KEY/, name)
    assert.deepEqual(await readFile(binary), released, name)
    await writeFile(file, original)
  }
})
