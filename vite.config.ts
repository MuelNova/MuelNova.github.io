import { contentAssets } from "./scripts/content-plugin"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { rm } from "node:fs/promises"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { inspectAttr } from 'kimi-plugin-inspect-react'

const pwndbgPackager = fileURLToPath(new URL("./experiments/gdb-runtime/prepare.py", import.meta.url))
const runtimeSource = fileURLToPath(new URL("./public/lab/gdb-runtime", import.meta.url))

function startupFingerprint(dir: string) {
  const { startup } = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8"))
  return startup ? createHash("sha256").update(JSON.stringify(startup)).digest("hex") : ""
}

// https://vite.dev/config/
export default defineConfig({
  base: '/',
  plugins: [contentAssets(), inspectAttr(), react(), {
    name: "publish-pwndbg-runtime",
    config(_, { command, isPreview }) {
      if (isPreview) return
      if (command === "build") {
        execFileSync("python3", [pwndbgPackager, "--if-needed"], { stdio: "inherit" })
      }
      if (!existsSync(path.join(runtimeSource, "manifest.json"))) return
      let digest: string
      try {
        digest = startupFingerprint(runtimeSource)
      } catch (error) {
        if (command === "build") throw error
        return
      }
      return { define: { __ZM_STARTUP_PACKS_SHA256__: JSON.stringify(digest) } }
    },
    async writeBundle(options) {
      if (!options.dir) return
      const out = path.resolve(options.dir)
      if (out === path.resolve("public")) throw Error("Build outside the public source directory.")
      // The site fetches only the small verified parts. The complete local tarball
      // is used by the Node integration test and the offline exporter.
      const runtime = path.join(out, "lab/gdb-runtime")
      await rm(path.join(runtime, "root.tar.gz"), { force: true })
      execFileSync("python3", [pwndbgPackager, "--check-published", "--output", runtime], { stdio: "inherit" })
    },
  }],
  server: {
    port: 3000,
    // Keep Vite's default deny patterns when adding the local author directory.
    fs: { deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.author.local/**"] },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
