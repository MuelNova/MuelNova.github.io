// Each template consists of the two files visitors receive in the editor.
export const CARD_TEMPLATES = [
  {
    id: "postcard", title: "观星明信片",
    html: '<article><header><small>ZM.MD / POSTAL SERVICE</small><span>✧</span></header><h1>给下一位<br>仰望星空的人。</h1><footer>来自我的浏览器 <i>★</i> 一张未寄出的明信片</footer></article>',
    css: 'body{background:#e8eddf;color:#262f35;font-family:system-ui,sans-serif}article{height:100%;padding:14px 20px;display:grid;align-content:space-between;border-left:7px solid #d58970;background:repeating-linear-gradient(0deg,transparent 0 25px,#50655812 25px 26px)}header,footer{display:flex;justify-content:space-between;align-items:center;gap:10px}header{border-bottom:1px solid #51635b;padding-bottom:4px}small,footer{font:600 10px/1.4 monospace;letter-spacing:.08em}header span{font-size:22px;color:#a75d45}h1{margin:6px 0;font-size:clamp(21px,8vw,33px);line-height:1.16;letter-spacing:.04em}footer{font-size:9px;border-top:1px solid #51635b;padding-top:5px}i{font-style:normal;color:#a75d45}',
  },
  {
    id: "pressing", title: "午夜唱片",
    html: '<article><div class="vinyl"><b>✦</b></div><section><small>ZM RECORDS / 001</small><h1>午夜<br>电台</h1><p>Side A · After Hours</p></section></article>',
    css: 'body{background:#29233c;color:#fff4dc}article{height:100%;position:relative;overflow:hidden;background:linear-gradient(110deg,#352b48,#66415b)}section{position:relative;padding:15px 20px}small,p{font:600 10px/1.4 monospace;letter-spacing:.12em}h1{font:bold 36px/.98 system-ui;margin:12px 0;color:#ffecc7}.vinyl{position:absolute;width:180px;height:180px;right:-31px;top:-9px;border-radius:50%;background:repeating-radial-gradient(circle,#221f28 0 3px,#45404c 4px,#25222a 5px);display:grid;place-items:center;box-shadow:0 0 0 2px #a68183}.vinyl b{display:grid;place-items:center;width:57px;height:57px;border-radius:50%;background:#e9ac89;color:#302638}',
  },
  {
    id: "terminal", title: "终端名片",
    html: '<article><header><b>● ● ●</b> guest@zm.md</header><pre><i>$</i> whoami\n<strong>night-owl</strong>\n<i>$</i> cat note.txt\n今天也在做些小玩具。<em>▍</em></pre></article>',
    css: 'body{background:#101b1a;color:#e6f2e7}article{height:100%;padding:13px 18px;font-family:monospace;background:repeating-linear-gradient(transparent 0 3px,#a4dec505 3px 4px)}header{display:flex;gap:16px;align-items:center;font-size:11px;padding-bottom:6px;border-bottom:1px solid #497066;color:#9ac3af}header b{color:#75a998;font-size:7px;letter-spacing:3px}pre{margin:9px 0;font:13px/1.4 monospace;white-space:pre-wrap}i,em{color:#8ce0b7;font-style:normal}strong{color:#efca97}',
  },
] as const;

const safeTags = new Set(("article section aside header footer main div span h1 h2 h3 h4 h5 h6 p br hr pre code kbd samp b strong i em u s small sub sup label details summary ul ol li dl dt dd blockquote time address figure figcaption table caption thead tbody tr th td mark").split(" "));
const dropTree = new Set("script style link meta base title iframe object embed applet svg math template noscript plaintext xmp audio video picture source img form".split(" "));
const safeAttrs = new Set(["class", "id", "style", "title", "lang", "dir", "open", "colspan", "rowspan", "datetime"]);

// A detached template is inert. Reconstruct only static display elements;
// user markup never touches the host's live DOM. CSP independently blocks loads.
export function cardDocument(html: string, css: string, doc: Document = document): string {
  const input = doc.createElement("template");
  input.innerHTML = html.slice(0, 16384);
  const output = doc.createElement("template");
  let remaining = 900;
  function copy(parent: ParentNode, source: Node, depth: number) {
    if (remaining-- <= 0 || depth > 32) return;
    if (source.nodeType === 3) {
      parent.appendChild(doc.createTextNode(source.textContent ?? ""));
      return;
    }
    if (source.nodeType !== 1) return;
    const element = source as Element;
    const tag = element.localName;
    if (element.namespaceURI !== "http://www.w3.org/1999/xhtml" || dropTree.has(tag)) return;
    let dest = parent;
    if (safeTags.has(tag)) {
      const clean = doc.createElement(tag);
      for (const attr of element.attributes) {
        if (safeAttrs.has(attr.name)) clean.setAttribute(attr.name, attr.value);
      }
      parent.appendChild(clean);
      dest = clean;
    }
    for (const child of element.childNodes) copy(dest, child, depth + 1);
  }
  for (const child of input.content.childNodes) copy(output.content, child, 0);
  const safeCss = css.slice(0, 16384).replaceAll("<", "\\3c ");
  const csp = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; object-src 'none'";
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + csp + '"><style>*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%}body{background:#191827;color:#f3edf5;font:15px/1.45 system-ui,sans-serif;overflow-wrap:anywhere}' + safeCss + '</style></head><body>' + output.innerHTML + '</body></html>';
}

export interface PosterSpec {
  subtitle: string;
  phase: string;
  seed: number;
  stars?: readonly { x: number; y: number; label: string; color?: string; constellation?: string }[];
  projects?: readonly string[];
}

const skyPalettes = {
  twilight: ["#352044", "#854757", "#f0b887", "TWILIGHT"],
  dawn: ["#2f3554", "#68837e", "#e9e4be", "DAWN"],
  night: ["#1b1d38", "#48436c", "#a4dccf", "NIGHT"],
  midnight: ["#110f25", "#373158", "#bba7e2", "MIDNIGHT"],
} as const;
const ink: Record<string, string> = { cyan: "#9ce6df", pink: "#e7a6c6", violet: "#c6ace8", yellow: "#ffe49d" };
const escapeXml = (text: string) => Array.from(text).filter(ch => {
  const n = ch.codePointAt(0)!;
  return n === 9 || n === 10 || n === 13 || (n >= 32 && n <= 0xd7ff) || (n >= 0xe000 && n <= 0xfffd) || (n >= 0x10000 && n <= 0x10ffff);
}).join("").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&apos;" })[c]!);
const number = (n: number, min: number, max: number) => Number.isFinite(n) ? Math.min(max,Math.max(min,n)) : min;
function fitLines(value: string, maxUnits: number, maxLines: number) {
  const lines: string[] = []; let line = "", width = 0;
  for (const ch of value.replace(/\s+/gu, " ").trim()) {
    const units = (ch.codePointAt(0) ?? 0) < 0x100 ? 1 : 2;
    if (width + units > maxUnits) {
      lines.push(line);
      if (lines.length >= maxLines) { lines[maxLines - 1] = Array.from(line).slice(0,-1).join("") + "…"; return lines; }
      width = 0; line = "";
    }
    width += units; line += ch;
  }
  if (line) lines.push(line);
  return lines;
}

export function posterSvg(spec: PosterSpec): string {
  const h = new Date().getHours();
  const phase = spec.phase === "auto" ? (h < 4 ? "midnight" : h < 6 ? "dawn" : h < 20 ? "twilight" : "night") : spec.phase;
  const [top, bottom, accent, phaseLabel] = Object.hasOwn(skyPalettes, phase) ? skyPalettes[phase as keyof typeof skyPalettes] : skyPalettes.night;
  const seed = spec.seed >>> 0;
  let state = seed;
  const rand = () => {state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296;};
  const dust = Array.from({length: 115},()=>'<circle cx="'+(36+rand()*648).toFixed(1)+'" cy="'+(85+rand()*400).toFixed(1)+'" r="'+(.5+rand()*1.45).toFixed(2)+'" opacity="'+(.25+rand()*.67).toFixed(2)+'"/>').join("");
  const stars = (spec.stars ?? []).slice(0,32).map(s=>({ x: 65+number(s.x,0,100)*5.9, y: 115+number(s.y,0,100)*3.24, label: s.label, group: s.constellation ?? "custom", color: Object.hasOwn(ink, s.color ?? "") ? ink[s.color!] : accent }));
  const groups = new Map<string, typeof stars>();
  for (const star of stars) {
    const group = groups.get(star.group) ?? [];
    group.push(star); groups.set(star.group,group);
  }
  const links = [...groups.values()].filter(group => group.length > 1).map(group=>'<polyline points="'+group.map(s=>s.x.toFixed(1)+','+s.y.toFixed(1)).join(' ')+'" fill="none" stroke="'+accent+'" opacity=".46" stroke-width="1.25"/>').join("");
  const marks = stars.map(s=>'<g transform="translate('+s.x+' '+s.y+')"><path d="M0 -6 1.5 -1.5 6 0 1.5 1.5 0 6 -1.5 1.5 -6 0 -1.5 -1.5Z" fill="'+s.color+'"/><text x="'+(s.x>500?-10:10)+'" text-anchor="'+(s.x>500?'end':'start')+'" y="-4" font-size="12">'+escapeXml(fitLines(s.label,24,1).join(""))+'</text></g>').join("");
  const heading = fitLines(spec.subtitle,38,3).map((line,i)=>'<text x="54" y="'+(578+i*40)+'" font-size="32" font-weight="650">'+escapeXml(line)+'</text>').join("");
  const projects = (spec.projects ?? []).slice(0,4).map((p,i)=>'<text x="54" y="'+(760+i*29)+'" font-size="19"><tspan fill="'+accent+'" font-family="monospace">0'+(i+1)+'  </tspan>'+escapeXml(fitLines(p,48,1).join(""))+'</text>').join("");
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 960" width="720" height="960" role="img" aria-labelledby="t d"><title id="t">zm.md · 访客星图</title><desc id="d">'+escapeXml(spec.subtitle)+'</desc><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="100%" gradientUnits="objectBoundingBox"><stop stop-color="'+top+'"/><stop offset="1" stop-color="'+bottom+'"/></linearGradient></defs><rect width="720" height="960" fill="#13131c"/><rect x="28" y="28" width="664" height="465" rx="1" fill="url(#g)"/><g fill="#fff2e8" font-family="system-ui,sans-serif"><g fill="#f8f6ff">'+dust+'</g>'+links+marks+'<g fill="'+accent+'" font-family="monospace" font-size="14" letter-spacing="2"><text x="52" y="65">ZM.MD / SKY ARCHIVE</text><text x="668" y="65" text-anchor="end">'+phaseLabel+'</text></g><text x="54" y="535" fill="'+accent+'" font-family="monospace" letter-spacing="2" font-size="13">FIELD NOTE / VISITOR EDITION</text>'+heading+'<path d="M54 697H666" stroke="#6e6878" stroke-width="1"/><text x="54" y="726" fill="'+accent+'" font-size="13" letter-spacing="2" font-family="monospace">PROJECT INDEX</text>'+projects+'<path d="M54 891H666" stroke="#6e6878" stroke-width="1"/><g font-family="monospace" font-size="13"><text x="54" y="921">zm.md</text><text x="666" y="921" text-anchor="end">SEED '+seed.toString(16).padStart(8,"0").toUpperCase()+'</text></g></g></svg>';
}

export function downloadPoster(spec: PosterSpec) {
  const url = URL.createObjectURL(new Blob([posterSvg(spec)], { type: "image/svg+xml;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url; link.download = "zm-sky-" + (spec.seed >>> 0).toString(16) + ".svg";
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
