// Keep the distribution's relative imports and kernel URL intact. Only copied
// static assets are served to visitors; the site never imports code from a CDN.
import { copyFile, cp, mkdir, open, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const out = fileURLToPath(new URL('../../public/lab/runtime/', import.meta.url))
await mkdir(out, { recursive: true })
const state = (available, version) => writeFile(join(out, 'state.json'), JSON.stringify({ available, version }) + '\n')
// A failed prepare must never leave an older manifest declaring success.
await state(false, null)
let entry
try {
  entry = createRequire(import.meta.url).resolve('unkernel/web')
} catch (error) {
  throw new Error('Cannot load the required unkernel distribution. Run npm ci with the project lockfile.', { cause: error })
}
const dist = dirname(entry)
let root = dist
let manifest
while (root !== dirname(root)) {
  const candidate = await readFile(join(root, 'package.json'), 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (candidate) {
    const pkg = JSON.parse(candidate)
    if (pkg.name === 'unkernel') { manifest = pkg; break }
  }
  root = dirname(root)
}
if (!manifest) throw new Error('Cannot locate the unkernel package manifest')
const {version} = manifest
const project = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'))
if (version !== project.dependencies.unkernel) throw new Error('Unexpected unkernel version: ' + version)
if (basename(entry) !== 'web.mjs' || !(await stat(entry)).size)
  throw new Error('Invalid browser entry for the pinned unkernel version')
// Verify the input package before copying. Old build artifacts cannot satisfy this check.
const kernel = await open(join(dist, 'unkernel.wasm'), 'r')
try {
  const header = Buffer.alloc(8)
  const { bytesRead } = await kernel.read(header, 0, header.length, 0)
  if (bytesRead !== 8 || !header.equals(Buffer.from([0, 97, 115, 109, 1, 0, 0, 0])) || (await kernel.stat()).size <= 8)
    throw new Error('The installed unkernel.wasm is missing or has an invalid WebAssembly header.')
} finally {
  await kernel.close()
}
await Promise.all([
  // Preserve relative module and wasm URLs exactly as shipped by the package.
  cp(dist, out, {
    recursive: true,
    filter: p => !/\.(?:map|mts)$/.test(p) && !['node.mjs', 'cli.mjs'].includes(basename(p)),
  }),
  ...['LICENSE', 'LICENSE-MIT', 'THIRD-PARTY.md'].map(name => copyFile(join(root, name), join(out, name))),
])
await writeFile(join(out, 'SOURCE.txt'), [
  `unkernel ${version}, packaged by pithings`,
  `https://github.com/pithings/unkernel/tree/v${version}`,
  `https://github.com/pithings/unkernel/releases/tag/v${version}`,
  'The SDK is MIT licensed. The guest includes Linux and BusyBox under GPL-2.0.',
  'See LICENSE, LICENSE-MIT and THIRD-PARTY.md alongside this file.',
  '',
].join('\n'))

await state(true, version)
