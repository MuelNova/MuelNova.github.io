// Build the debugger alone. Open the resulting HTML directly to replay the captured session.
// Usage: node experiments/preview/debug.mjs [output.html]
import { createHash } from 'node:crypto'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { embeddedDebugData } from './debug-assets.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const modules = path.resolve(process.env.ZM_NODE_MODULES || path.join(root, 'node_modules'))
const require = createRequire(path.join(modules, '..', 'package.json'))
const output = path.resolve(process.argv[2] || path.join(root, 'dist', 'debug-preview.html'))
const [elf, trace] = await Promise.all([
  readFile(path.join(root, 'public/lab/nova')),
  readFile(path.join(root, 'public/lab/nova-trace.json'), 'utf8'),
])

const { outputFiles } = await require('esbuild').build({
  stdin: {
    sourcefile: 'offline-debug.tsx', resolveDir: root, loader: 'tsx',
    contents: `
      import {createRoot} from 'react-dom/client';
      import {MemoryRouter} from 'react-router';
      import NovaDebugger from '@/pages/NovaDebugger';
      ${embeddedDebugData(elf, trace)}
      createRoot(document.getElementById('root')).render(
        <MemoryRouter initialEntries={['/debug']}><NovaDebugger embedded={embedded}/></MemoryRouter>
      );
    `,
  },
  bundle: true, write: false, outdir: 'bundle', minify: true, jsx: 'automatic',
  platform: 'browser', format: 'iife', target: 'es2022', legalComments: 'eof',
  alias: { '@': path.join(root, 'src') }, nodePaths: [modules],
  define: { 'process.env.NODE_ENV': '"production"' },
})
const js = outputFiles.find(f => f.path.endsWith('.js')).text.replace(/<\/script/gi, '<\\/script')
const css = outputFiles.find(f => f.path.endsWith('.css')).text.replace(/<\/style/gi, '<\\/style')
const digest = createHash('sha256').update(js).digest('base64')
const reset = `
:root{color-scheme:dark;background:#0d1013;scrollbar-color:#535d66 #111418;font-family:system-ui,-apple-system,"Segoe UI",Arial,sans-serif}
*,*::before,*::after{box-sizing:border-box}html,body,h1,h2,h3,p,pre,figure{margin:0}
body{background:#0d1013;color:#e6ecf0}button,input,select{font:inherit;color:inherit}
button{border:0;background:none}a{color:inherit}a,button{-webkit-tap-highlight-color:transparent}
`
const html = `<!doctype html><html lang="en" data-debug-export><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${digest}'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'"><title>./nova · zm.md</title><style>${reset}${css}</style></head><body><div id="root"></div><noscript>Enable JavaScript.</noscript><script>${js}</script></body></html>\n`
await mkdir(path.dirname(output), { recursive: true })
await writeFile(output, html)
console.log(output + ' (' + Buffer.byteLength(html) + ' bytes)')
