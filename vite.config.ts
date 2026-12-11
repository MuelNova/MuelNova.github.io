import { contentAssets } from "./scripts/content-plugin"
import path from "path"
import { rm } from "node:fs/promises"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { inspectAttr } from 'kimi-plugin-inspect-react'

// https://vite.dev/config/
export default defineConfig({
  base: '/',
  plugins: [contentAssets(), inspectAttr(), react(), {
    name: "omit-local-pwndbg-archive",
    async writeBundle(options) {
      if (!options.dir) return
      const out = path.resolve(options.dir)
      if (out === path.resolve("public")) throw Error("Build outside the public source directory.")
      // The site fetches only the small verified parts. The complete local tarball
      // is used by the Node integration test and the offline exporter.
      await rm(path.join(out, "lab/gdb-runtime/root.tar.gz"), { force: true })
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
