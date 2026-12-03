// The operation card (design-preview/menu-action-progress.html): one place a working-copy action reports what it
// is doing (its title, the svn command, the time) and then its result, in the same spot so nothing jumps.
import { ReactNode, useEffect, useState } from "react";

export type OperationState = "running" | "done" | "failed" | "warn";

export interface OperationStep {
  label: string;
  state: "done" | "now" | "next";
}

export interface Operation {
  state: OperationState;
  title: string;
  /** The svn command while running; a short fact line (revisions, sizes) afterwards. */
  command?: ReactNode;
  detail?: ReactNode;
  steps?: OperationStep[];
  startedAt: number;
  endedAt?: number;
  /** Buttons on the right of a finished card, before Done. */
  actions?: ReactNode;
}

/** m:ss since `from`, ticking while running. */
export function elapsed(from: number, to = Date.now()) {
  const s = Math.max(0, Math.round((to - from) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function useTick(active: boolean) {
  const [, setNow] = useState(0);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
}

const GLYPH: Record<Exclude<OperationState, "running">, string> = { done: "✓", failed: "✕", warn: "!" };

export function OperationCard({ op, onDismiss }: { op: Operation; onDismiss?: () => void }) {
  const running = op.state === "running";
  useTick(running);
  return (
    <div className={`op ${op.state}${op.command ? "" : " no-cmd"}`} role="status" aria-live="polite">
      <span className="glyph">{op.state === "running" ? <span className="spinner" /> : GLYPH[op.state]}</span>
      <span className="t">{op.title}</span>
      <span className="side">
        {running ? elapsed(op.startedAt) : <>{op.actions}{onDismiss && <button className="btn sm" onClick={onDismiss}>Done</button>}</>}
      </span>
      {op.command && <span className="cmd selectable" title={typeof op.command === "string" ? op.command : undefined}>{op.command}</span>}
      {op.detail && <span className="op-detail selectable">{op.detail}</span>}
      {op.steps && (
        <span className="op-steps">
          {op.steps.map((s) => <span key={s.label} className={`s-${s.state}`}>{s.state === "now" && <span className="spinner" />}{s.label}</span>)}
        </span>
      )}
    </div>
  );
}

/** Rows that say what the list waits for, instead of “Nothing matches.” while it loads. */
export function WaitingRows({ count = 3 }: { count?: number }) {
  const widths = ["52%", "38%", "46%", "60%", "30%"];
  return (
    <div className="waiting-rows" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="r"><span className="sk" style={{ width: 16 }} /><span className="sk" style={{ width: widths[i % widths.length] }} /></div>
      ))}
    </div>
  );
}
