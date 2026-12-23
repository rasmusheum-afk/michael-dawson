// PAN+'s dial, after the owner's PAN+ artifact (its `knob`): a 270° arc, filled from the centre
// for a two-sided control; drag up or down (⌥ fine), the wheel or the arrows while it has focus
// (⌥ fine), Page Up and Page Down a tenth, Home and End the ends, double-click its default. ⌘ (Ctrl)
// while moving it moves this dial alone, outside Link (the artifact's Alt). A drag is one step when it
// lets go; keys and the wheel make one step 300 ms after the last.
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";

export interface KnobProps {
  readonly label: string;
  /** The bounce it belongs to, shown as the artifact's M, S or B mark. */
  readonly tag?: "M" | "S" | "B";
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  /** Even in ratio rather than in value (distance, the bass anchor). */
  readonly log?: boolean;
  /** Two-sided: the arc fills from the top. */
  readonly bi?: boolean;
  readonly def: number;
  fmt(v: number): string;
  /** The value while it moves, with ⌘ held or not; null when it stops. */
  onPreview(v: number | null, alone: boolean): void;
  onCommit(v: number, alone: boolean): void;
  /** A smaller dial showing its value without its name (the channel chips' level). */
  readonly mini?: boolean;
  /** Words added to its name for screen readers, such as ", automated". */
  readonly note?: string;
  /** Its name for screen readers when the label alone is shared with another dial (the
   *  Maximizer's Lift and Squeeze each have an Amount and a Threshold). */
  readonly name?: string;
  /** A double-click: back to the default as a step of its own, which the window names (the
   *  Maximizer's "reset Ceiling", as on its graph). Without it a double-click commits the default. */
  onReset?(): void;
  /** Automation's ring and A-click (a pan or a fader with a lane). */
  readonly className?: string;
  onPointerDownCapture?(e: RPointerEvent<HTMLElement>): void;
  readonly testId?: string;
  /** A dial of a few positions (the High-End Tamer artifact's Sensitivity): 110 px of drag cover
   *  its travel. */
  readonly notches?: boolean;
  /** ⇧ is fine too (the owner's Smart-Rider description). */
  readonly shiftFine?: boolean;
  /** What it does, in a sentence: read out after its name and shown by H. */
  readonly tip?: string;
  /** Inert: there is nothing for it to act on. */
  readonly disabled?: boolean;
  /** Words under the value, such as "custom". */
  readonly mark?: string;
}

const TAGS = { M: "mono", S: "stereo", B: "binaural" } as const;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** The artifact's arcPath: an arc of radius r around (24, 24) from a0 to a1 degrees. */
function arcPath(a0: number, a1: number, r: number): string {
  const p = (a: number) => [24 + r * Math.cos((a * Math.PI) / 180), 24 + r * Math.sin((a * Math.PI) / 180)] as const;
  const [x0, y0] = p(a0);
  const [x1, y1] = p(a1);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

export function PanKnob(p: KnobProps) {
  const [live, setLive] = useState<number | null>(null);
  // Where a move started: it is one step when it ends somewhere else.
  const drag = useRef<{ y: number; u: number; alone: boolean; from: number; moved: boolean } | null>(null);
  const pending = useRef<{ v: number; alone: boolean; from: number } | null>(null);
  const timer = useRef<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const norm = (v: number) => (p.log ? Math.log(v / p.min) / Math.log(p.max / p.min) : (v - p.min) / (p.max - p.min));
  const den = (u: number) => {
    let v = p.log ? p.min * Math.pow(p.max / p.min, u) : p.min + u * (p.max - p.min);
    if (p.step) v = Math.round(v / p.step) * p.step;
    return clamp(v, p.min, p.max);
  };
  // The High-End Tamer artifact's minStep: the arrows and the wheel (⌥ finer too) move a stepped
  // dial by at least one step, so a fine move never rounds back to where it was.
  const minStep = p.step ? p.step / (p.max - p.min) : 0;
  const fine = (e: { readonly altKey: boolean; readonly shiftKey: boolean }) => e.altKey || (p.shiftFine === true && e.shiftKey);
  const travel = p.notches ? 110 : 180;
  const v = live ?? p.value;
  const u = clamp(norm(v), 0, 1);
  const a = 135 + 270 * u;
  const c = p.bi ? 270 : 135;
  const show = (x: number, alone: boolean) => {
    setLive(x);
    p.onPreview(x, alone);
  };
  const commit = (x: number, alone: boolean, from: number) => {
    setLive(null);
    p.onPreview(null, alone);
    if (x !== from) p.onCommit(x, alone);
  };
  const flush = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    const q = pending.current;
    pending.current = null;
    if (q) commit(q.v, q.alone, q.from);
  };
  // Keys and the wheel: heard at once, one step 300 ms after the last.
  const soon = (x: number, alone: boolean) => {
    show(x, alone);
    pending.current = { v: x, alone, from: pending.current?.from ?? p.value };
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 300);
  };
  useEffect(() => () => flush(), []); // eslint-disable-line react-hooks/exhaustive-deps
  // The wheel moves the dial only while it has focus, and then the page does not scroll (a
  // listener that is not passive, which React's onWheel is).
  const wheel = useRef<(e: WheelEvent) => void>(() => {});
  wheel.current = (e) => {
    if (p.disabled || document.activeElement !== root.current) return;
    e.preventDefault();
    soon(den(clamp(u - Math.sign(e.deltaY) * Math.max(fine(e) ? 0.005 : 0.02, minStep), 0, 1)), e.metaKey || e.ctrlKey);
  };
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const on = (e: WheelEvent) => wheel.current(e);
    el.addEventListener("wheel", on, { passive: false });
    return () => el.removeEventListener("wheel", on);
  }, []);
  const words = `${p.name ?? p.label}${p.tag ? ` (${TAGS[p.tag]})` : ""}${p.note ?? ""}`;
  return (
    <div
      ref={root}
      className={`md-pp-knob${p.mini ? " md-pp-mini" : ""}${p.className ?? ""}`}
      role="slider"
      tabIndex={0}
      aria-label={words}
      aria-valuemin={p.min}
      aria-valuemax={p.max}
      aria-valuenow={Number(v.toFixed(3))}
      aria-valuetext={`${p.fmt(v)} ${p.label}${p.mark ? `, ${p.mark}` : ""}`}
      title={p.mini ? `${p.label}: ${p.fmt(v)}` : undefined}
      data-testid={p.testId}
      aria-disabled={p.disabled || undefined}
      aria-description={p.tip}
      onPointerDownCapture={p.onPointerDownCapture}
      onPointerDown={(e) => {
        if (e.button !== 0 || p.disabled) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.focus({ preventScroll: true });
        flush();
        drag.current = { y: e.clientY, u, alone: e.metaKey || e.ctrlKey, from: p.value, moved: false };
        e.preventDefault();
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        d.alone = e.metaKey || e.ctrlKey;
        d.moved = true;
        show(den(clamp(d.u + (d.y - e.clientY) / (fine(e) ? 600 : travel), 0, 1)), d.alone);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        // Where the pointer lets go, not the last move's value (which may not be drawn yet).
        if (d) commit(d.moved ? den(clamp(d.u + (d.y - e.clientY) / (fine(e) ? 600 : travel), 0, 1)) : v, d.alone, d.from);
      }}
      onPointerCancel={() => {
        const d = drag.current;
        drag.current = null;
        if (d) commit(v, d.alone, d.from);
      }}
      onDoubleClick={() => {
        if (p.disabled) return;
        if (!p.onReset) {
          commit(p.def, false, p.value);
          return;
        }
        flush();
        p.onReset();
      }}
      onBlur={flush}
      onKeyDown={(e) => {
        if (p.disabled) return;
        const s = Math.max(fine(e) ? 0.005 : 0.02, minStep);
        let x = u;
        if (e.key === "ArrowUp" || e.key === "ArrowRight") x += s;
        else if (e.key === "ArrowDown" || e.key === "ArrowLeft") x -= s;
        else if (e.key === "PageUp") x += Math.max(0.1, minStep);
        else if (e.key === "PageDown") x -= Math.max(0.1, minStep);
        else if (e.key === "Home") x = 0;
        else if (e.key === "End") x = 1;
        else return;
        e.preventDefault();
        e.stopPropagation();
        soon(den(clamp(x, 0, 1)), e.metaKey || e.ctrlKey);
      }}
    >
      <svg viewBox="0 0 48 48" aria-hidden="true">
        <path className="md-pp-tr" d={arcPath(135, 405, 18)} />
        {Math.abs(a - c) >= 0.6 && <path className="md-pp-va" d={arcPath(Math.min(a, c), Math.max(a, c), 18)} />}
        <circle className="md-pp-dot" r={2.4} cx={(24 + 18 * Math.cos((a * Math.PI) / 180)).toFixed(2)} cy={(24 + 18 * Math.sin((a * Math.PI) / 180)).toFixed(2)} />
      </svg>
      <div className="md-pp-kv" aria-hidden="true">{p.fmt(v)}{p.mark ? <em>{p.mark}</em> : null}</div>
      {!p.mini && (
        <div className="md-pp-kl" aria-hidden="true">
          {p.label}
          {/* The bounce a dial belongs to is in its name for screen readers; the letter squares
              read as Solo or Bypass and are gone (owner's list, 2026-12-20). */}
        </div>
      )}
    </div>
  );
}
