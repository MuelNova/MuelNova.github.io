// Run experiments/preview/remix.mjs first. ZM_TEST_MODULES can point at a local jsdom installation.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(path.resolve(process.env.ZM_TEST_MODULES || path.join(root, 'node_modules'), '../package.json'))
const { JSDOM, VirtualConsole } = require('jsdom')
const [html, elf] = await Promise.all([
  readFile(path.resolve(process.argv[2] || path.join(root, 'dist/remix-preview.html')), 'utf8'),
  readFile(path.join(root, 'public/lab/nova')),
])
const code = html.match(/<script>([\s\S]*)<\/script>/)[1]
assert.ok(html.includes('sha256-' + createHash('sha256').update(code).digest('base64')))
assert.ok(!/<(?:script|link)\b[^>]+(?:src|href)="https?:/i.test(html.split('<script>')[0]))
assert.ok(html.includes("connect-src 'none'"))

const wait = ms => new Promise(r => setTimeout(r, ms))
const signature = '夜空编辑测试'
const byPanel = 'aside[aria-label="页面编辑器"]'
function createPage({ mobile = false, hash = '', portable = true, onFetch } = {}) {
  const console = new VirtualConsole(), errors = [], requests = [], downloads = []
  console.on('jsdomError', e => { if (!/parse CSS stylesheet/i.test(e.message)) errors.push(e.message) })
  const dom = new JSDOM(html, {
    url: (portable ? 'file:///preview/remix-preview.html' : 'https://zm.example/') + hash,
    runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: console,
  })
  const w = dom.window, d = w.document
  // The compiled editor is shared. Exercise its hosted branch without ever connecting to a server.
  if (!portable) d.documentElement.removeAttribute('data-offline-remix')
  Object.assign(w, {
    innerWidth: mobile ? 375 : 1280, innerHeight: mobile ? 800 : 900, scrollTo() {},
    async fetch(url, init) {
      requests.push(String(url))
      if (onFetch) return onFetch(String(url), init)
      throw Error('Unexpected network request: ' + url)
    },
    TextEncoder, TextDecoder, Headers, Response, structuredClone, AbortSignal, AbortController,
    matchMedia: q => ({
      media: q, matches: /prefers-reduced-motion/.test(q) || mobile && /max-width: ?(640|768|700)/.test(q),
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    }),
    IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
  })
  w.HTMLElement.prototype.scrollIntoView = () => {}
  w.HTMLElement.prototype.animate = () => ({ finished: Promise.resolve(), cancel() {} })
  w.URL.createObjectURL = blob => { downloads.push(blob); return 'blob:https://zm.example/' + downloads.length }
  w.URL.revokeObjectURL = () => {}
  d.addEventListener('click', e => { if (e.target.closest?.('a[download]')) e.preventDefault() }, true)
  const get = s => d.querySelector(s)
  const until = async (cb) => {
    for (let n = 0; n < 120; n++) { if (cb()) return; await wait(25) }
    throw Error('Timed out: ' + cb + '\n' + (get(byPanel)?.textContent ?? '').slice(0,1800) + '\n' + errors)
  }
  const button = (name, scope = 'body') => [...(get(scope)?.querySelectorAll('button') ?? [])]
    .filter(el => !el.closest('[hidden]'))
    .find(el => el.getAttribute('aria-label') === name || el.textContent.replace(/[↵↗→↓]/gu, '').trim() === name)
  const click = async (name, scope) => {
    await until(() => button(name, scope) && !button(name, scope).disabled)
      .catch(e => { throw Error('Button ' + name + ': ' + e.message) })
    button(name, scope).click()
    await wait(15)
  }
  const input = (el, value) => {
    const proto = el.tagName === 'TEXTAREA' ? w.HTMLTextAreaElement.prototype : w.HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
    el.dispatchEvent(new w.Event('input', { bubbles: true }))
    el.dispatchEvent(new w.Event('change', { bubbles: true }))
  }
  w.eval(code)
  return { w, d, get, click, until, button, input, downloads, requests, close() { dom.window.close(); assert.deepEqual(errors, []) } }
}

async function openEditor(page) {
  assert.equal(page.get('.remix-launch-dock, .remix-cli-launcher'), null)
  await page.click('Edit this page', '#cv')
  await page.until(() => page.get(byPanel + ':not([hidden])'))
  assert.doesNotMatch(page.get(byPanel).textContent, /拔掉本站电源|恢复本站供电|站内 CLI/)
}
function noPrompt(page) {
  const pane = page.get('[data-rx-terminal]')
  assert.ok(pane && !pane.hidden)
  assert.equal(pane.querySelector('input, form, textarea, [contenteditable=true], [role=textbox]'), null)
  assert.doesNotMatch(pane.textContent, /站内 CLI|输入 help|ls \/nova\/projects \| grep Docker/)
  assert.equal(page.get('.remix-outage, .rx-outage'), null)
}

async function checkOfflineCv(page) {
  async function checkDownload(name, type) {
    const link = page.get(`#cv a[download="${name}"]`)
    assert.ok(link, `Missing ${name} download`)
    assert.equal(new URL(link.href).protocol, 'data:', `${name} must be embedded`)
    const [response, expected] = await Promise.all([fetch(link.href), readFile(path.join(root, 'public', name))])
    assert.equal(response.headers.get('content-type').split(';')[0], type)
    assert.ok(Buffer.from(await response.arrayBuffer()).equals(expected), `Stale ${name} download`)
    return expected.length
  }

  await page.until(() => page.get('#cv-tab-pdf'))
  assert.ok(page.get('[data-site-source="static"] #cv'), 'CV downloads must work before the guest starts')
  await checkDownload('cv.txt', 'text/plain')
  page.get('#cv-tab-pdf').click()
  await page.until(() => page.get('#cv a[download="cv.pdf"]'))
  const bytes = await checkDownload('cv.pdf', 'application/pdf')
  const headers = page.get('#cv-panel pre').textContent
  assert.equal(headers.match(/content-length:\s*(\d+)/i)?.[1], String(bytes))
  assert.deepEqual(page.requests, [], 'Offline CV downloads must not contact the network')
}

async function editorFlow() {
  const page = createPage()
  const { w, get, click, until, input, requests, downloads } = page
  try {
    await checkOfflineCv(page)
    await openEditor(page)
    await click('Linux', byPanel)
    await until(() => get('[data-rx-terminal]').textContent.includes('离线'))
    noPrompt(page)
    assert.equal(page.button('启动 Linux', '[data-rx-terminal]'), undefined)
    await click('预设', byPanel)
    await click('编辑首页副标题', '#sky')
    const field = get('input[aria-label="首页副标题"]')
    input(field, 'Inline edit')
    field.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await until(() => get('[data-remix-subtitle]')?.textContent.includes('Inline edit'))
    await click('撤销')
    await until(() => !get('#sky').textContent.includes('Inline edit'))

    const originalProject = get('#projects li a').getAttribute('href')
    await click('黎明'); await until(() => get('[data-sky-phase="dawn"]'))
    await click('添加星座'); await until(() => get('#sky [aria-label="Visitor constellation"]')?.textContent.includes('Vega'))
    await click('对调项目顺序'); await until(() => get('#projects li a').getAttribute('href') !== originalProject)
    await click('编辑签名文件', byPanel)
    input(get('#rx-editor'), signature)
    await click('应用到当前页'); await until(() => get('#sky').textContent.includes(signature))
    await click('预设', byPanel)
    await click('编辑项目卡', byPanel)
    input(get('#rx-editor'), '<h2>QA Card</h2>')
    await click('应用到当前页')
    await until(() => get('#remix-card iframe')?.getAttribute('srcdoc')?.includes('QA Card'))
    assert.equal(get('#remix-card iframe').getAttribute('sandbox'), '')

    await click('预设', byPanel)
    await click('下载星图 SVG')
    await until(() => downloads.length === 1)
    assert.match(downloads[0].type, /svg\+xml/)
    const svg = await new Promise((res, rej) => {
      const reader = new w.FileReader()
      reader.onload = () => res(reader.result); reader.onerror = rej
      reader.readAsText(downloads[0])
    })
    assert.ok(svg.includes(signature) && svg.includes('Vega'))

    await click('分享这一版')
    await until(() => get('.rx-popup input[readonly]')?.value.startsWith('#remix='))
    const fragment = get('.rx-popup input[readonly]').value
    await click('回放')
    await until(() => page.button('停止回放', byPanel) && !get('#sky').textContent.includes(signature))
    await until(() => get('[data-sky-phase="dawn"]'))
    await click('停止回放', byPanel)
    await until(() => get('#sky').textContent.includes(signature))
    await click('恢复原版'); await click('确认恢复')
    await until(() => !get('#sky').textContent.includes(signature))
    await click('导入分享'); input(get('#rx-import'), fragment)
    get('#rx-import').closest('form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }))
    await until(() => get('#sky').textContent.includes(signature))
    await click('收起页面编辑器')
    await until(() => !get(byPanel + ':not([hidden])'))
    await click('Edit my card', '#remix-card')
    await until(() => get('#rx-path')?.value === '/site/card/index.html')
    await click('收起页面编辑器')

    return fragment
  } finally { page.close(); assert.deepEqual(requests, []) }
}

async function elfDeepLink() {
  const page = createPage({ hash: '#elf' })
  try {
    await page.until(() => page.get('article:not([hidden])')?.textContent.includes('.sidequests'))
    assert.deepEqual(Buffer.from(page.get('a[download=nova]').href.split(',')[1], 'base64'), elf)
    assert.ok(page.get('.kl-boot').disabled)
  } finally { page.close(); assert.deepEqual(page.requests, []) }
}

async function importOnMobile(fragment) {
  const page = createPage({ mobile: true, hash: fragment })
  try {
    await page.until(() => page.get('#sky')?.textContent.includes(signature))
    assert.ok(page.get('[data-sky-phase="dawn"]'))
    await page.until(() => page.get('#remix-card iframe')?.getAttribute('srcdoc')?.includes('QA Card'))
    await openEditor(page)
    await page.click('Linux', byPanel)
    await page.until(() => page.get('[data-rx-terminal]').textContent.includes('离线'))
    noPrompt(page)
  } finally { page.close(); assert.deepEqual(page.requests, []) }
}

async function hostedBootFailure() {
  const pending = []
  const manifest = '/lab/runtime/state.json'
  const page = createPage({ portable: false, onFetch: (url) => {
    assert.equal(url, manifest)
    return new Promise(res => { pending.push(() => res(Response.json({ available: false }))) })
  } })
  try {
    // Exercise the packaging check even on test runners that lack JSPI.
    page.w.WebAssembly = Object.assign(Object.create(page.w.WebAssembly), { Suspending: function () {} })
    // The hosted homepage checks its own runtime after its first paint.
    await page.until(() => pending.length === 1)
    pending.shift()()
    await openEditor(page)
    await page.click('Linux', byPanel)
    await page.until(() => page.button('启动 Linux', '[data-rx-terminal]'))
    noPrompt(page)
    assert.deepEqual(page.requests, [manifest], 'Opening the editor must not start a second Linux runtime')
    await page.click('启动 Linux', '[data-rx-terminal]')
    await page.until(() => pending.length === 1)
    noPrompt(page)
    await page.click('取消启动', '[data-rx-terminal]')
    await page.until(() => page.button('启动 Linux', '[data-rx-terminal]'))
    noPrompt(page)
    await page.click('启动 Linux', '[data-rx-terminal]')
    await page.until(() => pending.length === 2)
    pending[0]() // Late result from the cancelled boot must not close a new attempt.
    await wait(30)
    assert.ok(page.button('取消启动', '[data-rx-terminal]'))
    noPrompt(page)
    pending[1]()
    await page.until(() => /未包含 Linux 运行时/.test(page.get('[data-rx-terminal]').textContent))
    noPrompt(page)
    assert.deepEqual(page.requests, [manifest, manifest, manifest], 'Unavailable runtime must not fetch any guest assets')
    await page.click('预设', byPanel)
    await page.click('黎明'); await page.until(() => page.get('[data-sky-phase="dawn"]'))
  } finally { page.close() }
}
async function unsupportedBrowser() {
  const page = createPage({ portable: false })
  try {
    page.w.WebAssembly = {}
    await openEditor(page)
    await page.click('Linux', byPanel)
    await page.click('启动 Linux', '[data-rx-terminal]')
    await page.until(() => page.get('[data-rx-terminal]').textContent.includes('JSPI'))
    noPrompt(page)
  } finally { page.close(); assert.deepEqual(page.requests, []) }
}

const fragment = await editorFlow()
await Promise.all([importOnMobile(fragment), hostedBootFailure(), unsupportedBrowser(), elfDeepLink()])
console.log('Page edits, SVG and ELF downloads, portable sharing, and Linux idle/boot failure checks passed.')
