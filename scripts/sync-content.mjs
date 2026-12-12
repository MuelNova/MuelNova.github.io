import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { pdfModel, renderMarkdown, renderText } from "./render-cv.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const hash = data => createHash("sha256").update(data).digest("hex");

function read(file) {
  try {
    return readFileSync(file);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

function publish(file, data) {
  if (read(file)?.equals(data)) return;
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, data);
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

// Recognize the original stock PDF and checksummed outputs of both renderers.
// A replacement (even an edited file that kept the stamp) belongs to the user.
function generatedInput(data) {
  if (!data) return "missing";
  const stamp = /% zm.md\/cv-v1 ([a-f0-9]{64}) ([a-f0-9]{64})\n%%EOF\s*$/.exec(data.subarray(-256).toString("latin1"));
  if (stamp && hash(data.subarray(0, -stamp[0].length)) === stamp[2]) return stamp[1];
  if (hash(data) === "e907f3da89b047785cc4806e8a15680ef27bbaf02d03f18bfd80ec32a163c398") return "stock";
}

async function updatePdf(file, model) {
  const previous = generatedInput(read(file));
  const template = hash(readFileSync(new URL("./render-cv-pdf.mjs", import.meta.url)));
  const input = hash(JSON.stringify([template, model]));
  if (!previous || previous === input) return;
  const { renderPdf } = await import("./render-cv-pdf.mjs");
  const pdf = await renderPdf(model);
  if (pdf.subarray(-6).toString() !== "%%EOF\n") throw Error("Incomplete CV PDF");
  const body = pdf.subarray(0, -6);
  const stamp = Buffer.from(`% zm.md/cv-v1 ${input} ${hash(body)}\n%%EOF\n`);
  if (generatedInput(read(file)) === previous) publish(file, Buffer.concat([body, stamp]));
}

export async function syncCv(directory = join(root, "public")) {
  await updatePdf(join(directory, "cv.pdf"), pdfModel());
  publish(join(directory, "cv.txt"), Buffer.from(renderText()));
  publish(join(directory, "cv.md"), Buffer.from(renderMarkdown()));
}

if (import.meta.main) {
  if (!process.argv.includes("--cv-only")) {
    // The guest build validates the byte capacity of every field before publication.
    execFileSync("python3", ["experiments/home-gdb-target/build.py", "--if-needed"], {
      cwd: root, stdio: "inherit", env: { ...process.env, NODE: process.execPath },
    });
  }
  await syncCv();
}
