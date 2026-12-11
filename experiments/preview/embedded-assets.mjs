// Content-addressed blocks are embedded once. Only the index and the blocks it
// actually references belong in an export (the build cache may contain older releases).
import {createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {gunzipSync} from 'node:zlib'
import path from 'node:path'

export const embeddedId = sha => 'runtime-' + sha
function validRef(ref) {
  if (!ref || !/^[0-9a-f]{64}$/.test(ref.sha256) ||
      !Number.isSafeInteger(ref.size) || ref.size < 1 ||
      !Number.isSafeInteger(ref.rawSize) || ref.rawSize < 1) throw Error('Invalid indexed runtime descriptor.')
  return ref
}
export async function collectEmbeddedBlobs(dir, indexed) {
  if (indexed.version !== 1) throw Error('Unsupported indexed runtime format.')
  const index = validRef(indexed.index)
  const filename = sha => path.join(dir, 'indexed', sha + '.gz.bin')
  const bytes = await readFile(filename(index.sha256))
  if (index.size !== bytes.length || createHash('sha256').update(bytes).digest('hex') !== index.sha256)
    throw Error('Indexed Pwndbg manifest does not match its digest.')
  const unpacked = gunzipSync(bytes, {maxOutputLength: Math.min(index.rawSize, 64 * 1024 * 1024)})
  if (unpacked.length !== index.rawSize) throw Error('Indexed Pwndbg manifest size does not match.')
  const manifest = JSON.parse(unpacked)
  if (!Array.isArray(manifest.chunks)) throw Error('Missing indexed Pwndbg chunks.')
  const seen = new Map()
  for (const ref of [index, ...manifest.chunks]) {
    validRef(ref)
    const other = seen.get(ref.sha256)
    if (other && (other.size !== ref.size || other.rawSize !== ref.rawSize)) throw Error('Conflicting indexed runtime descriptors.')
    seen.set(ref.sha256, ref)
  }
  return [...seen.values()].map(ref => ({ref, path:filename(ref.sha256), id:embeddedId(ref.sha256)}))
}

// Preserve base64 alignment across arbitrary input chunk boundaries. The caller
// writes a temp file and renames it only after successful size and hash checks.
export async function* encodeVerifiedTag(id, chunks, {sha256, size}) {
  if (!/^[\w-]+$/.test(id)) throw Error('Invalid embedded asset ID.')
  const digest = createHash('sha256')
  let tail = Buffer.alloc(0), length = 0
  yield '<script type="application/octet-stream" id="' + id + '">'
  for await (const data of chunks) {
    const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data)
    length += chunk.length
    digest.update(chunk)
    const joined = tail.length ? Buffer.concat([tail, chunk]) : chunk
    const end = joined.length - joined.length % 3
    if (end) yield joined.toString('base64', 0, end)
    tail = end < joined.length ? Buffer.from(joined.subarray(end)) : Buffer.alloc(0)
  }
  if (length !== size || digest.digest('hex') !== sha256) throw Error('Stale or truncated Pwndbg asset: ' + id)
  if (tail.length) yield tail.toString('base64')
  yield '</script>'
}
export function encodeEmbeddedFile({id, path:filename, ref}) {
  return encodeVerifiedTag(id, createReadStream(filename, {highWaterMark: 192 * 1024}), ref)
}
