import { heroRole } from "../data/content.ts";

// All visitor edits, including shell writes, pass through this model. It has no
// access to the DOM, network, or the project's filesystem.
export const PATH = Object.freeze({
  subtitle: "/site/hero/subtitle.txt",
  phase: "/site/sky/phase.txt",
  seed: "/site/sky/seed.txt",
  stars: "/site/sky/stars.json",
  order: "/site/projects/order.txt",
  html: "/site/card/index.html",
  css: "/site/card/style.css",
} as const);
export type RemixPath = (typeof PATH)[keyof typeof PATH];
export type RemixFiles = Record<RemixPath, string>;
export type RemixPhase = "auto" | "twilight" | "night" | "midnight" | "dawn";
export type RemixOrder = "main-first" | "side-first";
export type RemixStar = { x: number; y: number; label: string; color?: "pink" | "cyan" | "violet" | "yellow" };
export type RemixEvent = { changes: Partial<RemixFiles> };
export type RemixState = { seed: number; base: RemixFiles; events: RemixEvent[]; files: RemixFiles };

export const REMIX_PATHS: readonly RemixPath[] = Object.freeze(Object.values(PATH));
export const REMIX_STORAGE_KEY = "zm.remix.v1";
const phases: readonly string[] = ["auto", "twilight", "night", "midnight", "dawn"];
const colors: readonly string[] = ["pink", "cyan", "violet", "yellow"];
const maxSteps = 32;
const maxJournalBytes = 16_384;
const maxHashLength = 65_536;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isSeed = (v: unknown): v is number => Number.isInteger(v) && Number(v) >= 0 && Number(v) <= 0xffff_ffff;
export const isRemixPath = (path: string): path is RemixPath => (REMIX_PATHS as readonly string[]).includes(path);
const fail = (msg: string): never => { throw new Error(msg); };
const hasControl = (s: string, multiline: boolean) => [...s].some(c => {
  const n = c.charCodeAt(0);
  return (n < 32 && !(multiline && (n === 9 || n === 10))) || n === 127;
});

function defaultFiles(seed: number): RemixFiles {
  return {
    [PATH.subtitle]: heroRole,
    [PATH.phase]: "auto",
    [PATH.seed]: String(seed),
    [PATH.stars]: "[]",
    [PATH.order]: "main-first",
    [PATH.html]: "<article>\n  <small>YOUR SLOT</small>\n  <h2>Hello, sky.</h2>\n  <p>这张卡片留给你。</p>\n</article>",
    [PATH.css]: "article { padding: 1.25rem; color: #d6fbef; }\nh2 { font-size: 2rem; }",
  };
}

export function createRemix(seed: number = Math.floor(Math.random() * 0x1_0000_0000)): RemixState {
  if (!isSeed(seed)) return fail("星图种子必须是 0 到 4294967295 之间的整数。");
  const files = defaultFiles(seed);
  return { seed, base: files, events: [], files };
}

function starList(s: string): RemixStar[] {
  let raw: unknown;
  try { raw = JSON.parse(s); } catch { return fail("星图需要有效的 JSON 数组。"); }
  if (!Array.isArray(raw) || raw.length > 32) return fail("每份星图最多可画 32 颗星。");
  return raw.map((p, i) => {
    if (!isObject(p) || Object.keys(p).some(k => !["label", "x", "y", "color"].includes(k)) ||
        typeof p.x !== "number" || !Number.isFinite(p.x) || p.x < 0 || p.x > 100 ||
        typeof p.y !== "number" || !Number.isFinite(p.y) || p.y < 0 || p.y > 100 ||
        typeof p.label !== "string" || !p.label.trim() || [...p.label].length > 32 ||
        hasControl(p.label, false) || (p.color !== undefined && (typeof p.color !== "string" || !colors.includes(p.color)))) {
      return fail(`第 ${i + 1} 颗星需要 label、0–100 的 x 和 y，可选颜色为 pink、cyan、violet、yellow。`);
    }
    return { label: p.label.trim(), x: +p.x.toFixed(3), y: +p.y.toFixed(3),
      ...(p.color === undefined ? {} : { color: p.color as RemixStar["color"] }) };
  });
}

function normalize(path: RemixPath, raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 8192) return fail("文件内容过长或格式不对。");
  const value = raw.replace(/\r\n?/g, "\n");
  const mono = value.replace(/\n$/, "");
  if (path === PATH.html || path === PATH.css) {
    if (hasControl(value, true) || encoder.encode(value).length > 6144) return fail("卡片文件最多 6 KiB，只接受文本。");
    return value;
  }
  if (path === PATH.subtitle) {
    if (!mono.trim() || hasControl(mono, false) || [...mono].length > 160) return fail("副标题需要一行文字，最多 160 个字符。");
    return mono;
  }
  if (path === PATH.phase) {
    const phase = mono.trim();
    if (!phases.includes(phase)) return fail("天色可选 auto、twilight、night、midnight 或 dawn。");
    return phase;
  }
  if (path === PATH.seed) {
    const seed = mono.trim();
    if (!/^\d{1,10}$/.test(seed) || !isSeed(Number(seed))) return fail("星图种子必须是 0 到 4294967295 之间的整数。");
    return String(Number(seed));
  }
  if (path === PATH.order) {
    const order = mono.trim();
    if (order !== "main-first" && order !== "side-first") return fail("项目顺序可选 main-first 或 side-first。");
    return order;
  }
  const stars = JSON.stringify(starList(value));
  if (encoder.encode(stars).length > 6144) return fail("星图文件最多 6 KiB。");
  return stars;
}

function changesFor(files: RemixFiles, input: Record<string, unknown>): Partial<RemixFiles> {
  if (!isObject(input)) return fail("改动需要是一组路径与文本。");
  const changes: Partial<RemixFiles> = {};
  for (const [path, raw] of Object.entries(input)) {
    if (!isRemixPath(path)) return fail(`无法编辑路径 ${path.slice(0, 120)}。`);
    const value = normalize(path, raw);
    if (files[path] !== value) changes[path] = value;
  }
  return changes;
}

const journalCost = (events: RemixEvent[]) => encoder.encode(JSON.stringify(events)).length;
export function editRemix(state: RemixState, input: Record<string, string>): RemixState {
  const changes = changesFor(state.files, input);
  if (!Object.keys(changes).length) return state;
  const events = [...state.events, { changes }];
  let base = state.base;
  while (events.length > 1 && (events.length > maxSteps || journalCost(events) > maxJournalBytes)) {
    base = { ...base, ...events.shift()!.changes };
  }
  return { seed: state.seed, base, events, files: { ...state.files, ...changes } };
}

export function replayRemix(state: RemixState, step: number): RemixState {
  if (!Number.isInteger(step) || step < 0 || step > state.events.length) return fail("无效的回放位置。");
  if (step === state.events.length) return state;
  const events = state.events.slice(0, step);
  const files = events.reduce((f, e) => ({ ...f, ...e.changes }), state.base);
  return { seed: state.seed, base: state.base, files, events };
}
export function undoRemix(state: RemixState): RemixState {
  return replayRemix(state, Math.max(0, state.events.length - 1));
}
export function deriveRemix(files: RemixFiles) {
  return { subtitle: files[PATH.subtitle], phase: files[PATH.phase] as RemixPhase,
    seed: Number(files[PATH.seed]), stars: starList(files[PATH.stars]), order: files[PATH.order] as RemixOrder,
    html: files[PATH.html], css: files[PATH.css] };
}

// File indices are part of the v1 share format. They only refer to the seven
// paths above. A shared link never contains a command transcript or executable.
type Pair = [index: number, value: string];
function pairs(changes: Partial<RemixFiles>, defaults?: RemixFiles): Pair[] {
  return REMIX_PATHS.flatMap((path, i): Pair[] => {
    const value = changes[path];
    return value === undefined || value === defaults?.[path] ? [] : [[i, value]];
  });
}
function pack(state: RemixState): string {
  return JSON.stringify([1, state.seed, pairs(state.base, defaultFiles(state.seed)), state.events.map(ev => pairs(ev.changes))]);
}
function readPairs(blob: unknown): Record<string, string> {
  if (!Array.isArray(blob) || blob.length > REMIX_PATHS.length) return fail("无效的文件清单。");
  const out: Record<string, string> = {};
  for (const p of blob) {
    if (!Array.isArray(p) || p.length !== 2 || !Number.isInteger(p[0]) || p[0] < 0 || p[0] >= REMIX_PATHS.length ||
        typeof p[1] !== "string" || Object.hasOwn(out, REMIX_PATHS[p[0]])) return fail("无效或重复的文件改动。");
    out[REMIX_PATHS[p[0]]] = p[1];
  }
  return out;
}
function unpack(json: string): RemixState {
  if (json.length > maxHashLength) return fail("分享内容太大。");
  const blob: unknown = JSON.parse(json);
  if (!Array.isArray(blob) || blob.length !== 4 || blob[0] !== 1 || !isSeed(blob[1]) ||
      !Array.isArray(blob[3]) || blob[3].length > maxSteps) return fail("无法读取这个版本的分享链接。");
  const initial = createRemix(blob[1]);
  const base = { ...initial.files, ...changesFor(initial.files, readPairs(blob[2])) };
  let state: RemixState = { ...initial, base, files: base };
  for (const ev of blob[3]) state = editRemix(state, readPairs(ev));
  return state;
}
export function encodeRemix(state: RemixState): string {
  const bytes = encoder.encode(pack(state));
  const data = btoa(Array.from(bytes, v => String.fromCharCode(v)).join(""));
  const hash = "#remix=" + data.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  if (hash.length > maxHashLength) return fail("分享链接太长，请缩短卡片或星图内容。");
  return hash;
}
export function decodeRemix(hash: string): RemixState {
  if (!hash.startsWith("#remix=") || hash.length > maxHashLength || !/^[\w-]+$/.test(hash.slice(7))) {
    return fail("这不是有效的 Remix 分享链接。");
  }
  try {
    const bin = atob(hash.slice(7).replace(/-/g, "+").replace(/_/g, "/"));
    return unpack(decoder.decode(Uint8Array.from(bin, c => c.charCodeAt(0))));
  } catch {
    return fail("这份 Remix 数据无效或已损坏。");
  }
}

type StoragePort = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export function loadRemix(storage: StoragePort): RemixState | null {
  try { const s = storage.getItem(REMIX_STORAGE_KEY); return s === null ? null : unpack(s); } catch { return null; }
}
export function saveRemix(storage: StoragePort, state: RemixState): boolean {
  try { storage.setItem(REMIX_STORAGE_KEY, pack(state)); return true; } catch { return false; }
}
export function clearRemix(storage: StoragePort): boolean {
  try { storage.removeItem(REMIX_STORAGE_KEY); return true; } catch { return false; }
}
