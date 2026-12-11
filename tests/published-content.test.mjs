import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { renderMarkdown, renderText } from "../scripts/render-cv.mjs";

const root = new URL("../", import.meta.url);

test("published curl and Markdown assets match the shared profile", async () => {
  const [txt, md] = await Promise.all(["cv.txt", "cv.md"].map(name => readFile(new URL("public/" + name, root), "utf8")));
  assert.equal(renderText(), txt);
  assert.equal(renderMarkdown(), md);
  const { defaults } = JSON.parse(execFileSync(process.execPath,
    ["experiments/home-gdb-target/site-defaults.mjs"], { cwd: root, encoding: "utf8" }));
  assert.equal(defaults.cv_text, txt);
  assert.equal(defaults.cv_markdown, md);
});

test("editing a company in one place reaches the homepage, star and three CV formats", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "zm-content-edit-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await Promise.all(["src/data", "scripts"].map(name => mkdir(path.join(dir, name), { recursive: true })));
  const files = ["src/data/content.ts", "src/data/stars.ts", "scripts/render-cv.mjs"];
  await Promise.all(files.map(name => copyFile(new URL(name, root), path.join(dir, name))));
  const entry = path.join(dir, files[0]);
  const original = await readFile(entry, "utf8");
  const edited = original.replace(/(export const work = \{\s*company: )"[^"]+"/, '$1"Test Observatory"');
  assert.notEqual(edited, original);
  await writeFile(entry, edited);

  const [content, sky, cv] = await Promise.all(files.map(name => import(pathToFileURL(path.join(dir, name)).href)));
  assert.match(content.about.facts.find(f => f.k === "work").v, /Test Observatory/);
  assert.equal(content.milestones[0].desc, "Test Observatory");
  assert.match(sky.stars.find(s => s.id === "identity").content.body, /Test Observatory/);
  for (const value of [cv.renderText(), cv.renderMarkdown(), JSON.stringify(cv.pdfModel())]) {
    assert.match(value, /Test Observatory/);
  }
});
