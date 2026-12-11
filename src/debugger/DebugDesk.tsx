import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import "./debugger.css";

export type DebugAction = "step" | "next" | "continue" | "restart";
export type DebugDeskProps = {
  modeLabel: string;
  instructions: readonly { address: number; mnemonic: string; operands: string; symbol?: string; bytes?: string; note?: string }[];
  pc: number | null;
  registers: readonly { name: string; value: string; changed?: boolean; annotation?: string }[];
  stack: readonly { address: string; value: string; annotation?: string }[];
  stdout: string;
  breakpoints: readonly number[];
  status: "paused" | "exited";
  reason: string;
  position: number;
  total: number;
  command?: string;
  target?: string;
  stackNote?: string;
  exitCode?: number;
  busy?: boolean;
  onAction: (action: DebugAction) => void;
  onToggleBreakpoint: (address: number) => void;
};

type IconName = "terminal" | "step" | "continue" | "restart";
function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, ReactNode> = {
    terminal: <><path d="m4 5 5 5-5 5M11 15h5" /></>,
    step: <><path d="m5 5 7 5-7 5zM15 5v10" /></>,
    continue: <path d="m6 4 9 6-9 6z" />,
    restart: <><path d="M5 7a6 6 0 1 1-.5 5M5 3v4h4" /></>,
  };
  return <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

const addressText = (address: number) => "0x" + address.toString(16);
const normalizeName = (name: string) => name.replace(/^\$/, "").toLowerCase();
const compactNames = ["pc", "sp", "x0", "x1", "x2", "x8", "x29", "x30", "pstate"];
const operations: { action: "step" | "continue" | "restart"; name: string; shortcut: string }[] = [
  { action: "step", name: "Step", shortcut: "S" },
  { action: "continue", name: "Continue", shortcut: "C" },
  { action: "restart", name: "Restart", shortcut: "R" },
];

function Operands({ text }: { text: string }) {
  return <>{text.split(/(\b(?:[xw](?:[0-9]+|zr)|sp|pc|lr|fp)\b|#-?(?:0x[\da-fA-F]+|\d+)|\b0x[\da-fA-F]+\b)/g).map((part, i) => {
    if (!part) return null;
    if (/^(?:[xw](?:[0-9]+|zr)|sp|pc|lr|fp)$/.test(part)) return <span key={i} className="dbg-op-reg">{part}</span>;
    if (/^(?:#|0x)/.test(part)) return <span key={i} className="dbg-op-num">{part}</span>;
    return part;
  })}</>;
}

function PaneTitle({ name, children }: { name: string; children?: ReactNode }) {
  return <div className="dbg-pane-title"><h3>{name}</h3><span className="dbg-divider" aria-hidden="true" />{children}</div>;
}

const sameAddress = (a: string, b?: string) => {
  if (!b) return false;
  try { return BigInt(a) === BigInt(b); } catch { return false; }
};

function PointerPeek({ annotation }: { annotation: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const label = open ? "Hide memory at x1" : "Read memory at x1";
  return <>
    <button type="button" className="dbg-peek" title={label} aria-label={label} aria-expanded={open}
      aria-controls={open ? id : undefined} onClick={() => setOpen(value => !value)}>
      .rodata <span aria-hidden="true">{open ? "▴" : "↗"}</span>
    </button>
    {open && <small className="dbg-pointer-data" id={id}>{annotation}</small>}
  </>;
}

export default function DebugDesk({
  modeLabel, instructions, pc, registers, stack, stdout, breakpoints, status, reason,
  command, target = "nova", stackNote, exitCode, busy = false, onAction, onToggleBreakpoint,
}: DebugDeskProps) {
  const [allRegs, setAllRegs] = useState(false);
  const [showBytes, setShowBytes] = useState(false);
  const deskRef = useRef<HTMLElement>(null);
  const disasmRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<HTMLPreElement>(null);
  const actualPc = status === "exited" ? null : pc;
  const current = actualPc === null ? undefined : instructions.find(i => i.address === actualPc);
  const first = instructions[0];
  const offset = current && first ? current.address - first.address : null;
  const symbolRow = current && instructions.slice(0, instructions.indexOf(current) + 1).filter(ins => ins.symbol).at(-1);
  const symbolOffset = current && symbolRow ? current.address - symbolRow.address : 0;
  const symbolText = symbolRow?.symbol && (symbolRow.symbol + (symbolOffset ? "+0x" + symbolOffset.toString(16) : ""));
  const compact = compactNames.flatMap(name => registers.filter(r => normalizeName(r.name) === name));
  // A changed register should stay visible even if it belongs to the extended bank.
  const pinned = compact.length ? [...compact, ...registers.filter(r => r.changed && !compact.includes(r))] : registers.slice(0, 8);
  const visibleRegisters = allRegs ? registers : pinned;
  const stackPointer = registers.find(r => normalizeName(r.name) === "sp")?.value;
  const hasBytes = instructions.some(ins => !!ins.bytes);
  const outputBytes = new TextEncoder().encode(stdout).byteLength;

  useEffect(() => {
    if (document.activeElement === document.body) deskRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const root = disasmRef.current;
    const item = root?.querySelector<HTMLElement>('[aria-current="step"]');
    if (!root || !item) return;
    const outer = root.getBoundingClientRect(), inner = item.getBoundingClientRect();
    if (inner.top < outer.top) root.scrollTop += inner.top - outer.top;
    else if (inner.bottom > outer.bottom) root.scrollTop += inner.bottom - outer.bottom;
  }, [actualPc]);
  useEffect(() => {
    if (terminalRef.current) terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
  }, [stdout]);

  function handleKey(event: KeyboardEvent<HTMLElement>) {
    if (busy || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.repeat) return;
    const origin = event.target;
    if (origin instanceof HTMLElement && (origin.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(origin.tagName))) return;
    const op = operations.find(op => op.shortcut.toLowerCase() === event.key.toLowerCase());
    if (op && (status !== "exited" || op.action === "restart")) {
      event.preventDefault();
      onAction(op.action);
    }
  }

  return (
    <section ref={deskRef} className="dbg" tabIndex={0} lang="en" aria-label="Debugger. S to step, C to continue, R to restart." onKeyDown={handleKey}>
      <div className="dbg-head">
        <div className="dbg-target"><span className="dbg-terminal-icon"><Icon name="terminal" /></span><strong>{target.startsWith("./") ? target : "./" + target}</strong><span className="dbg-arch">ELF64 <span>/</span> AARCH64</span></div>
        {modeLabel && <span className="dbg-mode">{modeLabel}</span>}
      </div>

      <div className="dbg-status" role="status" aria-live="polite" aria-atomic="true">
        <span className="dbg-status-pill" data-state={status} title={reason || undefined}><i />{busy ? "BUSY" : status === "exited" ? "EXITED" : "STOPPED"}</span>
        <span className="dbg-location">{actualPc !== null ? addressText(actualPc) : exitCode !== undefined ? "exit " + exitCode : "exit"}</span>
        {symbolText && <span className="dbg-current-symbol">{symbolText}</span>}
        {reason && <span className="dbg-sr">{reason}</span>}
      </div>

      <div className="dbg-actions-wrap">
        <div className="dbg-actions" role="group" aria-label="Debug controls">
          {operations.map(op => <button key={op.action} type="button" className={"dbg-action dbg-action-" + op.action}
            disabled={busy || (status === "exited" && op.action !== "restart")} aria-keyshortcuts={op.shortcut}
            aria-label={op.name + " (" + op.shortcut + ")"} title={op.name + " (" + op.shortcut + ")"} onClick={() => onAction(op.action)}>
            <Icon name={op.action} />{op.name}
          </button>)}
        </div>
        <span className="dbg-last" title="Last command"><span aria-hidden="true">›</span> {command || "context"}</span>
      </div>

      <div className="dbg-grid">
        <section className="dbg-pane dbg-disasm" aria-label="Disassembly">
          <PaneTitle name="DISASM">{hasBytes && <button type="button" className="dbg-plain" aria-pressed={showBytes} onClick={() => setShowBytes(v => !v)} title="Show instruction bytes">bytes</button>}</PaneTitle>
          <div className="dbg-disasm-info"><span className="dbg-section">.text</span><span>{first && addressText(first.address)}</span></div>
          <div className="dbg-list" ref={disasmRef}>
            {instructions.map((ins, i) => {
              const active = actualPc === ins.address;
              const bp = breakpoints.includes(ins.address);
              const addr = addressText(ins.address);
              return <div key={ins.address} className="dbg-ins" data-here={active || undefined} aria-current={active ? "step" : undefined}>
                <span className="dbg-pc-marker" aria-label={active ? "Current instruction" : undefined}>{active ? "▶" : ""}</span>
                <button type="button" className="dbg-bp" aria-pressed={bp} data-set={bp || undefined} disabled={busy}
                  aria-label={(bp ? "Remove" : "Set") + " breakpoint at " + addr} title={(bp ? "Remove" : "Set") + " breakpoint at " + addr}
                  onClick={() => onToggleBreakpoint(ins.address)}><i />{addr}</button>
                <span className="dbg-instruction" title={ins.note}><strong data-syscall={ins.mnemonic.toLowerCase() === "svc" || undefined}>{ins.mnemonic}</strong><code><Operands text={ins.operands} /></code></span>
                {showBytes && ins.bytes && <span className="dbg-machine">{ins.bytes}</span>}
                {i === 0 && ins.symbol && <span className="dbg-sr">{ins.symbol}</span>}
              </div>;
            })}
          </div>
          <div className="dbg-ins-foot"><span title="Breakpoints"><i className="dbg-legend-bp" />bp <b>{breakpoints.length}</b></span>{offset !== null && <span className="dbg-offset">.text+0x{offset.toString(16)}</span>}</div>
        </section>

        <section className="dbg-pane dbg-regs" aria-label="Registers">
          <PaneTitle name="REGISTERS">{registers.length > pinned.length && <button type="button" className="dbg-plain" aria-expanded={allRegs} onClick={() => setAllRegs(v => !v)}>{allRegs ? "less" : "all " + registers.length}</button>}</PaneTitle>
          <div className="dbg-register-list" aria-label="Current registers">
            {!visibleRegisters.length && <p className="dbg-empty" aria-label="No registers">—</p>}
            {visibleRegisters.map(reg => <div key={reg.name} className="dbg-reg" data-changed={reg.changed || undefined}>
              <span className="dbg-change" title={reg.changed ? "Changed" : undefined}>{reg.changed && <><span aria-hidden="true">*</span><span className="dbg-sr">Changed</span></>}</span>
              <b>{reg.name}</b><code>{reg.value}</code>{reg.annotation && (normalizeName(reg.name) === "x1" ? <PointerPeek key={reg.value} annotation={reg.annotation}/> : <small>{reg.annotation}</small>)}
            </div>)}
          </div>
        </section>

        <section className="dbg-pane dbg-stdout" aria-label="Output">
          <PaneTitle name="STDOUT"><span className="dbg-meta">fd 1 <i>·</i> {outputBytes} B</span></PaneTitle>
          <div className="dbg-console">{stdout ? <pre ref={terminalRef}>{stdout}</pre> : <span className="dbg-cursor" role="img" aria-label="No output" />}</div>
        </section>

        <section className="dbg-pane dbg-stack" aria-label="Stack">
          <PaneTitle name="STACK"><span className="dbg-meta" title={stackNote}>{stack.length} × 8 B</span></PaneTitle>
          <div className="dbg-stack-list">
            {!stack.length && <p className="dbg-empty" aria-label="No stack">—</p>}
            {stack.map(row => <div key={row.address} className="dbg-stack-row">
              <code className="dbg-stack-address">{row.address}</code><code>{row.value}</code>{sameAddress(row.address, stackPointer) ? <b>← sp</b> : row.annotation ? <small>{row.annotation}</small> : null}
            </div>)}
          </div>
        </section>
      </div>
    </section>
  );
}
