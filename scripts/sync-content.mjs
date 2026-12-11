import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { pdfModel, renderMarkdown, renderText } from "./render-cv.mjs";

const root = new URL("../", import.meta.url);
function publish(name, text) {
  const file = new URL(name, root);
  try {
    if (readFileSync(file, "utf8") === text) return;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const temporary = new URL(file.href + "." + process.pid + ".tmp");
  writeFileSync(temporary, text);
  renameSync(temporary, file);
}

// The guest build validates the byte capacity of every field before publication.
execFileSync("python3", ["experiments/home-gdb-target/build.py", "--if-needed"], {
  cwd: root, stdio: "inherit", env: { ...process.env, NODE: process.execPath },
});
execFileSync("python3", ["scripts/gen_cv_pdf.py", "--model-stdin"], {
  cwd: fileURLToPath(root), input: JSON.stringify(pdfModel()), stdio: ["pipe", "inherit", "inherit"],
});
publish("public/cv.txt", renderText());
publish("public/cv.md", renderMarkdown());
