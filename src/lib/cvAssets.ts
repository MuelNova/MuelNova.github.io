import { profile } from "@/data/content";
import type { SiteFrame } from "@/homeboot/siteFrame";
import cvTxtRaw from "../../public/cv.txt?raw";
import cvMdRaw from "../../public/cv.md?raw";

export { cvTxtRaw, cvMdRaw };

// Single-file previews embed all three formats. The live guest can override
// the text and Markdown independently, without changing the static PDF.
declare const __ZM_PREVIEW_CV_PDF__: { href: string; bytes: number };
const embedded = typeof __ZM_PREVIEW_CV_PDF__ === "undefined" ? undefined : __ZM_PREVIEW_CV_PDF__;
export const pdfHref = embedded?.href ?? "/cv.pdf";
export const embeddedPdfBytes = embedded?.bytes;

export function cvHref(format: "txt" | "md", site?: SiteFrame | null) {
  const plain = format === "txt";
  const raw = (plain ? site?.cvText : site?.cvMarkdown) ?? (embedded && (plain ? cvTxtRaw : cvMdRaw));
  if (raw === undefined) return plain ? profile.cvTxt : "/cv.md";
  return `data:text/${plain ? "plain" : "markdown"};charset=utf-8,${encodeURIComponent(raw)}`;
}
