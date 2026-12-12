import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";
import { chrome } from "../src/data/content.ts";
import { skyDefine } from "./starlight.ts";

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

export function contentAssets(): Plugin {
  let root: string;
  const sync = () => execFileSync(process.execPath, ["scripts/sync-content.mjs"], { cwd: root, stdio: "inherit" });
  const inputs = new Set([
    "src/data/content.ts", "src/data/stars.ts", "src/index.css",
    "src/homeboot/siteLayout.ts", "src/homeboot/paintProtocol.ts",
    "experiments/home-gdb-target/site-defaults.mjs", "experiments/home-gdb-target/frame.c",
    "experiments/home-gdb-target/frame-state.h", "experiments/home-gdb-target/frame.stars",
    "experiments/home-gdb-target/build.py",
    "scripts/render-cv.mjs", "scripts/render-cv-pdf.mjs", "scripts/sync-content.mjs", "public/lab/zm.c",
  ]);

  return {
    name: "homepage-content",
    config(_, { isPreview }) {
      if (!isPreview) return { define: skyDefine() };
    },
    configResolved(config) { root = config.root; },
    buildStart() { sync(); },
    writeBundle({ dir }) {
      if (!dir) return;
      for (const name of ["cv.txt", "cv.md", "cv.pdf"]) {
        const published = readFileSync(path.resolve(dir, name));
        if (!published.length || !published.equals(readFileSync(path.join(root, "public", name)))) {
          throw Error(`Missing or outdated CV in build output: ${name}`);
        }
      }
    },
    configureServer(server) {
      server.watcher.add([...inputs, "src/homeboot/sky.stars"].map(file => path.join(root, file)));
    },
    async handleHotUpdate(context) {
      if (context.file === path.join(root, "src/homeboot/sky.stars")) {
        await context.server.restart();
        return [];
      }
      if (inputs.has(path.relative(root, context.file).split(path.sep).join("/"))) {
        sync();
        context.server.ws.send({type: "full-reload"});
      }
    },
    transformIndexHtml(html) {
      return html.replace("{{profile.title}}", () => escapeHtml(chrome.title))
        .replace("{{profile.description}}", () => escapeHtml(chrome.description));
    },
  };
}
