import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useMotion } from "@/hooks/useMotion";
import { inspectElf, inspectNova, openLinux, type LinuxSession } from "@/lib/showcaseLab";
import "./KernelLab.css";

type EmbeddedElf = { bytes: Uint8Array; url: string };
type Mode = "off" | "booting" | "ready" | "error";
type Experiment = "meteor" | "elf";
type Frame = { x: number; y: number; t: number };
type Flight = "idle" | "stopped" | "flying" | "done";
const DEFAULT = { x: 50, y: 35, vx: 18, vy: 12 };
const selectExperiment = (): Experiment => window.location.hash === "#elf" ? "elf" : "meteor";
const errText = (e: unknown) => e instanceof Error ? e.message : String(e);
const signed = (n: number) => n > 0 ? `+${n}` : String(n);

function Icon({ name }: { name: "star" | "arrow" | "download" | "chip" | "play" }) {
  const paths: Record<typeof name, ReactNode> = {
    star: <><path d="M12 2.3 14.2 9.8 21.7 12l-7.5 2.2-2.2 7.5-2.2-7.5L2.3 12l7.5-2.2Z" /></>,
    arrow: <path d="m13 5-7 7 7 7M6 12h14" />,
    download: <><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" /></>,
    chip: <><rect x="6" y="6" width="12" height="12" rx="2" /><path d="M9 3v3m6-3v3m-6 12v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3" /></>,
    play: <path d="m7 4 13 8-13 8Z" />,
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

function previewTrajectory(x: number, y: number, vx: number, vy: number): Frame[] {
  return Array.from({ length: 31 }, (_, i) => {
    const t = i / 10;
    return { t, x: x + vx * t, y: y + vy * t };
  });
}

const SKY_STARS = Array.from({ length: 72 }, (_, i) => ({
  x: (17 + i * 71.31 + i * i * 4.19) % 100,
  y: (37 + i * 27.43 + i * i * 8.79) % 100,
  r: i % 9 === 0 ? 0.32 : i % 4 === 0 ? 0.22 : 0.12,
}));
function Sky({ start, velocity, flight, frames, cursor, motion }: {
  start: Frame; velocity: { vx: number; vy: number }; flight: Flight;
  frames: Frame[]; cursor: number; motion: boolean;
}) {
  const point = frames[cursor] ?? start;
  const xy = (p: Frame) => `${p.x},${p.y * 0.56}`;
  const predicted = previewTrajectory(start.x, start.y, velocity.vx, velocity.vy);
  const path = frames.slice(0, cursor + 1);
  return <svg className="kl-sky" viewBox="0 0 100 56" role="img" aria-label={flight === "stopped" ? "流星停在生成处，虚线标示当前速度方向" : "星空坐标图和流星轨迹"}>
    <defs>
      <radialGradient id="kl-atmos" cx="74%" cy="115%" r="90%"><stop offset="0%" stopColor="#463151" /><stop offset="49%" stopColor="#232238" /><stop offset="100%" stopColor="#111222" /></radialGradient>
      <pattern id="kl-grid" width="10" height="11.2" patternUnits="userSpaceOnUse"><path d="M10 0H0v11.2" stroke="#c0c1ea" strokeOpacity=".18" strokeWidth=".09" fill="none" /></pattern>
    </defs>
    <rect width="100" height="56" fill="url(#kl-atmos)" />
    <rect width="100" height="56" fill="url(#kl-grid)" />
    {SKY_STARS.map((s,i) => <circle key={i} cx={s.x} cy={s.y * .56} r={s.r} fill={i % 5 ? "#dad9ed" : "#a7e3dc"} opacity={i % 3 === 0 ? ".9" : ".62"} />)}
    <path d="M0 51.3 8 49l4 1.2 9-5.5 6 1.8 10-3.8 7 2 5-1 5 2.5 8-3 8 2.7 11-4 8 3 11-2v13H0Z" fill="#101321" opacity=".67" />
    <path d="M0 51.5 7 52.2 15 49l9 1.6 9-3.7 6 2.5 6-1.3 9 4 11-2.4 6 1.4 7-4.4 10 3 7-2.5 5 .4V56H0Z" fill="#10101c" />
    {flight === "idle" && <g className={motion ? "kl-idle-star" : undefined}>
      <path d="m37 12 13 7.6-10.5-5.4Z" fill="#aa97c2" opacity=".65" />
      <path d="m43 15.8 7 3.8-5.8-2.4Z" fill="#e0d2ea" />
      <circle cx="50" cy="19.6" r="1.75" fill="#bdf8e8" opacity=".18" />
      <path d="M50 18l.35 1.25 1.35.35-1.35.35L50 21.2l-.35-1.25-1.35-.35 1.35-.35Z" fill="#edfff7" />
    </g>}
    {flight === "stopped" && <>
      <polyline points={predicted.map(xy).join(" ")} fill="none" stroke="#94ede1" strokeWidth=".26" strokeDasharray="1 .85" opacity=".8" />
      <circle cx={start.x} cy={start.y * .56} r="3.6" fill="none" stroke="#9ff0df" strokeWidth=".17" strokeDasharray=".6 .65" />
    </>}
    {frames.length > 0 && <polyline points={path.map(xy).join(" ")} fill="none" stroke="#94e5db" strokeWidth=".3" opacity=".78" />}
    {flight !== "idle" && <g transform={`translate(${point.x} ${point.y * .56})`}>
      <circle r="2.4" fill="#d1fef2" opacity=".12" />
      <path d="M0-2.2.45-.45 2.2 0 .45.45 0 2.2-.45.45-2.2 0-.45-.45Z" fill="#e5fff7" />
    </g>}
    {flight === "stopped" && <text x={Math.min(start.x+4.8,75)} y={Math.max(4,start.y*.56-2)} fill="#a8f1df" fontSize="1.75" fontFamily="monospace">spawn_meteor()</text>}
  </svg>;
}

function Meteor({ session, mode, active }: { session: LinuxSession | null; mode: Mode; active: boolean }) {
  const { motionOn } = useMotion();
  const [start, setStart] = useState<Frame>({ ...DEFAULT, t: 0 });
  const [vx, setVx] = useState(DEFAULT.vx);
  const [vy, setVy] = useState(DEFAULT.vy);
  const [pid, setPid] = useState<number | null>(null);
  const [flight, setFlight] = useState<Flight>("idle");
  const [frames, setFrames] = useState<Frame[]>([]);
  const [cursor, setCursor] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const live = useRef(true);
  const inFlight = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    if (flight !== "flying" || !active) return;
    let raf = 0;
    let at: number | undefined;
    const end = frames.length - 1;
    const tick = (now: number) => {
      at ??= now;
      const t = motionOn ? (now - at) / 1000 : Infinity;
      const next = frames.findIndex(f => f.t > t);
      setCursor(next < 0 ? end : Math.max(0, next - 1));
      if (next < 0) setFlight("done");
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [frames, flight, motionOn, active]);
  const isLinux = mode === "ready" && session !== null;
  const capture = async () => {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError("");
    try {
      const s = isLinux ? await session.breakMeteor() : { ...DEFAULT, pid: null };
      if (!live.current) return;
      setStart({ x: s.x ?? DEFAULT.x, y: s.y ?? DEFAULT.y, t: 0 });
      setVx(s.vx); setVy(s.vy); setPid(s.pid); setFrames([]); setCursor(0); setFlight("stopped");
    } catch (e) { if (live.current) setError(errText(e)); }
    finally { inFlight.current = false; if (live.current) setBusy(false); }
  };
  const resume = async () => {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError("");
    try {
      const result = isLinux ? (await session.continueMeteor(vx, vy)).frames : previewTrajectory(start.x, start.y, vx,vy);
      if (!result?.length) throw new Error("未收到轨迹，请重新抓一颗流星。");
      if (!live.current) return;
      setFrames(result); setCursor(0); setFlight("flying");
    } catch (e) {
      if (live.current) { setError(errText(e)); setPid(null); setFlight("idle"); }
    } finally { inFlight.current = false; if (live.current) setBusy(false); }
  };
  const stopped = flight === "stopped";
  const locked = busy || flight === "flying";
  const status = {idle:"等待捕获", stopped:"断点已命中", flying:"飞行中", done:"轨迹已记录"}[flight];
  return <article className="kl-experiment" aria-labelledby="kl-meteor-title" hidden={!active}>
    <div className="kl-heading"><p className="kl-eyebrow">EXPERIMENT 01 <span>/</span> BREAKPOINT</p><h2 id="kl-meteor-title">抓住一颗流星<span>✦</span></h2><p>在流星生成的瞬间停住它，改一改速度，再放它飞。</p></div>
    <div className="kl-workbench">
      <div className="kl-view">
        <div className="kl-instrument-head"><span><i /> METEOR SCOPE</span><span>{isLinux ? "LINUX" : "PREVIEW"} · {status}</span></div>
        <Sky start={start} velocity={{vx,vy}} flight={flight} frames={frames} cursor={cursor} motion={motionOn} />
        <div className="kl-readout"><span>{flight === "idle" ? "origin x" : "x"} <b>{(frames[cursor]?.x ?? start.x).toFixed(1)}</b></span><span>y <b>{(frames[cursor]?.y ?? start.y).toFixed(1)}</b></span><span>t <b>{(frames[cursor]?.t ?? 0).toFixed(2)} s</b></span></div>
      </div>
      <div className="kl-controls">
        <div className="kl-control-title"><span className="kl-dot" /> spawn_meteor()</div>
        <p className="kl-state" role="status">{busy ? "正在与进程通信…" : stopped ? (isLinux ? `Linux 进程已暂停 · PID ${pid}` : "预览已暂停 · 试试把横向速度调成负数") : flight === "done" ? (isLinux ? `轨迹来自 Linux · ${frames.length} 帧` : "预览结束 · 可以再抓一颗") : isLinux ? "点击捕获，暂停访客机里的流星进程。" : "浏览器预览 · 捕获后可以修改速度。"}</p>
        <fieldset disabled={!stopped || busy} className="kl-vel"><legend className="sr-only">流星速度</legend>
          {([{ label: "横向", axis:"vₓ", val:vx, set:setVx }, { label:"纵向", axis:"vᵧ", val:vy, set:setVy }]).map(v => <label className="kl-range" key={v.axis}><span>{v.label}速度 <small>{v.axis}</small><b>{signed(v.val)}</b></span><input type="range" aria-label={v.label+"速度"} min="-40" max="40" step="1" value={v.val} onChange={e => v.set(Number(e.target.value))} /></label>)}
        </fieldset>
        <button className="kl-action" disabled={locked} onClick={stopped ? resume : capture}><Icon name={stopped ? "play" : "star"} />{busy ? "处理中…" : stopped ? "继续飞行" : flight === "done" ? "再抓一颗" : "抓住流星"}</button>
        {error && <p className="kl-error" role="alert">{error}</p>}
      </div>
    </div>
    <p className="kl-note"><strong>在 Linux 里</strong>，流星程序在 <code>spawn_meteor()</code> 主动用 <code>SIGSTOP</code> 暂停；继续时收到 <code>SIGCONT</code>，算出新轨迹。网页负责画出来。</p>
  </article>;
}

function Elf({ active, mode, run, embedded }: { active: boolean; mode: Mode; run: () => Promise<string>; embedded?: EmbeddedElf }) {
  const [info, setInfo] = useState<Awaited<ReturnType<typeof inspectNova>> | null>(null);
  const [infoError, setInfoError] = useState("");
  const [action, setAction] = useState<"sections" | "strings" | "run">("sections");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const live = useRef(true);
  const working = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    if (!active || info) return;
    const abort = new AbortController();
    (embedded ? Promise.resolve().then(() => inspectElf(embedded.bytes)) : inspectNova(abort.signal)).then(r => { if (!abort.signal.aborted) setInfo(r); })
      .catch(e => { if (!abort.signal.aborted) setInfoError(errText(e)); });
    return () => abort.abort();
  }, [active, info, embedded]);
  const execute = async () => {
    if (working.current) return;
    working.current = true; setAction("run"); setLoading(true); setMessage("");
    try { const output = await run(); if (live.current) setMessage(output || "进程已退出，没有输出。"); }
    catch (e) { if (live.current) setMessage("未能运行\n"+errText(e)); }
    finally { working.current = false; if (live.current) setLoading(false); }
  };
  const transcript = action === "run" ? (loading ? "等待 Linux 进程输出…" : message) : info ? info[action].join("\n") || "此文件未包含对应条目。" : infoError || "正在读取 ELF 文件…";
  return <article className="kl-experiment" aria-labelledby="kl-elf-title" hidden={!active}>
    <div className="kl-heading"><p className="kl-eyebrow">EXPERIMENT 02 <span>/</span> EXECUTABLE</p><h2 id="kl-elf-title">一份 ELF 名片<span>✦</span></h2><p>翻翻这个 Linux 可执行文件，看看 Nova 在简历之外还藏了什么。</p></div>
    <div className="kl-workbench kl-elf-workbench">
      <div className="kl-view">
        <div className="kl-instrument-head"><span><i /> ELF INSPECTOR</span><span>{action === "run" ? "LINUX · STDOUT" : "本地解析 · 文件字节"}</span></div>
        <div className="kl-output"><div className="kl-output-title">{action === "run" ? "$ ./nova" : action === "strings" ? "可打印字符串" : "ELF 节表"}</div><pre tabIndex={0} aria-label="ELF 检查结果">{transcript}</pre></div>
        <div className="kl-readout"><span>FORMAT <b>ELF64</b></span><span>ARCH <b>AArch64</b></span></div>
      </div>
      <div className="kl-controls">
        <div className="kl-control-title"><Icon name="chip" /> ./nova</div>
        <p className="kl-state">{embedded ? "离线版可以检查和下载内嵌的 ELF。运行程序需要完整版 Linux 环境。" : "可以先读文件的节和字符串。运行它时才需要 Linux。"}</p>
        <div className="kl-elf-actions">
          <button aria-pressed={action === "sections"} onClick={() => setAction("sections")}>查看节表 <span>sections</span></button>
          <button aria-pressed={action === "strings"} onClick={() => setAction("strings")}>提取字符串 <span>strings</span></button>
        </div>
        <button className="kl-action" disabled={Boolean(embedded) || loading || mode === "booting"} onClick={execute}><Icon name="play" />{embedded ? "离线版不运行 Linux" : loading ? "运行中…" : mode === "ready" ? "运行 ./nova" : "启动 Linux 并运行"}</button>
        <a className="kl-download" href={embedded?.url ?? "/lab/nova"} download="nova"><Icon name="download" />下载 ELF 原件</a>
      </div>
    </div>
    <p className="kl-note"><strong>一个小线索</strong>：普通的 <code>.text</code> 和 <code>.rodata</code> 之外，还有一个以 <code>.side</code> 开头的节。</p>
  </article>;
}

export default function KernelLab({ embedded }: { embedded?: EmbeddedElf } = {}) {
  const [experiment, setExperiment] = useState<Experiment>(selectExperiment);
  const [mode, setMode] = useState<Mode>("off");
  const [runtimeError, setRuntimeError] = useState("");
  const [session, setSession] = useState<LinuxSession | null>(null);
  const [generation, setGeneration] = useState(0);
  const current = useRef<LinuxSession | null>(null);
  const pending = useRef<Promise<LinuxSession> | null>(null);
  const abort = useRef<AbortController | null>(null);
  const stop = () => {
    abort.current?.abort(); abort.current = null; pending.current = null;
    const vm = current.current; current.current = null;
    if (vm) void Promise.resolve(vm.close()).catch(() => {});
  };
  useEffect(() => {
    const select = () => setExperiment(selectExperiment());
    window.addEventListener("hashchange", select);
    window.scrollTo({ top: 0, behavior: "instant" });
    const last = document.title; document.title = "Linux 实验室 · Muel Nova";
    return () => { window.removeEventListener("hashchange", select); document.title = last; stop(); };
  }, []);
  const boot = (): Promise<LinuxSession> => {
    if (embedded) return Promise.reject(new Error("离线预览未包含 Linux 运行时。"));
    if (current.current) return Promise.resolve(current.current);
    if (pending.current) return pending.current;
    const ctrl = new AbortController(); abort.current = ctrl;
    setRuntimeError(""); setMode("booting");
    const task = openLinux(ctrl.signal).then(vm => {
      if (ctrl.signal.aborted) { void Promise.resolve(vm.close()).catch(() => {}); throw new Error("已结束 Linux 会话。"); }
      current.current = vm; setSession(vm); setMode("ready"); setGeneration(n => n + 1);
      return vm;
    }).catch((e: unknown) => { if (!ctrl.signal.aborted) { setRuntimeError(errText(e)); setMode("error"); } throw e; })
      .finally(() => { if (abort.current === ctrl) pending.current = null; });
    pending.current = task; return task;
  };
  const shutdown = () => { stop(); setSession(null); setMode("off"); setRuntimeError(""); setGeneration(n => n + 1); };
  return <main className="kl-page" lang="zh-CN">
    <div className="kl-shell">
      <header className="kl-top">{embedded ? <a href="https://zm.md/" className="kl-home"><Icon name="arrow" />访问 zm.md</a> : <Link to="/" className="kl-home"><Icon name="arrow" />回到主页</Link>}<span className="kl-wordmark"><Icon name="star" /> MUEL NOVA</span></header>
      <div className="kl-mast"><p className="kl-eyebrow">ZM.MD <span>/</span> {embedded ? "OFFLINE PREVIEW" : "FIELD NOTES"}</p><h1>Linux 实验室</h1></div>
      <nav className="kl-nav" aria-label="选择实验">{([{ id:"meteor", num:"01", text:"流星断点" },{ id:"elf", num:"02", text:"ELF 名片" }] as const).map(item => <a key={item.id} aria-current={experiment === item.id ? "page" : undefined} href={"#"+item.id} onClick={() => setExperiment(item.id)}><span>{item.num}</span>{item.text}</a>)}</nav>
      <Meteor key={generation} session={session} mode={mode} active={experiment === "meteor"} />
      <Elf embedded={embedded} active={experiment === "elf"} mode={mode} run={async () => (await boot()).runNova()} />
      <aside className="kl-runtime" aria-label="Linux 运行环境">
        <div><div className="kl-runtime-title"><Icon name="chip" /><strong>Linux 运行环境</strong><small>{embedded ? "离线预览" : mode === "ready" ? "在线" : mode === "booting" ? "启动中" : mode === "error" ? "未启动" : "未加载"}</small></div><p>{embedded ? "本文件内置流星浏览器预览和 ELF 原件；没有包含 Linux 运行时，也不会联网下载。" : mode === "ready" ? "这台 Linux 在你的浏览器里运行，离开实验室会结束会话。" : mode === "booting" ? "正在准备 unkernel。文件检查和浏览器预览无需等待。" : "用 unkernel 运行 ARM64 程序。浏览器预览和文件检查无需启动它。"}</p></div>
        <button className="kl-boot" disabled={Boolean(embedded)} onClick={mode === "ready" || mode === "booting" ? shutdown : () => { void boot().catch(() => {}); }}>{embedded ? "离线模式" : mode === "ready" ? "结束 Linux" : mode === "booting" ? "取消启动" : mode === "error" ? "重试 Linux" : "启动 Linux"}<span aria-hidden="true"> ↗</span></button>
        {runtimeError && <p className="kl-error" role="alert">{runtimeError} 可以继续使用浏览器预览和 ELF 检查。</p>}
      </aside>
    </div>
  </main>;
}
