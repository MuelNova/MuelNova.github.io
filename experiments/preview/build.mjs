// Build one self-contained HTML file. Never empty the output directory.
// Usage: node experiments/preview/build.mjs [output.html]
// For an isolated dependency install, set ZM_NODE_MODULES to its node_modules.
import { createHash } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const modules = path.resolve(process.env.ZM_NODE_MODULES || path.join(root, "node_modules"));
const require = createRequire(path.join(modules, "..", "package.json"));
const esbuild = require("esbuild");
const output = path.resolve(process.argv[2] || path.join(root, "dist", "lab-preview.html"));
const elf = (await readFile(path.join(root, "public", "lab", "nova"))).toString("base64");
const result = await esbuild.build({
  stdin: {
    sourcefile: "offline.tsx", resolveDir: root, loader: "tsx",
    contents: `
      import {createRoot} from 'react-dom/client';
      import KernelLab from '@/pages/KernelLab';
      import {MotionCtx} from '@/hooks/useMotion';
      const raw = ${JSON.stringify(elf)};
      const embedded = {url: 'data:application/octet-stream;base64,'+raw,
        bytes: Uint8Array.from(atob(raw), c=>c.charCodeAt(0))};
      const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
      const root = createRoot(document.getElementById('root'));
      function render() {
        const motionOn = !motion?.matches;
        document.documentElement.dataset.motion = motionOn ? 'on' : 'off';
        root.render(<MotionCtx.Provider value={{motionOn,toggle:()=>{}}}><KernelLab embedded={embedded}/></MotionCtx.Provider>);
      }
      motion?.addEventListener?.('change',render); render();
    `,
  },
  bundle: true, write: false, outdir: "bundle", minify: true, jsx: "automatic",
  platform: "browser", format: "iife", target: ["es2022"], legalComments: "eof",
  alias: { "@": path.join(root, "src") }, nodePaths: [modules],
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [{
    name: "exclude-offline-kernel",
    setup(build) {
      build.onResolve({ filter: /^\.\/linuxLab$/ }, args => args.importer.endsWith("showcaseLab.ts") ? { path: "kernel", namespace: "offline" } : undefined);
      build.onLoad({ filter: /.*/, namespace: "offline" }, () => ({
        contents: 'export function openLinux(){ throw new Error("离线文件不含 Linux 运行时。"); }',
      }));
    },
  }],
});
const js = result.outputFiles.find(f => f.path.endsWith(".js")).text.replace(/<\/script/gi, "<\\/script");
const css = result.outputFiles.find(f => f.path.endsWith(".css")).text;
const digest = createHash("sha256").update(js).digest("base64");
const base = `
:root{--font-body:system-ui,"PingFang SC","Microsoft YaHei",sans-serif;--font-mono:ui-monospace,"SFMono-Regular",Consolas,monospace;color-scheme:dark}
*,*::before,*::after{box-sizing:border-box}html,body,h1,h2,p,pre{margin:0}body{margin:0;background:#101019}a{color:inherit;text-decoration:none}button,input{font:inherit;color:inherit}button{background:transparent;border:0}svg{vertical-align:middle}button,a{-webkit-tap-highlight-color:transparent}.sr-only{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}
`;
const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${digest}'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'"><title>Linux 实验室 · Muel Nova</title><style>${base}${css}</style></head><body><div id="root"></div><noscript>打开 JavaScript 即可在本机玩流星实验和检查 ELF 文件。</noscript><script>${js}</script></body></html>\n`;
await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, html);
console.log(output, '(' + Buffer.byteLength(html) + ' bytes)');
