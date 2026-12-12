import { hasPaint, useSitePaint } from "@/homeboot/useSiteContent";
import type { SiteFrame } from "@/homeboot/siteFrame";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useRemix } from "@/remix/useRemix";
import Section from "@/components/Section";
import { cliCmds, sectionTitles } from "@/data/content";
import { parseAnsiLines, type AnsiSeg } from "@/lib/ansi";
import { cvHref, cvTxtRaw, cvMdRaw, embeddedPdfBytes, pdfHref } from "@/lib/cvAssets";
import "./cv.css";

/**
 * $ curl zm.md —— 这个域名同时是一台 CV 服务器。
 * 终端里渲染的是真字节：public/cv.txt 与 cv.md 经 ?raw 原样内联，
 * cv.txt 的 ANSI 色（mandoc 的粗体/粉/青）逐段透传成 CSS 变量色；
 * pdf 标签页是 302 → 200 的 HTTP 实录（content-length 现场 HEAD 取得）。
 */

type CmdId = (typeof cliCmds)[number]["id"];
const formatLabels: Record<CmdId, string> = { txt: "Plain text", md: "Markdown", pdf: "PDF headers" };

const TXT_LINES = parseAnsiLines(cvTxtRaw);
const MD_LINES = cvMdRaw.replace(/\n$/, "").split("\n");

const inkOf = (s: AnsiSeg) =>
  s.ink === "sig" ? "var(--sig)" : s.ink === "accent" ? "var(--accent)" : "var(--t2)";

function AnsiLine({ segs }: { segs: AnsiSeg[] }) {
  if (segs.length === 0) return <>&nbsp;</>;
  return (
    <>
      {segs.map((s, i) => (
        <span
          key={i}
          style={{
            color: inkOf(s),
            fontWeight: s.bold ? 700 : 400,
            textDecoration: s.underline ? "underline" : undefined,
          }}
        >
          {s.text}
        </span>
      ))}
    </>
  );
}

/** 每行错峰淡入的延迟（只在 motion=on 时 CSS 才消费它） */
const delayOf = (i: number) => ({ "--cv-delay": `${Math.min(i, 12) * 22}ms` } as CSSProperties);

/** 含方块/盒线字符的行（ASCII art）走系统等宽：Google Fonts 的 JetBrains Mono
    子集 unicode-range 覆盖了 U+2580–259F 但字形缺，会画成空心 .notdef */
const ART_FONT = '"SF Mono", Menlo, Consolas, "DejaVu Sans Mono", "PingFang SC", monospace';
const hasArt = (segs: AnsiSeg[]) =>
  segs.some(s => /[\u2500-\u259F]/.test(s.text)) && segs.every(s => /^[\s\u2500-\u259F]*$/.test(s.text));

function Transcript({ label, fold, children }: { label: string; fold: number; children: ReactNode[] }) {
  // Leave short live edits intact. The native disclosure keeps the reading
  // position and keyboard focus at the break when more text is revealed.
  const long = children.length > fold + 2;
  return (
    <>
      <pre aria-label={label} className="cv-transcript">{long ? children.slice(0, fold) : children}</pre>
      {long && (
        <details className="cv-more">
          <summary>
            <span className="cv-expand">Show full CV <span aria-hidden="true">↓</span></span>
            <span className="cv-collapse">Collapse CV <span aria-hidden="true">↑</span></span>
          </summary>
          <pre aria-label={`${label}, continued`} className="cv-transcript">{children.slice(fold)}</pre>
        </details>
      )}
    </>
  );
}

export default function CliSection({ site }: { site?: SiteFrame | null }) {
  const headings = site?.sectionTitles ?? sectionTitles;
  const navReady = hasPaint(useSitePaint(), "navigation");
  const txt = site?.cvText, md = site?.cvMarkdown;
  const rawHref = cvHref("txt", site);
  const txtLines = useMemo(() => txt === undefined ? TXT_LINES : parseAnsiLines(txt), [txt]);
  const mdLines = useMemo(() => md === undefined ? MD_LINES : md.replace(/\n$/, "").split("\n"), [md]);
  const { launch, editable } = useRemix();
  const [active, setActive] = useState<CmdId>("txt");
  const [copiedFormat, setCopiedFormat] = useState<CmdId | null>(null);
  const copied = copiedFormat === active;
  const [pdfBytes, setPdfBytes] = useState<number | null>(embeddedPdfBytes ?? null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const copyTimer = useRef<number | undefined>(undefined);

  const activeIdx = cliCmds.findIndex((c) => c.id === active);
  const activeCmd = cliCmds[activeIdx];

  // content-length 现场取（dev 由 vite 伺服，生产由 CF Assets 伺服）
  useEffect(() => {
    if (active !== "pdf" || pdfBytes !== null) return;
    fetch(pdfHref, { method: "HEAD" })
      .then((r) => {
        const n = Number(r.headers.get("content-length"));
        if (r.ok && Number.isFinite(n) && n > 0) setPdfBytes(n);
      })
      .catch(() => {});
  }, [active, pdfBytes]);
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  const copyCmd = async () => {
    try {
      await navigator.clipboard.writeText(activeCmd.cmd);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = activeCmd.cmd;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopiedFormat(active);
    window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopiedFormat(null), 1600);
  };

  // ARIA tabs：方向键循环、Home/End 跳首尾，激活即聚焦（自动激活模式）
  const onTabsKeyDown = (e: React.KeyboardEvent) => {
    const last = cliCmds.length - 1;
    let next: number | null = null;
    if (e.key === "ArrowRight") next = activeIdx === last ? 0 : activeIdx + 1;
    else if (e.key === "ArrowLeft") next = activeIdx === 0 ? last : activeIdx - 1;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = last;
    if (next === null) return;
    e.preventDefault();
    setActive(cliCmds[next].id);
    tabRefs.current[next]?.focus();
  };

  return (
    <Section id="cv" kana={headings.cv.kana} title={site?.cvTitle ?? headings.cv.title}
      action={
        <a href={pdfHref} download="cv.pdf" className="cv-download">
          Download PDF <span aria-hidden="true">↓</span>
        </a>
      }>
      <div className="term" role="region" aria-label={navReady ? headings.cv.title : site?.cvTitle}>
        <div className="cv-controls">
          <div className="term-tabs" role="tablist" aria-label="Choose a CV command" onKeyDown={onTabsKeyDown}>
            {cliCmds.map((c, i) => {
              const on = c.id === active;
              return (
                <button
                  key={c.id}
                  ref={(el) => {
                    tabRefs.current[i] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`cv-tab-${c.id}`}
                  aria-selected={on}
                  aria-controls="cv-panel"
                  tabIndex={on ? 0 : -1}
                  onClick={() => setActive(c.id)}
                  className="term-tab"
                >
                  {formatLabels[c.id]}
                </button>
              );
            })}
          </div>
          <div className="cv-source-actions">
            {editable && <button type="button" className="term-copy" onClick={() => launch()}>Edit this page</button>}
            <a
              href={rawHref} download={rawHref.startsWith("data:") ? "cv.txt" : undefined}
              type="text/plain"
              className="cv-raw"
            >
              Raw text
            </a>
          </div>
        </div>

        {/* 输出：换命令时逐行重新「打印」 */}
        <div
          className="term-body"
          role="tabpanel"
          id="cv-panel"
          tabIndex={0}
          aria-labelledby={`cv-tab-${active}`}
        >
          <div className="cv-command">
            <p><span aria-hidden="true">$ </span>{activeCmd.cmd}</p>
            <button
              type="button"
              onClick={copyCmd}
              data-copied={copied}
              className="term-copy cv-copy"
              aria-label={`Copy command ${activeCmd.cmd}`}
            >
              {copied ? "Copied ✓" : "Copy command"}
            </button>
            <span className="sr-only" role="status">{copied ? "Command copied" : ""}</span>
          </div>

          {active === "txt" && (
            <Transcript key="txt" label="curl zm.md output (ANSI text CV)" fold={13}>
              {txtLines.map((segs, i) => {
                const art = hasArt(segs);
                return (
                  <span
                    key={i}
                    className={art ? "term-out-line cv-ascii" : "term-out-line"}
                    style={{ ...delayOf(i), ...(art ? { fontFamily: ART_FONT } : null) }}
                    aria-hidden={art || undefined}
                  >
                    <AnsiLine segs={segs} />
                  </span>
                );
              })}
            </Transcript>
          )}

          {active === "md" && (
            <Transcript key="md" label="curl zm.md/cv.md output (Markdown CV)" fold={6}>
              {mdLines.map((line, i) => (
                <span key={i} className="term-out-line" style={delayOf(i)}>
                  {line || " "}
                </span>
              ))}
            </Transcript>
          )}

          {active === "pdf" && (
            <div key="pdf">
              <pre aria-label="HTTP headers for the PDF" className="mt-1">
                <span className="term-out-line" style={{ color: "var(--t1)", ...delayOf(0) }}>
                  HTTP/2 302
                </span>
                <span className="term-out-line" style={{ color: "var(--t2)", ...delayOf(1) }}>
                  location: /cv.pdf
                </span>
                <span className="term-out-line" style={delayOf(2)}>
                  &nbsp;
                </span>
                <span className="term-out-line" style={{ color: "var(--t1)", ...delayOf(3) }}>
                  HTTP/2 200
                </span>
                <span className="term-out-line" style={{ color: "var(--t2)", ...delayOf(4) }}>
                  content-type: application/pdf
                </span>
                {pdfBytes != null && (
                  <span className="term-out-line" style={{ color: "var(--t2)", ...delayOf(5) }}>
                    content-length: {pdfBytes}
                  </span>
                )}
              </pre>
              <p className="cv-pdf-command">curl -L zm.md/pdf -o cv.pdf</p>
            </div>
          )}

          <p className="mt-1" aria-hidden="true">
            <span style={{ color: "var(--sig)" }}>$ </span>
            <span
              className="anim-caret inline-block h-3.5 w-[7px] align-middle"
              style={{ background: "var(--accent)" }}
              aria-hidden="true"
            />
          </p>
        </div>
      </div>
    </Section>
  );
}
