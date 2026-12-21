// The swing lane (owner's notes, 2026-12-10): like the tempo lane, swing as a continuous curve
// over time; the area shows only the stretch that describes swing, with a line for straight and
// a line for swung (a triplet feel) and a little room above and below, in place of percentages.
// The pointer still reads the swing in %. Grid to beat (⌥K) draws most of the curve; a node sets
// it by hand: click to add one (on the middle of the beat; ⌘ frees it), drag it (⌥ fine-tunes),
// double-click or Delete takes it away, ↑ ↓ change it and ← → move it a beat.
import { useEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { beatAt, beatTime, barAndBeat, barName, removeSwingNode, setSwingNode, SWING_MAX, SWING_MIN, swingCurve, swingNodesOf, type Edit, type Project, type SwingNode } from "@md/project";
import { scrollPx, tAt, xOf, type DeckView } from "../geometry.ts";
import { alpha, readPalette } from "../paint.ts";
import { act, focusLaneName, laneColour, localXY, secs, useLaneCanvas, type LaneBodyProps } from "./common.ts";

/** Straight eighths, and swung ones: the second eighth two thirds of the way through the beat. */
export const STRAIGHT = 0.5;
export const SWUNG = 2 / 3;
const TOP = 6;
/** How near (px) a node comes to the straight or swung line before the magnet holds it there. */
const LINE_MAGNET_PX = 4;

/** The swing range the open lane shows: straight and swung with room to spare, more when the
 *  curve goes past swung. */
function rangeOf(p: Project, v: DeckView, width: number): { lo: number; hi: number; pts: [number, number][] } {
  const pts: [number, number][] = [];
  for (let x = 0; x <= width + 2; x += 2) {
    const t = tAt(p, v, x);
    if (t >= 0) pts.push([x, swingCurve(p, t)]);
  }
  const top = Math.max(SWUNG, ...pts.map((q) => q[1]));
  return { lo: 0.46, hi: Math.min(SWING_MAX + 0.02, Math.max(0.7, top + 0.02)), pts };
}

const pct = (s: number): string => `${(Math.round(s * 1000) / 10).toFixed(1)} %`;

function at(p: Project, t: number): string {
  const { bar, beat, past } = barAndBeat(p, t);
  return `${barName(bar)}.${beat}${past ? "+" : ""}`;
}

/** The middle of the beat under t: where a node sets that beat's swing exactly. */
function beatMiddle(p: Project, t: number): number {
  return Math.max(0, Math.round(beatTime(p, Math.floor(beatAt(p, t)) + 0.5)));
}

interface Drag {
  readonly x: number;
  readonly y: number;
  readonly origin: Project;
  /** The node held, or null for a click on the lane that adds one. */
  readonly index: number | null;
  readonly node: SwingNode | null;
  moved: boolean;
  label: string;
  edit: ((q: Project) => Edit) | null;
}

export function SwingLane(props: LaneBodyProps) {
  const { project: p, view: v, row, width } = props;
  const h = row.h;
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<Drag | null>(null);
  /** The node the keys moved or the one after a removed node, by its sample, and the project the
   *  keys changed: it takes the focus once the change is drawn, so the keys stay on the lane
   *  (Delete never reaches the clips). */
  const refocus = useRef<{ at: number; from: Project } | null>(null);
  useEffect(() => {
    const r = refocus.current;
    if (r === null) return;
    const el = ref.current?.parentElement?.querySelector<HTMLElement>(`[data-at="${r.at}"]`);
    // An effect still pending from an earlier draw (the pointer's reading, say) runs before the
    // change is drawn when a key lands between them, as it often does on a busy machine: a moved
    // node is not there yet, so this waits for the project the keys made (the bug scan of
    // revision 8 found the focus thrown to the lane's name).
    if (!el && r.from === p) return;
    refocus.current = null;
    if (el) el.focus();
    else focusLaneName("swing");
  });
  const bottom = h - 6;
  const r = row.open ? rangeOf(p, v, width) : null;
  const yOf = (s: number): number => (r ? bottom - ((s - r.lo) / (r.hi - r.lo)) * (bottom - TOP) : 0);
  const sOf = (y: number): number => (r ? r.lo + ((bottom - y) / (bottom - TOP)) * (r.hi - r.lo) : STRAIGHT);

  const ref = useLaneCanvas(width, h, (g, el) => {
    const c = readPalette(el);
    const col = laneColour(el, "swing");
    if (!row.open) {
      // Slim: the swing across the view, straight at the bottom of the lane.
      const y = (s: number) => h - 3 - ((s - STRAIGHT) / (0.72 - STRAIGHT)) * (h - 6);
      g.fillStyle = alpha(c.text, 0.12);
      g.fillRect(0, Math.round(y(STRAIGHT)), width, 1);
      g.strokeStyle = col;
      g.lineWidth = 1.25;
      g.beginPath();
      let first = true;
      for (let x = 0; x <= width + 3; x += 3) {
        const t = tAt(p, v, x);
        if (t < 0) continue;
        const yy = y(swingCurve(p, t));
        if (first) g.moveTo(x, yy);
        else g.lineTo(x, yy);
        first = false;
      }
      g.stroke();
      return;
    }
    const rr = r!;
    // The two lines that say what the curve means, named at the left.
    g.font = "9.5px ui-monospace, 'DM Mono', monospace";
    g.textBaseline = "middle";
    for (const s of [STRAIGHT, SWUNG]) {
      const y = Math.round(yOf(s)) + 0.5;
      g.strokeStyle = alpha(c.text, 0.32);
      g.lineWidth = 1;
      g.setLineDash([4, 4]);
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(width, y);
      g.stroke();
      g.setLineDash([]);
    }
    // The curve, filled down to straight.
    const ys = yOf(STRAIGHT);
    g.beginPath();
    rr.pts.forEach(([x, s], i) => (i ? g.lineTo(x, yOf(s)) : g.moveTo(x, yOf(s))));
    g.strokeStyle = col;
    g.lineWidth = 1.75;
    g.stroke();
    if (rr.pts.length > 1) {
      g.lineTo(rr.pts[rr.pts.length - 1]![0], ys);
      g.lineTo(rr.pts[0]![0], ys);
      g.closePath();
      g.fillStyle = alpha(col, 0.12);
      g.fill();
    }
    // The two lines' names, on a patch of the ground so the curve never hides them.
    for (const [s, name] of [[STRAIGHT, "straight"], [SWUNG, "swung"]] as const) {
      const y = Math.round(yOf(s)) + 0.5;
      const w = g.measureText(name).width + 8;
      g.fillStyle = alpha(c.bg, 0.85);
      g.fillRect(2, y - 7, w, 13);
      g.fillStyle = c.text2;
      g.fillText(name, 6, y);
    }
    if (hover) {
      const t = tAt(p, v, hover.x);
      if (t >= 0) {
        g.fillStyle = alpha(c.text, 0.35);
        g.fillRect(Math.round(hover.x), TOP, 1, bottom - TOP);
        g.beginPath();
        g.arc(hover.x, yOf(swingCurve(p, t)), 3.5, 0, Math.PI * 2);
        g.fillStyle = col;
        g.fill();
      }
    }
  }, [p, v.t0, v.pps, row.open, hover]);

  /** A swing from y: held on the straight or swung line when near it unless ⌘ frees it. */
  function swingFrom(y: number, free: boolean): number {
    if (!free) for (const s of [STRAIGHT, SWUNG]) if (Math.abs(yOf(s) - y) <= LINE_MAGNET_PX) return s;
    return Math.min(SWING_MAX, Math.max(SWING_MIN, Math.round(sOf(y) * 1000) / 1000));
  }

  function onDown(e: RPointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || !row.open) return;
    const { x, y } = localXY(e);
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x, y, origin: p, index: null, node: null, moved: false, label: "", edit: null };
  }

  function onMove(e: RPointerEvent<HTMLDivElement>) {
    const { x, y } = localXY(e);
    const d = drag.current;
    if (!d) {
      if (!row.open) return;
      setHover({ x, y });
      const t = tAt(p, v, x);
      props.onHint(t >= 0 ? `Swing ${pct(swingCurve(p, t))} at ${at(p, t)}. Click to put a node here; drag a node to move it (⌥ fine), double-click it to take it away.` : null);
      return;
    }
    if (!d.moved && Math.abs(x - d.x) < 3 && Math.abs(y - d.y) < 3) return;
    // A node is held by the lane once it moves, so a double-click on it still reaches it.
    if (!d.moved && d.index !== null) e.currentTarget.setPointerCapture(e.pointerId);
    d.moved = true;
    if (d.index === null || !d.node) return;
    const o = d.origin;
    const free = e.metaKey || e.ctrlKey;
    const n = d.node;
    const raw = n.at + Math.round(((x - d.x) / v.pps) * o.rate);
    const t = free ? Math.max(0, raw) : beatMiddle(o, raw);
    // ⌥ fine-tunes: the value moves a quarter as far as the pointer.
    const yy = e.altKey ? yOf(n.swing) + (y - d.y) / 4 : yOf(n.swing) + (y - d.y);
    const s = swingFrom(yy, free || e.altKey);
    const idx = d.index;
    d.label = `Move swing node · ${pct(s)}`;
    d.edit = (q) => setSwingNode(q, idx, t, s);
    const res = d.edit(o);
    if (res.ok) {
      props.onDraft(res.project);
      props.onHint(`${d.label} at ${at(o, t)}`);
    } else props.onHint(res.reason);
  }

  function onUp(e: RPointerEvent<HTMLDivElement>) {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    props.onDraft(null);
    props.onHint(null);
    if (d.index === null && !d.moved) {
      // A click on the lane puts a node there.
      const { x, y } = localXY(e);
      const free = e.metaKey || e.ctrlKey;
      const raw = tAt(p, v, x);
      if (raw < 0) return;
      const t = free ? raw : beatMiddle(p, raw);
      const s = swingFrom(y, free);
      act(props, `Swing node · ${at(p, t)} · ${pct(s)}`, (q) => setSwingNode(q, null, t, s), `A swing node at ${at(p, t)}: ${pct(s)}. ⌘Z undoes.`);
      return;
    }
    if (d.moved && d.edit) {
      const why = props.onEdit(d.label, d.edit);
      if (why) props.onSay(why, true);
    }
  }

  function nodeDown(e: RPointerEvent<HTMLButtonElement>, i: number, n: SwingNode) {
    if (e.button !== 0) return;
    e.stopPropagation();
    const box = e.currentTarget.parentElement!;
    const rc = box.getBoundingClientRect();
    drag.current = { x: e.clientX - rc.left, y: e.clientY - rc.top, origin: p, index: i, node: n, moved: false, label: "", edit: null };
  }

  /** Take node `i` away; by key, the next node (or the one before, or the lane's name) takes the
   *  focus. */
  function remove(i: number, n: SwingNode, byKey = false) {
    const all = swingNodesOf(p);
    if (!act(props, `Remove swing node · ${pct(n.swing)}`, (q) => removeSwingNode(q, i), `The swing node at ${at(p, n.at)} is gone. ⌘Z undoes.`)) return;
    if (byKey) refocus.current = { at: (all[i + 1] ?? all[i - 1])?.at ?? -1, from: p };
  }

  function nodeKey(e: RKeyboardEvent<HTMLButtonElement>, i: number, n: SwingNode) {
    let edit: ((q: Project) => Edit) | null = null;
    let label = "";
    let to = n.at;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      e.stopPropagation();
      remove(i, n, true);
      return;
    }
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const s = Math.min(SWING_MAX, Math.max(SWING_MIN, Math.round((n.swing + (e.key === "ArrowUp" ? 1 : -1) * (e.altKey ? 0.001 : 0.005)) * 1000) / 1000));
      label = `Move swing node · ${pct(s)}`;
      edit = (q) => setSwingNode(q, i, n.at, s);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const k = Math.floor(beatAt(p, n.at)) + (e.key === "ArrowRight" ? 1 : -1);
      const t = Math.max(0, Math.round(beatTime(p, k + 0.5)));
      label = `Move swing node · ${at(p, t)}`;
      edit = (q) => setSwingNode(q, i, t, n.swing);
      to = t;
    } else return;
    e.preventDefault();
    e.stopPropagation();
    if (!act(props, label, edit)) return;
    // The node keeps the focus where it went, and the view follows it there.
    refocus.current = { at: to, from: p };
    const x = xOf(p, v, to);
    if (x < 8 || x > width - 8) props.onView(scrollPx(p, v, x - width / 2, width));
  }

  const nodes = swingNodesOf(p);
  const readT = hover ? tAt(p, v, hover.x) : -1;
  return (
    <div
      data-testid="swing-lane-body"
      style={{ position: "absolute", inset: 0, touchAction: "none", cursor: row.open ? "copy" : "pointer" }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => {
        drag.current = null;
        props.onDraft(null);
      }}
      onPointerLeave={() => {
        if (drag.current) return;
        setHover(null);
        props.onHint(null);
      }}
    >
      <canvas ref={ref} aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", display: "block", pointerEvents: "none" }} />
      {row.open && readT >= 0 && (
        <div data-testid="swing-reading" role="status" style={{ position: "absolute", left: Math.min(hover!.x + 8, width - 110), top: 2, padding: "1px 6px", borderRadius: 4, background: "color-mix(in srgb, var(--md-bg) 82%, transparent)", border: "1px solid var(--md-pink)", font: "calc(10.5px * var(--md-type, 1)) var(--md-mono)", color: "var(--md-text)", pointerEvents: "none", whiteSpace: "nowrap" }}>
          {pct(swingCurve(p, readT))} · {at(p, readT)}
        </div>
      )}
      {row.open && nodes.map((n, i) => {
        const x = xOf(p, v, n.at);
        if (x < -6 || x > width + 6) return null;
        return (
          <button
            key={`${n.at}`}
            data-at={n.at}
            className="md-lane-node"
            data-testid={`swing-node-${i}`}
            aria-label={`Swing node at ${at(p, n.at)} (${secs(n.at, p.rate)}): ${pct(n.swing)}. ↑ ↓ change it (⌥ finer), ← → move it a beat, Delete takes it away.`}
            title={`${pct(n.swing)} · ${at(p, n.at)}`}
            aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Delete"
            onPointerDown={(e) => nodeDown(e, i, n)}
            onDoubleClick={(e) => {
              e.stopPropagation();
              remove(i, n);
            }}
            onKeyDown={(e) => nodeKey(e, i, n)}
            style={{ position: "absolute", left: x - 6, top: yOf(n.swing) - 6, width: 12, height: 12, padding: 0, borderRadius: 6, background: "var(--md-pink)", border: "1.5px solid var(--md-bg)", cursor: "move" }}
          />
        );
      })}
    </div>
  );
}

/** The swing at the playhead, for the header and screen readers. */
export function swingSummary(p: Project, t: number): string {
  return pct(swingCurve(p, Math.max(0, t)));
}
