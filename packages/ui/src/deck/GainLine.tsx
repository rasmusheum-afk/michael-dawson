// Clip gain in FX (owner's list for version 8): a line over the selected clip or set, flat at
// 0 dB to start. Double-click the line to add a point, drag a point to move it, double-click a
// point to take it away, drag the line to move it all, ⌥-drag a segment to bow it (the
// Bézier-style handle). Each gesture is one named undo step; nothing is heard as changed until
// the FX card's Render. It is not a lane, so it never shows in Automation.
import { useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { CLIP_GAIN_MAX_DB, CLIP_GAIN_MIN_DB, findClip, gainCurveAt, gainCurveOrigin, gainPointsAt, hostOf, setGainCurve, type GainCurveModule, type GainPoint, type Project, type Edit } from "@md/project";
import { CLIP_INSET, rowH, rowY, tAt, xOf, type DeckView } from "./geometry.ts";

export interface GainLineProps {
  readonly project: Project;
  readonly view: DeckView;
  readonly width: number;
  readonly host: string;
  onEdit(label: string, edit: (p: Project) => Edit): string | null;
  onSay(text: string, refusal?: boolean): void;
}

const SPAN = CLIP_GAIN_MAX_DB - CLIP_GAIN_MIN_DB;
const clampDb = (db: number) => Math.max(CLIP_GAIN_MIN_DB, Math.min(CLIP_GAIN_MAX_DB, db));
const fmt = (db: number) => `${db > 0 ? "+" : db < 0 ? "−" : ""}${Math.abs(db).toFixed(1)} dB`;

/** The gain curve on a host, if it has one. */
export function gainCurveOf(p: Project, host: string): GainCurveModule | null {
  return (hostOf(p, host)?.modules.find((m) => m.kind === "gaincurve") as GainCurveModule | undefined) ?? null;
}

type Drag =
  | { kind: "point"; i: number; x: number; y: number; moved: boolean; alt: boolean }
  | { kind: "line"; x: number; y: number; moved: boolean }
  | { kind: "bow"; seg: number; y: number; moved: boolean };

export function GainLine(props: GainLineProps) {
  const { project: p, view: v, host } = props;
  const m = gainCurveOf(p, host);
  const [draft, setDraft] = useState<readonly GainPoint[] | null>(null);
  const drag = useRef<Drag | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const h = hostOf(p, host);
  if (!m || !h) return null;
  // Drawn and edited on the timeline: a clip's points are samples of its recording (format 41),
  // so they are read from where its recording starts, and written back the same way.
  const origin = gainCurveOrigin(p, host);
  const mp = gainPointsAt(m.points, origin);
  const pts = draft ?? mp;
  const ids = h.kind === "set" ? p.sets.find((s) => s.id === host)?.ids ?? [] : [host];
  const boxes = ids.flatMap((id) => {
    const f = findClip(p, id);
    if (!f) return [];
    const i = p.tracks.findIndex((t) => t.id === f.track.id);
    const y = rowY(p, v, i) + CLIP_INSET;
    const hh = rowH(p, v, i) - 2 * CLIP_INSET;
    return [{ id, x0: xOf(p, v, f.clip.start), x1: xOf(p, v, f.clip.start + f.clip.length), y, h: hh, from: f.clip.start, to: f.clip.start + f.clip.length }];
  });
  if (boxes.length === 0) return null;
  const yOf = (b: (typeof boxes)[number], db: number) => b.y + ((CLIP_GAIN_MAX_DB - db) / SPAN) * b.h;
  const dbAt = (b: (typeof boxes)[number], y: number) => CLIP_GAIN_MAX_DB - ((y - b.y) / b.h) * SPAN;
  const commit = (label: string, next: readonly GainPoint[]) => {
    setDraft(null);
    const why = props.onEdit(`${label} · ${h.name}`, (q) => setGainCurve(q, host, m.id, gainPointsAt(next, -gainCurveOrigin(q, host))));
    if (why) props.onSay(why, true);
  };
  const local = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const boxAt = (x: number) => boxes.find((b) => x >= b.x0 - 2 && x <= b.x1 + 2) ?? boxes[0]!;
  const segAt = (t: number) => {
    for (let i = 0; i < pts.length - 1; i++) if (t >= pts[i]!.at && t < pts[i + 1]!.at) return i;
    return -1;
  };
  const insert = (t: number, db: number): GainPoint[] => {
    const at = Math.round(t);
    const out = pts.filter((x) => x.at !== at).map((x) => ({ ...x }));
    out.push({ at: at as GainPoint["at"], db: Math.round(clampDb(db) * 10) / 10 });
    return out.sort((a, b) => a.at - b.at);
  };

  const onLineDown = (e: RPointerEvent<SVGPathElement>) => {
    if (e.button !== 0 || e.detail > 1) return;
    e.stopPropagation();
    const { x, y } = local(e);
    (e.target as Element).setPointerCapture(e.pointerId);
    if (e.altKey) drag.current = { kind: "bow", seg: segAt(tAt(p, v, x)), y, moved: false };
    else drag.current = { kind: "line", x, y, moved: false };
  };
  const onPointDown = (i: number) => (e: RPointerEvent<SVGCircleElement>) => {
    if (e.button !== 0 || e.detail > 1) return;
    e.stopPropagation();
    const { x, y } = local(e);
    (e.target as Element).setPointerCapture(e.pointerId);
    drag.current = { kind: "point", i, x, y, moved: false, alt: e.altKey };
  };
  const onMove = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const { x, y } = local(e);
    const b = boxAt(x);
    const dyDb = -((y - d.y) / b.h) * SPAN * (e.altKey && d.kind !== "bow" ? 0.25 : 1);
    if (!d.moved && Math.abs(y - d.y) < 2 && (d.kind === "bow" || Math.abs(x - (d as { x: number }).x) < 2)) return;
    d.moved = true;
    if (d.kind === "point") {
      const a = mp[d.i]!;
      const lo = d.i > 0 ? mp[d.i - 1]!.at + 1 : b.from;
      const hi = d.i < mp.length - 1 ? mp[d.i + 1]!.at - 1 : b.to;
      const at = Math.max(lo, Math.min(hi, a.at + Math.round(((x - d.x) / v.pps) * p.rate * (e.altKey ? 0.25 : 1))));
      setDraft(mp.map((q, k) => (k === d.i ? { ...q, at: at as GainPoint["at"], db: clampDb(a.db + dyDb) } : q)));
    } else if (d.kind === "line") {
      if (mp.length === 0) setDraft([{ at: b.from as GainPoint["at"], db: clampDb(dyDb) }]);
      else setDraft(mp.map((q) => ({ ...q, db: clampDb(q.db + dyDb) })));
    } else if (d.seg >= 0) {
      const a = mp[d.seg]!;
      const c = mp[d.seg + 1]!;
      // Pulling the middle of a rising segment down bows it late (positive), up bows it early.
      const sign = c.db >= a.db ? 1 : -1;
      const bend = Math.max(-1, Math.min(1, (a.bend ?? 0) + ((y - d.y) / (b.h / 2)) * sign));
      setDraft(mp.map((q, k) => (k === d.seg ? { ...q, bend } : q)));
    }
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || !d.moved || !draft) return setDraft(null);
    if (d.kind === "bow" && d.seg < 0) {
      setDraft(null);
      return props.onSay("Only a segment between two points bows: double-click the line to add points first.", true);
    }
    commit(d.kind === "point" ? "Move clip gain point" : d.kind === "line" ? "Move clip gain" : "Bow clip gain", draft);
  };
  const onLineDouble = (e: React.MouseEvent) => {
    e.stopPropagation();
    const { x } = local(e);
    const t = tAt(p, v, x);
    commit("Add clip gain point", insert(t, gainCurveAt(pts, t)));
  };
  const onPointDouble = (i: number) => (e: React.MouseEvent) => {
    e.stopPropagation();
    commit("Remove clip gain point", pts.filter((_, k) => k !== i));
  };
  const onPointKey = (i: number) => (e: React.KeyboardEvent) => {
    const a = pts[i]!;
    const stepDb = e.altKey ? 0.1 : e.shiftKey ? 3 : 0.5;
    const stepT = Math.round((e.altKey ? 1 : 10) * p.rate / 1000);
    let next: GainPoint[] | null = null;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") next = pts.map((q, k) => (k === i ? { ...q, db: clampDb(q.db + (e.key === "ArrowUp" ? stepDb : -stepDb)) } : q));
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const at = a.at + (e.key === "ArrowRight" ? stepT : -stepT);
      if ((i > 0 && at <= pts[i - 1]!.at) || (i < pts.length - 1 && at >= pts[i + 1]!.at)) return props.onSay("A gain point stays between its neighbours.", true);
      next = pts.map((q, k) => (k === i ? { ...q, at: at as GainPoint["at"] } : q));
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      e.stopPropagation();
      return commit("Remove clip gain point", pts.filter((_, k) => k !== i));
    } else return;
    e.preventDefault();
    e.stopPropagation();
    commit("Move clip gain point", next);
  };

  const lo = Math.min(...(pts.length ? pts.map((x) => x.db) : [0]));
  const hi = Math.max(...(pts.length ? pts.map((x) => x.db) : [0]));
  return (
    <svg
      ref={svg}
      data-testid="gain-line"
      data-guide="gain-line"
      role="group"
      aria-label={`Clip gain over ${h.name}: ${pts.length === 0 ? "flat at 0 dB" : `${pts.length} ${pts.length === 1 ? "point" : "points"}, from ${fmt(lo)} to ${fmt(hi)}`}. Double-click the line to add a point; drag it to move it all; ⌥-drag a segment to bow it.`}
      width={props.width}
      style={{ position: "absolute", left: 0, top: 0, height: "100%", pointerEvents: "none", overflow: "hidden", zIndex: 2, userSelect: "none" }}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => { drag.current = null; setDraft(null); }}
    >
      {boxes.map((b) => {
        const step = 3;
        const d: string[] = [];
        for (let x = Math.max(b.x0, 0); x <= Math.min(b.x1, props.width) + step; x += step) {
          const xx = Math.min(x, b.x1);
          d.push(`${d.length ? "L" : "M"}${xx.toFixed(1)} ${yOf(b, gainCurveAt(pts, tAt(p, v, xx))).toFixed(1)}`);
          if (xx >= b.x1) break;
        }
        const path = d.join("");
        return (
          <g key={b.id}>
            <line x1={b.x0} x2={b.x1} y1={yOf(b, 0)} y2={yOf(b, 0)} stroke="var(--md-text-3)" strokeDasharray="2 4" strokeWidth={1} opacity={0.6} />
            <path d={path} fill="none" stroke="var(--md-amber)" strokeWidth={2} />
            <path data-testid={`gain-line-hit-${b.id}`} d={path} fill="none" stroke="transparent" strokeWidth={14} style={{ pointerEvents: "stroke", cursor: "ns-resize" }} onPointerDown={onLineDown} onDoubleClick={onLineDouble} />
            {pts.map((q, i) => (q.at < b.from || q.at > b.to ? null : (
              <circle
                key={i}
                data-testid={`gain-point-${i}`}
                role="slider"
                tabIndex={0}
                aria-label={`Clip gain point ${i + 1} of ${pts.length}`}
                aria-valuemin={CLIP_GAIN_MIN_DB}
                aria-valuemax={CLIP_GAIN_MAX_DB}
                aria-valuenow={q.db}
                aria-valuetext={`${fmt(q.db)} at ${(q.at / p.rate).toFixed(2)} s`}
                aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Delete"
                cx={xOf(p, v, q.at)}
                cy={yOf(b, q.db)}
                r={5}
                fill="var(--md-amber)"
                stroke="var(--md-bg)"
                strokeWidth={1.5}
                style={{ pointerEvents: "all", cursor: "move" }}
                onPointerDown={onPointDown(i)}
                onDoubleClick={onPointDouble(i)}
                onKeyDown={onPointKey(i)}
              />
            )))}
          </g>
        );
      })}
    </svg>
  );
}
