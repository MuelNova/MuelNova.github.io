import { buffer } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import ranges from "@fontsource-variable/noto-sans-sc/unicode.json" with { type: "json" };
import { openSync } from "fontkit";
import PDFDocument from "pdfkit";

// Fontsource ships Unicode ranges as separate files. Load only the ranges
// needed for this CV; PDFKit embeds just the glyphs we use.
function notoFonts() {
  const files = new Map();
  const subsets = Object.entries(ranges).flatMap(([key, value]) =>
    value.split(",").map(range => {
      const [start, end = start] = range.slice(2).split("-").map(n => parseInt(n, 16));
      return { start, end, id: key.replaceAll("[", "").replaceAll("]", "") };
    }));
  return char => {
    const code = char.codePointAt(0);
    const subset = subsets.find(s => s.start <= code && code <= s.end);
    if (!subset) throw Error(`No CV font for ${char}`);
    const { id } = subset;
    if (!files.has(id)) {
      const url = import.meta.resolve(`@fontsource-variable/noto-sans-sc/files/noto-sans-sc-${id}-wght-normal.woff2`);
      files.set(id, openSync(fileURLToPath(url)).getVariation({ wght: 400 }));
    }
    return files.get(id);
  };
}

export async function renderPdf({ command, author, year, sections }) {
  const doc = new PDFDocument({
    size: "A4", margin: 0,
    info: { Title: `${author} (CV)`, Author: author, CreationDate: new Date(`${year}-01-01T00:00:00Z`) },
  });
  const noto = notoFonts();
  const { width, height } = doc.page;
  const margin = 54, indent = 22, lineHeight = 14.4, size = 9.5;
  const right = width - margin;
  const textOptions = { lineBreak: false, baseline: "alphabetic" };

  function runningTitle(left, center, y) {
    doc.font("Courier", 8);
    doc.text(left, margin, y, textOptions);
    doc.text(center, (width - doc.widthOfString(center)) / 2, y, textOptions);
    doc.text(command, right - doc.widthOfString(command), y, textOptions);
  }

  // Share a baseline across Courier and the CJK runs (including ★).
  function line(text, x, y, bold = false) {
    const latin = bold ? "Courier-Bold" : "Courier";
    const start = x;
    for (const word of text.match(/\S+ */gu) ?? []) {
      const parts = word.match(/[\u0020-\u007e·]+|./gu).map(part => {
        const font = /^[\u0020-\u007e·]/u.test(part) ? latin : noto(part);
        return { part, font, width: doc.font(font, size).widthOfString(part) };
      });
      const width = parts.reduce((n, part) => n + part.width, 0);
      if (start + width > right) throw Error(`CV word too wide for print: ${word}`);
      if (x + width > right) {
        x = start;
        y += lineHeight;
      }
      for (const run of parts) {
        doc.font(run.font, size).text(run.part, x, y, textOptions);
        x += run.width;
      }
    }
    return y;
  }

  runningTitle(command, "User Commands", 35);
  let y = 60;
  for (const section of sections) {
    y += 10;
    line(section.title, margin, y, true);
    y += lineHeight + 2;
    const body = margin + indent;
    const labels = section.rows.filter(row => row.detail).map(row => doc.font("Courier-Bold", size).widthOfString(row.text));
    const detail = body + Math.max(56, ...labels) + 14;
    for (const row of section.rows) {
      if (row.detail) {
        line(row.text, body, y, true);
        y = line(row.detail, detail, y);
      } else {
        y = line((row.kind === "item" ? "· " : "") + row.text, body, y);
      }
      y += lineHeight;
    }
  }
  if (y > height - 48) throw Error("CV exceeds one A4 page.");
  runningTitle("zm.md(1)", year, height - 32);
  doc.end();
  return buffer(doc);
}
