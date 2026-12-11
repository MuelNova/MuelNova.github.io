// Node only. The chart is a drawing of the sealed bytes, not a font or a browser asset.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual, parseEnv } from 'node:util'
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib'

const charts = {
  sky: new URL('../src/homeboot/sky.stars', import.meta.url),
  frame: new URL('../experiments/home-gdb-target/frame.stars', import.meta.url),
}
type Chart = keyof typeof charts
const draft = new URL('../.author.local/stars.json', import.meta.url)

function optionalFile(path: string | URL) {
  try { return readFileSync(path, 'utf8') }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }
}

function key(required: boolean) {
  let value = process.env.ZM_STAR_KEY
  if (value === undefined && !process.env.CI) {
    value = parseEnv(optionalFile(new URL('../.env.local', import.meta.url)) ?? '').ZM_STAR_KEY
      ?? optionalFile(join(homedir(), '.config/zm.md/star.key'))?.trim()
  }
  if (!required && value === undefined) return
  if (!value || !/^[\da-f]{64}$/i.test(value)) throw Error('ZM_STAR_KEY must contain 64 hex digits')
  return Buffer.from(value, 'hex')
}

// One Braille cell holds eight stars. Fill the crescent and its two companions
// from their centres out, then write the bytes in reading order.
function moonlight(bytes: Buffer) {
  const r = Math.ceil(Math.sqrt(bytes.length / 3))
  const cells = []
  for (let row = 0; row <= 2*r; row++) {
    for (let col = 0; col <= 5*r; col++) {
      const x = col/(2*r) - 1.12, y = row/r - 1
      const moon = Math.min(1 - Math.hypot(x,y), Math.hypot(x-.38,y+.25) - .92)
      const ray = (cx: number, cy: number, radius: number) =>
        radius - (Math.sqrt(Math.abs(x-cx)) + Math.sqrt(Math.abs(y-cy))) ** 2
      cells.push({row, col, score: Math.max(moon, ray(.48,-.18,.53), ray(1.04,-.65,.19))})
    }
  }
  const ink = cells.sort((a,b) => b.score-a.score).slice(0,bytes.length)
  const lines = Array.from({length:2*r+1}, () => Array<string>(5*r+1).fill(' '))
  ink.sort((a,b) => a.row-b.row || a.col-b.col).forEach(({row,col},i) => {
    lines[row][col] = String.fromCharCode(0x2800 + bytes[i])
  })
  for (const [x,y,glyph] of [[.1,.12,'✧'],[.24,.05,'˚'],[.54,.22,'⋆'],[.87,.51,'✦'],
    [.92,.71,'·'],[.45,.55,'⊹'],[.08,.85,'⋆'],[.73,.92,'✧']] as const) {
    const row = lines[Math.round(y*2*r)], col = Math.round(x*5*r)
    if (row[col] === ' ') row[col] = glyph
  }
  return lines.map(row => row.join('').trimEnd()).join('\n') + '\n'
}

const context = (name: Chart) => Buffer.from(`zm.md/starlight/v1/${name}`)

function open(name: Chart, secret: Buffer) {
  const text = readFileSync(charts[name], 'utf8')
  const data = Buffer.from(Array.from(text.replace(/[\s✧˚⋆✦·⊹]/gu,''), c => {
    const n = c.charCodeAt(0) - 0x2800
    if (n < 0 || n > 255) throw Error(`Invalid ${name} chart`)
    return n
  }))
  const aes = createDecipheriv('aes-256-gcm', secret, data.subarray(0,12), {authTagLength:16})
  aes.setAAD(context(name))
  aes.setAuthTag(data.subarray(-16))
  const compressed = Buffer.concat([aes.update(data.subarray(12,-16)), aes.final()])
  return JSON.parse(brotliDecompressSync(compressed).toString('utf8'))
}

function seal(name: Chart, content: unknown, secret: Buffer) {
  const iv = randomBytes(12)
  const aes = createCipheriv('aes-256-gcm', secret, iv)
  aes.setAAD(context(name))
  const compressed = brotliCompressSync(Buffer.from(JSON.stringify(content)))
  const data = Buffer.concat([iv, aes.update(compressed), aes.final(), aes.getAuthTag()])
  const file = charts[name], temp = new URL(file.href + '.' + process.pid + '.tmp')
  try {
    writeFileSync(temp, moonlight(data), {flag:'wx'})
    renameSync(temp, file)
  } finally { rmSync(temp, {force:true}) }
}

// Only public display data goes into the bundle. This alphabet keeps text out
// of casual searches; it provides no confidentiality once the site is served.
function displayData(secret: Buffer) {
  const {words, table} = open('sky', secret)
  const bytes = Buffer.from(JSON.stringify({words, table}))
  return Array.from(bytes, (n,i) => String.fromCharCode(0x2800 + (n ^ (i % 8) * 31))).join('')
}

export function skyDefine() {
  const secret = key(false)
  if (!secret) console.warn('ZM_STAR_KEY not set: preview excludes encrypted resources.')
  return {__ZM_STARDUST__: JSON.stringify(secret ? displayData(secret) : '')}
}

function verifyBundle(secret: Buffer) {
  const assets = new URL('../dist/assets/', import.meta.url)
  const expected = displayData(secret)
  let present = false
  for (const file of readdirSync(assets)) {
    if (!file.endsWith('.js')) continue
    const js = readFileSync(new URL(file, assets), 'utf8')
    if (js.includes(secret.toString('hex')) || js.includes(secret.toString('hex').toUpperCase()))
      throw Error('Build key present in a browser asset; do not deploy')
    if (js.includes(expected)) present = true
  }
  if (!present) throw Error('Release is missing data from encrypted resources')
}

function readCharts(secret: Buffer) {
  return {sky:open('sky',secret), frame:open('frame',secret)}
}

if (import.meta.main) {
  const action = process.argv[2], secret = key(true)!
  if (action === 'decrypt') {
    const content = readCharts(secret)
    mkdirSync(new URL('.', draft), {recursive:true, mode:0o700})
    writeFileSync(draft, JSON.stringify(content, null, 2) + '\n', {flag:'wx', mode:0o600})
    console.log('Edit .author.local/stars.json, then run npm run stars:encrypt')
  } else if (action === 'encrypt') {
    const original = readCharts(secret)
    const next = JSON.parse(readFileSync(draft, 'utf8'))
    if (!next.sky?.words || !next.sky.table?.scenes?.length || !next.frame?.names ||
        !next.frame.filename || !Array.isArray(next.frame.lines)) throw Error('Incomplete stars.json')
    for (const name of ['sky','frame'] as const) {
      if (!isDeepStrictEqual(original[name], next[name])) seal(name, next[name], secret)
    }
    if (!isDeepStrictEqual(readCharts(secret), next)) throw Error('Verification failed; keeping stars.json')
    rmSync(draft)
    console.log('Charts verified; local plaintext removed.')
  } else if (action === 'check') {
    readCharts(secret)
    if (process.argv.includes('--dist')) verifyBundle(secret)
  } else if (action === 'frame') {
    // Private pipe to the native builder, never the browser bundle.
    if (process.stdout.isTTY) throw Error('Expected the native build pipe')
    process.stdout.write(JSON.stringify(open('frame', secret)))
  } else throw Error('Usage: npm run stars:decrypt | npm run stars:encrypt')
}
