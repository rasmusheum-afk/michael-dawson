// The tempo lane (owner's notes, 2026-12-10). Slim, a thin line of the tempo across the song.
// Open, the tempo in bpm (y) over time (x) as a continuous curve, with a reading in bpm wherever
// the pointer points; the nodes K and ⌘K set, each a diamond on the curve; and along the bottom
// the beat ticks a beat is dragged by (draft p. 25): its neighbours follow, ⇧ moves every later
// beat with it, ⌥ this beat only. A doubtful beat carries an amber "?"; a hand-moved beat a dot.
import { useEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { barOfBeat, beatTime, moveBeat, nodesOf, posName, removeTempoNode, setTempoNode, tempoCurve, type Project, type TempoNode } from "@md/project";
import { EDGE_PX } from "../zones.ts";
import { gridLines, TICKS_H, tAt, xOf, type DeckView } from "../geometry.ts";
import { alpha, readPalette } from "../paint.ts";
import { act, focusLaneName, laneColour, localXY, niceTicks, secs, useLaneCanvas, type LaneBodyProps } from "./common.ts";

const TOP = 6;

/** The curve's samples across the view (every 2 px) and the bpm range the axis shows. */
function curveOf(p: Project, v: DeckView, width: number): { pts: [number, number][]; lo: number; hi: number } {
  const pts: [number, number][] = [];
  for (let x = 0; x <= width + 2; x += 2) {
    const t = tAt(p, v, x);
    if (t < 0) continue;
    pts.push([x, tempoCurve(p, t)]);
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (const [, b] of pts) {
    if (b < lo) lo = b;
    if (b > hi) hi = b;
  }
  if (!Number.isFinite(lo)) lo = hi = 100;
  // A flat tempo still gets an axis: at least 6 bpm tall, with room above and below the curve.
  const mid = (lo + hi) / 2;
  const half = Math.max(3, (hi - lo) / 2) * 1.3;
  return { pts, lo: mid - half, hi: mid + half };
}

/** The bpm a person reads: one decimal. */
const bpmText = (b: number): string => `${(Math.round(b * 10) / 10).toFixed(1)} bpm`;

/** Where a time is on the grid, as a person reads it: "5.3" on a beat, "5.3+" past it. */
function whereText(p: Project, t: number): string {
  const lines = gridLines(p, 1, Math.max(0, t - p.rate * 4), t);
  const last = lines.filter((l) => l.kind !== "sub").pop();
  if (!last) return "";
  return `${last.bar < 1 ? (last.bar < 0 ? `−${-last.bar}` : "0") : last.bar}.${last.beat}${t - last.t > p.rate * 0.01 ? "+" : ""}`;
}

interface Drag {
  readonly kind: "tick" | "node";
  readonly x: number;
  readonly origin: Project;
  readonly index: number;
  readonly node?: TempoNode;
  moved: boolean;
  label: string;
  edit: ((q: Project) => ReturnType<typeof moveBeat>) | null;
}

export function TempoLane(props: LaneBodyProps) {
  const { project: p, view: v, row, width } = props;
  const h = row.h;
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<Drag | null>(null);
  /** After a node goes by key, the next one (by its position) takes the focus, or the lane's name:
   *  the keys stay on the lane, and Delete never reaches the clips. */
  const refocus = useRef<number | null>(null);
  useEffect(() => {
    const pos = refocus.current;
    if (pos === null) return;
    refocus.current = null;
    const el = ref.current?.parentElement?.querySelector<HTMLElement>(`[data-pos="${pos}"]`);
    if (el) el.focus();
    else focusLaneName("tempo");
  });
  const bottom = h - TICKS_H - 4;
  const curve = row.open ? curveOf(p, v, width) : null;
  const yOf = (b: number): number => (curve ? bottom - ((b - curve.lo) / (curve.hi - curve.lo)) * (bottom - TOP) : 0);
  const t1 = v.t0 + (width / v.pps) * p.rate;

  const ref = useLaneCanvas(width, h, (g, el) => {
    const c = readPalette(el);
    const col = laneColour(el, "tempo");
    if (!row.open) {
      // Slim: the tempo across the view as a thin line, scaled to the lane, with the doubts.
      const pts: [number, number][] = [];
      for (let x = 0; x <= width + 3; x += 3) {
        const t = tAt(p, v, x);
        if (t >= 0) pts.push([x, tempoCurve(p, t)]);
      }
      const lo = Math.min(...pts.map((q) => q[1]));
      const hi = Math.max(...pts.map((q) => q[1]));
      const span = Math.max(4, hi - lo);
      const mid = (lo + hi) / 2;
      const y = (b: number) => h / 2 - ((b - mid) / span) * (h - 6);
      g.strokeStyle = col;
      g.lineWidth = 1.25;
      g.beginPath();
      pts.forEach(([x, b], i) => (i ? g.lineTo(x, y(b)) : g.moveTo(x, y(b))));
      g.stroke();
      g.fillStyle = c.amber;
      for (const k of p.grid.doubt) {
        const x = xOf(p, v, beatTime(p, k));
        if (x >= 0 && x <= width) g.fillRect(Math.round(x), 2, 2, h - 4);
      }
      g.fillStyle = col;
      for (const n of nodesOf(p)) {
        const x = xOf(p, v, n.at);
        if (x < -4 || x > width + 4) continue;
        g.beginPath();
        g.moveTo(x, h / 2 - 4);
        g.lineTo(x + 4, h / 2);
        g.lineTo(x, h / 2 + 4);
        g.lineTo(x - 4, h / 2);
        g.closePath();
        g.fill();
      }
      return;
    }
    const cv = curve!;
    // The axis: round bpm values, their lines under the curve and their numbers at the left, over
    // it on a patch of the background, so a curve passing by never crosses out a number.
    const ticks = niceTicks(cv.lo, cv.hi, 4).map((b) => ({ b, y: Math.round(yOf(b)) + 0.5 })).filter((t) => t.y >= TOP && t.y <= bottom);
    for (const t of ticks) {
      g.fillStyle = alpha(c.text, 0.08);
      g.fillRect(0, t.y, width, 1);
    }
    // The curve, with a soft fill under it.
    g.beginPath();
    cv.pts.forEach(([x, b], i) => (i ? g.lineTo(x, yOf(b)) : g.moveTo(x, yOf(b))));
    g.strokeStyle = col;
    g.lineWidth = 1.75;
    g.stroke();
    if (cv.pts.length > 1) {
      g.lineTo(cv.pts[cv.pts.length - 1]![0], bottom);
      g.lineTo(cv.pts[0]![0], bottom);
      g.closePath();
      g.fillStyle = alpha(col, 0.12);
      g.fill();
    }
    g.font = "9.5px ui-monospace, 'DM Mono', monospace";
    g.textBaseline = "middle";
    for (const t of ticks) {
      const s = String(t.b);
      g.fillStyle = alpha(c.bg, 0.8);
      g.fillRect(2, t.y - 11, g.measureText(s).width + 4, 10);
      g.fillStyle = c.text3;
      g.fillText(s, 4, t.y - 6);
    }
    // The beat ticks along the bottom (p. 25).
    const doubt = new Set(p.grid.doubt);
    const pins = new Set(p.grid.pins);
    g.fillStyle = alpha(c.text, 0.06);
    g.fillRect(0, h - TICKS_H, width, TICKS_H);
    for (const l of gridLines(p, v.pps, v.t0, t1)) {
      if (l.kind === "sub") continue;
      const x = Math.round(xOf(p, v, l.t)) + 0.5;
      const bad = doubt.has(l.index);
      g.fillStyle = bad ? c.amber : alpha(c.text, l.kind === "bar" ? 0.7 : 0.45);
      g.fillRect(x, h - (l.kind === "bar" ? 13 : 9), bad ? 2 : 1, l.kind === "bar" ? 12 : 8);
      if (bad) {
        g.font = "bold 11px ui-monospace, 'DM Mono', monospace";
        g.fillText("?", x + 4, h - 8);
      }
      if (pins.has(l.index)) {
        g.beginPath();
        g.arc(x, h - TICKS_H + 1, 3, 0, Math.PI * 2);
        g.fillStyle = c.bg;
        g.fill();
        g.strokeStyle = c.text;
        g.lineWidth = 1;
        g.stroke();
      }
    }
    // The reading under the pointer: a hairline and a dot on the curve.
    if (hover && hover.y < h - TICKS_H) {
      const t = tAt(p, v, hover.x);
      if (t >= 0) {
        const y = yOf(tempoCurve(p, t));
        g.fillStyle = alpha(c.text, 0.35);
        g.fillRect(Math.round(hover.x), TOP, 1, bottom - TOP);
        g.beginPath();
        g.arc(hover.x, y, 3.5, 0, Math.PI * 2);
        g.fillStyle = col;
        g.fill();
      }
    }
  }, [p, v.t0, v.pps, row.open, hover]);

  /** The beat whose tick is within reach of x, or null. */
  function tickAt(x: number): number | null {
    for (const l of gridLines(p, v.pps, Math.max(0, tAt(p, v, x - 40)), tAt(p, v, x + 40))) {
      if (l.kind !== "sub" && Math.abs(xOf(p, v, l.t) - x) <= EDGE_PX) return l.index;
    }
    return null;
  }

  function onDown(e: RPointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || !row.open) return;
    const { x, y } = localXY(e);
    if (y < h - TICKS_H) return;
    const k = tickAt(x);
    if (k === null) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { kind: "tick", x, origin: p, index: k, moved: false, label: "", edit: null };
  }

  function onMove(e: RPointerEvent<HTMLDivElement>) {
    const { x, y } = localXY(e);
    const d = drag.current;
    if (!d) {
      if (!row.open) return;
      setHover({ x, y });
      if (y >= h - TICKS_H) props.onHint(tickAt(x) !== null ? "Drag the beat's tick to move it; its neighbours follow. ⇧ moves every later beat, ⌥ only this one." : "The beat ticks: drag one to correct its beat.");
      else {
        const t = tAt(p, v, x);
        props.onHint(t >= 0 ? `Tempo ${bpmText(tempoCurve(p, t))} at ${whereText(p, t)}. Highlight a hit in a clip and press K to pin a beat to it; ⌘K for a subdivision.` : null);
      }
      return;
    }
    if (!d.moved && Math.abs(x - d.x) < 3) return;
    d.moved = true;
    const o = d.origin;
    const dt = Math.round(((x - d.x) / v.pps) * o.rate);
    if (d.kind === "tick") {
      const from = beatTime(o, d.index);
      const how = e.shiftKey ? "later" : e.altKey ? "only" : "follow";
      const bb = barOfBeat(o, d.index);
      d.label = `Move beat ${bb.bar}.${bb.beat}`;
      const at = Math.round(from + dt);
      const idx = d.index;
      d.edit = (q) => moveBeat(q, idx, at, how);
      const r = d.edit(o);
      if (r.ok) {
        props.onDraft(r.project);
        const by = ((beatTime(r.project, d.index) - from) / o.rate) * 1000;
        props.onHint(`${d.label} · ${by >= 0 ? "+" : "−"}${Math.abs(Math.round(by))} ms${how === "later" ? " · every later beat" : how === "only" ? " · this beat only" : ""}`);
      } else props.onHint(r.reason);
    } else if (d.node) {
      const n = d.node;
      const at = Math.max(0, n.at + dt);
      d.label = `Move tempo node · ${posName(o, n.pos)}`;
      d.edit = (q) => setTempoNode(q, n.pos, at);
      const r = d.edit(o);
      if (r.ok) {
        props.onDraft(r.project);
        props.onHint(`${d.label} · ${dt >= 0 ? "+" : "−"}${Math.abs(Math.round((dt / o.rate) * 1000))} ms`);
      } else props.onHint(r.reason);
    }
  }

  function onUp() {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    props.onDraft(null);
    if (d.moved && d.edit) {
      const why = props.onEdit(d.label, d.edit);
      if (why) props.onSay(why, true);
    }
    props.onHint(null);
  }

  function nodeDown(e: RPointerEvent<HTMLButtonElement>, n: TempoNode) {
    if (e.button !== 0) return;
    e.stopPropagation();
    const box = e.currentTarget.parentElement!;
    box.setPointerCapture(e.pointerId);
    drag.current = { kind: "node", x: e.clientX - box.getBoundingClientRect().left, origin: p, index: -1, node: n, moved: false, label: "", edit: null };
  }

  function nodeKey(e: RKeyboardEvent<HTMLButtonElement>, n: TempoNode) {
    const name = posName(p, n.pos);
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      e.stopPropagation();
      const all = nodesOf(p);
      const i = all.findIndex((x) => x.pos === n.pos);
      if (!act(props, `Remove tempo node · ${name}`, (q) => removeTempoNode(q, n.pos), `The tempo node at ${name} is gone; the grid between its neighbours stretches as they say. ⌘Z undoes.`)) return;
      refocus.current = (all[i + 1] ?? all[i - 1])?.pos ?? Number.NaN;
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
      const by = Math.round(((e.altKey ? 1 : 5) / 1000) * p.rate) * (e.key === "ArrowRight" ? 1 : -1);
      act(props, `Move tempo node · ${name}`, (q) => setTempoNode(q, n.pos, Math.max(0, n.at + by)));
    }
  }

  const nodes = nodesOf(p);
  const readT = hover && hover.y < h - TICKS_H ? tAt(p, v, hover.x) : -1;
  return (
    <div
      data-testid="tempo-lane-body"
      style={{ position: "absolute", inset: 0, touchAction: "none" }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onPointerLeave={() => {
        if (drag.current) return;
        setHover(null);
        props.onHint(null);
      }}
    >
      <canvas ref={ref} aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", display: "block", pointerEvents: "none" }} />
      {row.open && readT >= 0 && (
        <div data-testid="tempo-reading" role="status" style={{ position: "absolute", left: Math.min(hover!.x + 8, width - 128), top: 4, padding: "1px 6px", borderRadius: 4, background: "color-mix(in srgb, var(--md-bg) 82%, transparent)", border: "1px solid var(--md-orange)", font: "calc(10.5px * var(--md-type, 1)) var(--md-mono)", color: "var(--md-text)", pointerEvents: "none", whiteSpace: "nowrap" }}>
          {bpmText(tempoCurve(p, readT))} · {whereText(p, readT)}
        </div>
      )}
      {row.open && nodes.map((n) => {
        const x = xOf(p, v, n.at);
        if (x < -6 || x > width + 6) return null;
        const bpm = tempoCurve(p, n.at);
        const y = yOf(bpm);
        const name = posName(p, n.pos);
        return (
          <button
            key={n.pos}
            data-pos={n.pos}
            className="md-lane-node"
            data-testid={`tempo-node-${name}`}
            aria-label={`Tempo node: ${name} falls at ${secs(n.at, p.rate)}, ${bpmText(bpm)}. Delete takes it away; ← → move it by 5 ms, ⌥ by 1 ms.`}
            title={`${name} · ${bpmText(bpm)}`}
            aria-keyshortcuts="Delete ArrowLeft ArrowRight"
            onPointerDown={(e) => nodeDown(e, n)}
            onKeyDown={(e) => nodeKey(e, n)}
            style={{ position: "absolute", left: x - 6, top: y - 6, width: 12, height: 12, padding: 0, transform: "rotate(45deg)", background: "var(--md-orange)", border: "1.5px solid var(--md-bg)", borderRadius: 2, cursor: "ew-resize" }}
          />
        );
      })}
    </div>
  );
}

/** What the slim lane says for screen readers and its header: the tempo at the playhead. */
export function tempoSummary(p: Project, at: number): string {
  return bpmText(tempoCurve(p, Math.max(0, at)));
}
