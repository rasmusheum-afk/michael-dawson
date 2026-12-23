// The Automation room (docs/spec/modules/automation.md; draft pp. 78–79): the Deck's time axis,
// zoom and playhead with a lane under it for every automated control. Each lane head carries the
// channel's colour, the parameter, the channel and the value at the playhead. One smart tool on a
// lane: a click adds a point, a drag on a point moves it (and every picked point with it), a drag
// on empty space picks the points it covers. The magnet holds points to the grid's eighths; ⌘
// turns it off, ⇧ keeps time (only the value moves), ⌥ copies. Delete removes the picked points.
// Typing filters the lanes by name. Every change is one named step.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { addLane, addLanePoint, curveAt, deleteLanePoint, moveLanePoint, smartOf, smartRead, SMART_LANE_BOTTOM, SMART_LANE_TOP, type SmartCurve, laneParam, moduleParams, paramRef, paramText, type ParamSpec, laneSet, moveLaneSetPoints, setLaneSet, controlValue, laneKey, laneName, laneOf, parseLaneKey, PAN, FADER, type LaneRef, detectorOf, eighthLine, restorePin, rideClock, riderOf, FADER_MAX_DB, FADER_MIN_DB, laneDbAt, samples, setLanePoints, addMotionLane, setMotionPoints, placeAt, positionOf, type PlacePoint, type Edit, type Lane, type LanePoint, type Project, type Track } from "@md/project";
import { COLUMN_W, gridLines, snapToLine, tAt, timeLabel, xOf, type DeckView } from "../deck/geometry.ts";
import { dbAt, fmtDb, posOf } from "../desk/taper.ts";
import type { RiderView, SmartView } from "../desk/Desk.tsx";
import { dense } from "../desk/SmartBody.tsx";
import { TICK_H } from "../desk/RiderBody.tsx";

export interface AutomationProps {
  readonly project: Project;
  readonly view: DeckView;
  readonly playing: boolean;
  onView(next: DeckView): void;
  onEdit(label: string, edit: (p: Project) => Edit): string | null;
  onSay(text: string, refusal?: boolean): void;
  /** Smart-rider's ride on a strip, drawn in the fader lane's own ride row (p. 68). */
  riderView?(stripId: string): RiderView | null;
  /** The owner's Smart-Rider on a strip: its net gain lane is edited here too. */
  smartView?(stripId: string): SmartView | null;
}

const LANE_H = 96;
const RULER = 26;
const HIT_PX = 7;
const DRAG_PX = 3;

interface Row {
  readonly strip: Track;
  readonly lane: Lane;
  readonly name: string;
}

/** Picked points by their place in the lane, and the list they were picked from: a pick made on
 *  another version of the lane (before an edit or an undo) is not used. */
type Pick = { readonly lane: string; readonly at: readonly number[]; readonly of?: readonly LanePoint[] };

/** How a lane's values sit on its height: fader and send lanes on the fader's taper in dB, a pan
 *  lane from full left (bottom) to full right (top). */
interface Scale {
  pos(v: number): number;
  at(pos: number): number;
  text(v: number): string;
  clamp(v: number): number;
  round(v: number): number;
  step: number;
  big: number;
  unit: string;
}

const DB_SCALE: Scale = {
  pos: posOf,
  at: dbAt,
  text: (v) => `${fmtDb(v)} dB`,
  clamp: (v) => Math.min(FADER_MAX_DB, Math.max(FADER_MIN_DB, v)),
  round: (v) => Math.round(v * 10) / 10,
  step: 0.5,
  big: 3,
  unit: "0.5 dB",
};

const PAN_SCALE: Scale = {
  pos: (v) => (v + 1) / 2,
  at: (x) => x * 2 - 1,
  text: (v) => (Math.abs(v) < 0.005 ? "centre" : `${Math.round(Math.abs(v) * 100)} ${v < 0 ? "left" : "right"}`),
  clamp: (v) => Math.min(1, Math.max(-1, v)),
  round: (v) => Math.round(v * 100) / 100,
  step: 0.05,
  big: 0.25,
  unit: "5",
};

/** A module parameter's scale (version 8): its own range, a log axis for frequencies and times. */
function paramScale(spec: ParamSpec): Scale {
  const lg = spec.log && spec.min > 0;
  const lo = lg ? Math.log(spec.min) : spec.min;
  const hi = lg ? Math.log(spec.max) : spec.max;
  const st = spec.step ?? (spec.max - spec.min) / 200;
  return {
    pos: (v) => ((lg ? Math.log(Math.max(spec.min, v)) : v) - lo) / (hi - lo),
    at: (x) => (lg ? Math.exp(lo + x * (hi - lo)) : lo + x * (hi - lo)),
    text: (v) => paramText(spec, v),
    clamp: (v) => Math.min(spec.max, Math.max(spec.min, v)),
    round: (v) => (spec.step ? Math.round(v / spec.step) * spec.step : Math.round(v * 1000) / 1000),
    step: st,
    big: spec.step ?? (spec.max - spec.min) / 20,
    unit: spec.unit === "on" ? "on/off" : `${+st.toPrecision(2)} ${spec.unit}`.trim(),
  };
}

const scaleOf = (l: Lane, strip?: Track): Scale => {
  if (l.target === "param") {
    const f = strip ? laneParam(strip, l) : null;
    return f ? paramScale(f.spec) : DB_SCALE;
  }
  return l.target === "pan" ? PAN_SCALE : DB_SCALE;
};

function rowsOf(p: Project, filter: string): Row[] {
  const f = filter.trim().toLowerCase();
  const out: Row[] = [];
  for (const s of [...p.tracks, ...p.auxes]) {
    // Fader first, then the pan, then the sends.
    const order = (l: Lane) => (l.target === "fader" ? 0 : l.target === "pan" ? 1 : 2);
    for (const lane of [...s.lanes].sort((a, b) => order(a) - order(b))) {
      const name = `${laneName(p, lane)} · ${s.name}`;
      if (!f || name.toLowerCase().includes(f)) out.push({ strip: s, lane, name });
    }
  }
  return out;
}

const pointsOf = (l: Lane): readonly LanePoint[] => (l.active >= 0 ? (l.passes[l.active] ?? []) : []);

export function Automation(props: AutomationProps) {
  const { project: p, view } = props;
  const [filter, setFilter] = useState("");
  const [width, setWidth] = useState(800);
  const box = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => rowsOf(p, filter), [p, filter]);
  const [pick, setPick] = useState<Pick | null>(null);
  const [adding, setAdding] = useState("");
  /** Lanes picked by their heads, for a number to make a set of (view state, never undone). */
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  // A pick names points by their place in the lane, so any change to the project (an edit, an
  // undo) ends it rather than let it point at other points.
  // A keyboard move keeps its points picked: it names them again for after the change.
  const hold = useRef<Pick | null>(null);
  useLayoutEffect(() => {
    const h = hold.current;
    hold.current = null;
    const lane = h ? [...p.tracks, ...p.auxes].flatMap((t) => t.lanes).find((l) => l.id === h.lane) : undefined;
    setPick(h && lane ? { ...h, of: pointsOf(lane) } : null);
  }, [p]);
  const lanesBox = useRef<HTMLDivElement>(null);
  const wheel = useRef<(e: WheelEvent) => void>(() => undefined);
  wheel.current = (e: WheelEvent) => {
    // Over the lanes as over the ruler: ⌘ or Ctrl + wheel zooms time around the pointer, ⇧ +
    // wheel or a sideways swipe scrolls time; the plain wheel scrolls the lanes.
    const el = lanesBox.current;
    if (!el) return;
    const x = e.clientX - el.getBoundingClientRect().left - COLUMN_W;
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      const at = tAt(p, view, x);
      const pps = Math.min(4000, Math.max(2, view.pps * Math.exp(-e.deltaY * 0.002)));
      props.onView({ ...view, pps, t0: Math.max(0, Math.round(at - (x / pps) * p.rate)) });
    } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      e.preventDefault();
      props.onView({ ...view, t0: Math.max(0, Math.round(view.t0 + ((e.deltaX || e.deltaY) / view.pps) * p.rate)) });
    }
  };
  useEffect(() => {
    const el = lanesBox.current;
    if (!el) return;
    const on = (e: WheelEvent) => wheel.current(e);
    el.addEventListener("wheel", on, { passive: false });
    return () => el.removeEventListener("wheel", on);
  }, []);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(200, el.clientWidth - COLUMN_W - 2)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const strips = [...p.tracks, ...p.auxes];
  // A strip whose Smart-rider is on has its ride drawn under its fader lane.
  const rides = strips.filter((st) => riderOf(st) && (!filter.trim() || `Fader · Smart-rider · ${st.name}`.toLowerCase().includes(filter.trim().toLowerCase()))).map((st) => st.id);
  const smarts = strips.filter((st) => smartOf(st) && (!filter.trim() || `Net gain · Smart-rider · ${st.name}`.toLowerCase().includes(filter.trim().toLowerCase()))).map((st) => st.id);
  // Every control that has no lane yet: each strip's fader and pan, and each channel's sends.
  const addable = strips.flatMap((s) => {
    const refs: LaneRef[] = [FADER, PAN, ...(p.tracks.includes(s) ? s.sends.map((x) => ({ target: "send" as const, aux: x.aux })) : [])];
    const lanes = refs.filter((r) => !laneOf(s, r)).map((r) => ({ key: laneKey(s.id, r), text: `${laneName(p, r)} · ${s.name}` }));
    // Every control of a live module that shapes the sound (version 8: A for automation).
    for (const m of s.modules) for (const spec of moduleParams(m)) {
      const r = paramRef(m.id, spec.param);
      if (!laneOf(s, r)) lanes.push({ key: laneKey(s.id, r), text: `${laneName(p, r)} · ${s.name}` });
    }
    // A channel's binaural position (PAN+'s Motion) is a lane too.
    if (p.tracks.includes(s) && s.panPlus && positionOf(s).passes.length === 0) lanes.push({ key: `${s.id}:binaural`, text: `Binaural position · ${s.name}` });
    return lanes;
  });
  const fl = filter.trim().toLowerCase();
  const binRows = p.tracks.filter((t) => t.panPlus && positionOf(t).passes.length > 0 && (!fl || `binaural position · ${t.name}`.toLowerCase().includes(fl)));

  const choose = (id: string, add: boolean) => {
    setChosen((cur) => {
      const next = new Set(add ? cur : []);
      if (add && cur.has(id)) next.delete(id);
      else if (!add && cur.size === 1 && cur.has(id)) next.clear();
      else next.add(id);
      return next;
    });
  };
  // A number makes a set of the chosen lanes; the same number on lanes already in it takes them out.
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
    if (digit && chosen.size && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target instanceof HTMLInputElement)) {
      e.preventDefault();
      e.stopPropagation();
      const n = Number(digit[1]);
      // Only lanes the filter shows join: a hidden lane is never changed unseen.
      const ids = [...chosen].filter((id) => rows.some((r) => r.lane.id === id));
      const lanes = strips.flatMap((x) => x.lanes).filter((l) => ids.includes(l.id));
      const out = lanes.length > 0 && lanes.every((l) => l.set === n);
      if (ids.length === 0) return props.onSay("The chosen lanes are hidden by the filter.", true);
      const why = props.onEdit(out ? `Lane set ${n} off · ${ids.length} lane${ids.length === 1 ? "" : "s"}` : `Lane set ${n} · ${ids.length} lane${ids.length === 1 ? "" : "s"}`, (q) => setLaneSet(q, ids, n));
      if (why) props.onSay(why, true);
      else setChosen(new Set());
    } else if (e.key === "Escape" && chosen.size) {
      e.stopPropagation();
      setChosen(new Set());
    }
  };

  return (
    <div ref={box} className="md-auto" data-testid="automation" style={{ height: "100%", display: "flex", flexDirection: "column", minHeight: 0 }} onKeyDown={keys}>
      <div className="md-row md-auto-bar">
        <input
          type="search"
          placeholder="Type to filter lanes"
          aria-label="Filter lanes by name"
          value={filter}
          onChange={(e) => setFilter(e.currentTarget.value)}
          data-testid="lane-filter"
        />
        <label className="md-row">
          Add a lane
          <select
            aria-label="Add a lane for a control"
            value={adding}
            data-testid="lane-add"
            onChange={(e) => {
              const key = e.currentTarget.value;
              setAdding("");
              if (!key) return;
              if (key.endsWith(":binaural")) {
                const id = key.slice(0, -":binaural".length);
                const why = props.onEdit(`Add lane · Binaural position · ${strips.find((x) => x.id === id)?.name ?? ""}`, (q) => addMotionLane(q, id));
                if (why) props.onSay(why, true);
                return;
              }
              const { strip: id, ref } = parseLaneKey(key);
              const s = strips.find((x) => x.id === id);
              const why = props.onEdit(`Add lane · ${laneName(p, ref)} · ${s?.name ?? ""}`, (q) => addLane(q, id, ref));
              if (why) props.onSay(why, true);
            }}
          >
            <option value="">Control…</option>
            {addable.map((a) => <option key={a.key} value={a.key}>{a.text}</option>)}
          </select>
        </label>
        <span className="md-hint">Click adds a point, drag moves it, drag on empty space picks points. ⌘ magnet off, ⇧ keeps time, ⌥ copies, Delete removes. Click lane names (⇧ adds) and press 1–9 for a lane set.</span>
      </div>
      <Ruler project={p} view={view} width={width} onView={props.onView} />
      <div ref={lanesBox} style={{ overflowY: "auto", minHeight: 0, flex: 1 }} role="list" aria-label="Lanes">
        {rows.length === 0 && rides.length === 0 && smarts.length === 0 && binRows.length === 0 ? (
          <p className="md-hint" style={{ padding: 16 }} data-testid="lanes-empty">
            {filter ? "No lane matches that name." : "No automated controls yet. Hold A and click a fader or a pan in the Desk, or add a lane above."}
          </p>
        ) : (
          [
            // Lane sets first, 1 to 9: their lanes sit together under an overlay, wherever they came from (p. 79).
            ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((n) => {
              const mine = rows.filter((r) => r.lane.set === n);
              if (mine.length === 0) return [];
              return [
                <SetOverlay key={`set-${n}`} {...props} n={n} rows={mine} width={width} />,
                ...mine.map((r) => <LaneRow key={r.lane.id} row={r} {...props} width={width} pick={pick?.lane === r.lane.id ? pick : null} onPick={setPick} onHold={(h) => (hold.current = h)} chosen={chosen.has(r.lane.id)} onChoose={choose} />),
              ];
            }),
            ...strips.flatMap((st) => [
              ...rows.filter((r) => r.strip.id === st.id && r.lane.set === undefined).map((r) => <LaneRow key={r.lane.id} row={r} {...props} width={width} pick={pick?.lane === r.lane.id ? pick : null} onPick={setPick} onHold={(h) => (hold.current = h)} chosen={chosen.has(r.lane.id)} onChoose={choose} />),
              ...(smarts.includes(st.id) ? [<SmartLaneRow key={`smart-${st.id}`} {...props} strip={st} width={width} />] : []),
              ...(rides.includes(st.id) ? [<RideRow key={`ride-${st.id}`} {...props} strip={st} width={width} />] : []),
              ...(binRows.includes(st as Track) ? [<BinauralRow key={`bin-${st.id}`} {...props} strip={st as Track} width={width} />] : []),
            ]),
          ]
        )}
      </div>
    </div>
  );
}

function Ruler({ project: p, view, width, onView }: { project: Project; view: DeckView; width: number; onView(v: DeckView): void }) {
  const c = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = c.current;
    const g = cv && setup(cv, width, RULER);
    if (!g) return;
    const css = getComputedStyle(cv!);
    const v = (n: string) => css.getPropertyValue(n).trim();
    g.fillStyle = v("--md-text-3");
    g.strokeStyle = v("--md-line");
    g.font = `10px ${v("--md-mono")}`;
    const to = tAt(p, view, width);
    for (const l of gridLines(p, view.pps, view.t0, to)) {
      if (l.kind !== "bar") continue;
      const x = Math.round(xOf(p, view, l.t)) + 0.5;
      g.beginPath();
      g.moveTo(x, RULER - 8);
      g.lineTo(x, RULER);
      g.stroke();
      g.fillText(String(l.bar), x + 3, RULER - 12);
    }
    const ph = xOf(p, view, view.playhead);
    g.fillStyle = v("--md-text");
    g.fillRect(Math.round(ph), 0, 1, RULER);
  });
  return (
    <div className="md-row" style={{ gap: 0 }}>
      <div style={{ width: COLUMN_W, flex: "none", fontSize: "calc(11px * var(--md-type, 1))", color: "var(--md-text-3)", fontFamily: "var(--md-mono)" }}>{timeLabel(p, view.playhead)}</div>
      <canvas
        ref={c}
        className="md-auto-ruler"
        style={{ width, height: RULER }}
        role="img"
        aria-label="Ruler: click to place the playhead"
        data-testid="auto-ruler"
        onPointerDown={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          onView({ ...view, playhead: Math.max(0, tAt(p, view, e.clientX - r.left)) });
        }}
        onWheel={(e) => {
          // ⌘ or Ctrl + wheel zooms time around the pointer, as on the Deck; the wheel scrolls.
          const r = e.currentTarget.getBoundingClientRect();
          const x = e.clientX - r.left;
          if (e.metaKey || e.ctrlKey) {
            const at = tAt(p, view, x);
            const pps = Math.min(4000, Math.max(2, view.pps * Math.exp(-e.deltaY * 0.002)));
            onView({ ...view, pps, t0: Math.max(0, Math.round(at - (x / pps) * p.rate)) });
          } else onView({ ...view, t0: Math.max(0, Math.round(view.t0 + ((e.deltaX || e.deltaY) / view.pps) * p.rate)) });
        }}
      />
    </div>
  );
}

function setup(c: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D | null {
  const dpr = window.devicePixelRatio || 1;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  const g = c.getContext("2d");
  if (!g) return null;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  return g;
}

function LaneRow(props: AutomationProps & { row: Row; width: number; pick: Pick | null; onPick(p: Pick | null): void; onHold(p: Pick | null): void; chosen: boolean; onChoose(id: string, add: boolean): void }) {
  const { project: p, view, row, width } = props;
  const c = useRef<HTMLCanvasElement>(null);
  const [draft, setDraft] = useState<readonly LanePoint[] | null>(null);
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const drag = useRef<{ x: number; y: number; on: number | null; moved: boolean; base: readonly LanePoint[] } | null>(null);
  const points = draft ?? pointsOf(row.lane);
  const picked = new Set(props.pick && (props.pick.of === undefined || props.pick.of === pointsOf(row.lane)) ? props.pick.at : []);
  const sc = scaleOf(row.lane, row.strip);
  const y = (db: number) => 6 + (1 - sc.pos(db)) * (LANE_H - 12);
  const dbOfY = (py: number) => sc.round(sc.at(Math.min(1, Math.max(0, 1 - (py - 6) / (LANE_H - 12)))));
  const value = laneDbAt(pointsOf(row.lane), view.playhead);
  const hue = `var(--md-hue-${row.strip.hue % 8})`;

  useEffect(() => {
    const cv = c.current;
    const g = cv && setup(cv, width, LANE_H);
    if (!g) return;
    const css = getComputedStyle(cv!);
    const v = (n: string) => css.getPropertyValue(n).trim();
    const to = tAt(p, view, width);
    g.strokeStyle = v("--md-line");
    g.lineWidth = 1;
    for (const l of gridLines(p, view.pps, view.t0, to)) {
      if (l.kind === "sub") continue;
      const x = Math.round(xOf(p, view, l.t)) + 0.5;
      g.globalAlpha = l.kind === "bar" ? 0.9 : 0.4;
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, LANE_H);
      g.stroke();
    }
    g.globalAlpha = 1;
    // 0 dB (or the centre), for reference.
    g.setLineDash([3, 4]);
    g.beginPath();
    g.moveTo(0, y(0) + 0.5);
    g.lineTo(width, y(0) + 0.5);
    g.stroke();
    g.setLineDash([]);
    const colour = v(`--md-hue-${row.strip.hue % 8}`) || v("--md-blue");
    g.strokeStyle = colour;
    g.lineWidth = 2;
    if (points.length) {
      g.beginPath();
      g.moveTo(0, y(points[0]!.db));
      for (const q of points) g.lineTo(xOf(p, view, q.at), y(q.db));
      g.lineTo(width, y(points[points.length - 1]!.db));
      g.stroke();
    }
    points.forEach((q, i) => {
      const x = xOf(p, view, q.at);
      if (x < -8 || x > width + 8) return;
      g.beginPath();
      g.arc(x, y(q.db), picked.has(i) ? 5.5 : 4, 0, Math.PI * 2);
      g.fillStyle = picked.has(i) ? v("--md-text") : colour;
      g.fill();
      g.strokeStyle = v("--md-bg");
      g.lineWidth = 1.5;
      g.stroke();
    });
    if (marquee) {
      g.strokeStyle = v("--md-blue");
      g.setLineDash([4, 3]);
      g.strokeRect(Math.min(marquee.x0, marquee.x1) + 0.5, Math.min(marquee.y0, marquee.y1) + 0.5, Math.abs(marquee.x1 - marquee.x0), Math.abs(marquee.y1 - marquee.y0));
      g.setLineDash([]);
    }
    const ph = xOf(p, view, view.playhead);
    g.fillStyle = v("--md-text");
    g.fillRect(Math.round(ph), 0, 1, LANE_H);
  });

  const commit = (label: string, next: readonly LanePoint[]) => {
    const why = props.onEdit(`${label} · ${row.name}`, (q) => setLanePoints(q, row.strip.id, row.lane.id, next));
    if (why) {
      props.onHold(null);
      props.onSay(why, true);
    }
  };
  const local = (e: { clientX: number; clientY: number }) => {
    const r = c.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const hit = (x: number, py: number) => {
    let best = -1;
    let bd = HIT_PX;
    points.forEach((q, i) => {
      const d = Math.hypot(xOf(p, view, q.at) - x, y(q.db) - py);
      if (d <= bd) {
        bd = d;
        best = i;
      }
    });
    return best >= 0 ? best : null;
  };
  const clampDb = sc.clamp;

  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const { x, y: py } = local(e);
    const on = hit(x, py);
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    drag.current = { x, y: py, on, moved: false, base: pointsOf(row.lane) };
    if (on !== null && !picked.has(on)) props.onPick({ lane: row.lane.id, at: e.shiftKey ? [...picked, on] : [on], of: pointsOf(row.lane) });
  };
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d) return;
    const { x, y: py } = local(e);
    if (!d.moved && Math.abs(x - d.x) < DRAG_PX && Math.abs(py - d.y) < DRAG_PX) return;
    d.moved = true;
    if (d.on === null) {
      setMarquee({ x0: d.x, y0: d.y, x1: x, y1: py });
      return;
    }
    // Move (or with ⌥ copy) every picked point; the grabbed one leads and snaps.
    const sel = picked.has(d.on) ? [...picked] : [d.on];
    const lead = d.base[d.on]!;
    let dt = e.shiftKey ? 0 : tAt(p, view, x) - tAt(p, view, d.x);
    if (!e.shiftKey && !(e.metaKey || e.ctrlKey)) dt = snapToLine(p, view.pps, lead.at + dt) - lead.at;
    const ddb = dbOfY(y(lead.db) + py - d.y) - lead.db;
    const shifted = sel.map((i) => ({ at: samples(Math.max(0, d.base[i]!.at + dt)), db: clampDb(sc.round(d.base[i]!.db + ddb)) }));
    const keep = e.altKey ? d.base : d.base.filter((_, i) => !sel.includes(i));
    setDraft([...keep, ...shifted].sort((a, b) => a.at - b.at));
  };
  const up = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const { x, y: py } = local(e);
    if (d.on === null && !d.moved) {
      // A click on empty space adds a point there (the magnet holds it to the eighths).
      const raw = Math.max(0, tAt(p, view, x));
      const at = e.metaKey || e.ctrlKey ? raw : snapToLine(p, view.pps, raw);
      const db = clampDb(dbOfY(py));
      commit("Add point", [...d.base, { at: samples(at), db }]);
      props.onPick(null);
      return;
    }
    if (d.on === null && marquee) {
      const [a, b] = [Math.min(marquee.x0, marquee.x1), Math.max(marquee.x0, marquee.x1)];
      const [t, bt] = [Math.min(marquee.y0, marquee.y1), Math.max(marquee.y0, marquee.y1)];
      const inside = points.map((q, i) => ({ q, i })).filter(({ q }) => xOf(p, view, q.at) >= a && xOf(p, view, q.at) <= b && y(q.db) >= t && y(q.db) <= bt).map(({ i }) => i);
      props.onPick(inside.length ? { lane: row.lane.id, at: e.shiftKey ? [...new Set([...picked, ...inside])] : inside, of: pointsOf(row.lane) } : null);
      setMarquee(null);
      return;
    }
    if (d.moved && draft) {
      const n = picked.has(d.on!) ? picked.size : 1;
      commit(`${e.altKey ? "Copy" : "Move"} ${n === 1 ? "point" : `${n} points`}`, draft);
      setDraft(null);
      props.onPick(null);
    }
  };
  // The keyboard route: Return adds a point at the playhead, ← → pick the previous or next point,
  // ⌥ ← → move the picked points by an eighth, ↑ ↓ change them by 0.5 dB (⇧: 3 dB), Delete removes.
  const key = (e: KeyboardEvent<HTMLCanvasElement>) => {
    const own = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    const base = pointsOf(row.lane);
    const sel = [...picked].sort((a, b) => a - b);
    // After a move the same points stay picked, found again in the new order.
    const keep = (next: readonly LanePoint[]) => {
      const sorted = [...next].sort((a, b) => a.at - b.at);
      const mine = next.filter((_, i) => picked.has(i));
      props.onHold({ lane: row.lane.id, at: mine.map((q) => sorted.indexOf(q)).filter((i) => i >= 0) });
      return next;
    };
    if ((e.key === "Delete" || e.key === "Backspace") && picked.size) {
      own();
      commit(`Delete ${picked.size === 1 ? "point" : `${picked.size} points`}`, base.filter((_, i) => !picked.has(i)));
      props.onPick(null);
    } else if (e.key === "Enter") {
      own();
      const at = snapToLine(p, view.pps, view.playhead);
      commit("Add point", [...base, { at: samples(Math.max(0, at)), db: laneDbAt(base, at) ?? controlValue(row.strip, row.lane) }]);
    } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.altKey) {
      own();
      if (!base.length) return;
      const step = e.key === "ArrowLeft" ? -1 : 1;
      const from = sel.length ? (step < 0 ? sel[0]! : sel[sel.length - 1]!) : step < 0 ? base.length : -1;
      const next = Math.min(base.length - 1, Math.max(0, from + step));
      props.onPick({ lane: row.lane.id, at: [next], of: base });
      props.onView({ ...view, playhead: base[next]!.at });
    } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && e.altKey && sel.length) {
      own();
      const lead = base[sel[0]!]!.at;
      const target = e.key === "ArrowLeft" ? eighthLine(p, lead - 1, "earlier") : eighthLine(p, lead + 1, "later");
      const dt = target - lead;
      commit(`Move ${sel.length === 1 ? "point" : `${sel.length} points`}`, keep(base.map((q, i) => (picked.has(i) ? { ...q, at: samples(Math.max(0, q.at + dt)) } : q))));
    } else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && sel.length) {
      own();
      const d = (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? sc.big : sc.step);
      commit(`Move ${sel.length === 1 ? "point" : `${sel.length} points`}`, keep(base.map((q, i) => (picked.has(i) ? { ...q, db: clampDb(sc.round(q.db + d)) } : q))));
    }
  };

  return (
    <div className="md-row md-lane" role="listitem" style={{ gap: 0, alignItems: "stretch" }} data-testid="lane">
      <div
        className={`md-lane-head${props.chosen ? " md-chosen" : ""}`}
        style={{ width: COLUMN_W, borderLeft: `4px solid ${hue}` }}
        role="button"
        tabIndex={0}
        aria-pressed={props.chosen}
        aria-label={`${row.name}${row.lane.set ? `, lane set ${row.lane.set}` : ""}${props.chosen ? ", chosen" : ""}. Click chooses it, ⇧ adds; a number 1 to 9 makes a lane set.`}
        data-testid="lane-head"
        data-guide="lane-head"
        onClick={(e) => props.onChoose(row.lane.id, e.shiftKey || e.metaKey || e.ctrlKey)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            e.stopPropagation();
            props.onChoose(row.lane.id, e.shiftKey);
          }
        }}
      >
        <b>{laneName(p, row.lane)}{row.lane.set ? <span className="md-set-badge" aria-hidden="true">{row.lane.set}</span> : null}</b>
        <span>{row.strip.name}</span>
        <span className="md-mono" data-testid="lane-value">{value === null ? "no points" : sc.text(value)}</span>
      </div>
      <canvas
        ref={c}
        className="md-lane-canvas"
        style={{ width, height: LANE_H }}
        tabIndex={0}
        role="img"
        aria-label={`${row.name} lane, ${points.length} point${points.length === 1 ? "" : "s"}${value === null ? "" : `, ${sc.text(value)} at the playhead`}. Click or Return adds a point; arrows pick and move points, up and down by ${sc.unit}; Delete removes picked points.`}
        data-testid="lane-canvas"
        data-picked={picked.size}
        data-guide="lane"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onKeyDown={key}
      />
    </div>
  );
}

const RIDE_H = 84;
const RIDE_COLOURS = { transients: "--md-amber", nontonal: "--md-teal", tonal: "--md-purple" } as const;

/** Smart-rider's ride on the fader lane (p. 68): relative dB around a baseline at the fader's
 *  value, cuts filled down and lifts up, event ticks above, pinned regions as solid bars with a
 *  pin mark. A click places the playhead; ⌥-click a pinned region gives it back to Smart-rider. */
function RideRow(props: AutomationProps & { strip: Track; width: number }) {
  const { project: p, view, strip, width } = props;
  const c = useRef<HTMLCanvasElement>(null);
  const v = props.riderView?.(strip.id) ?? null;
  const m = riderOf(strip);
  const range = m?.rangeDb ?? 12;
  const mid = RIDE_H / 2 + 4;
  const y = (db: number) => mid - (db / range) * (RIDE_H / 2 - 6);
  const value = v ? (laneDbAt(v.curve, view.playhead) ?? 0) : 0;
  useEffect(() => {
    const cv = c.current;
    const g = cv && setup(cv, width, RIDE_H);
    if (!g || !m) return;
    const css = getComputedStyle(cv!);
    const col = (n: string) => css.getPropertyValue(n).trim();
    g.strokeStyle = col("--md-line");
    g.setLineDash([3, 4]);
    g.beginPath();
    g.moveTo(0, mid + 0.5);
    g.lineTo(width, mid + 0.5);
    g.stroke();
    g.setLineDash([]);
    for (const pin of m.pins) {
      const a = xOf(p, view, pin.from);
      const b = xOf(p, view, pin.to);
      if (b < 0 || a > width) continue;
      g.fillStyle = col("--md-text-2");
      g.fillRect(a, 3, Math.max(3, b - a), 3);
      g.beginPath();
      g.arc(a, 4.5, 2.5, 0, Math.PI * 2);
      g.fill();
    }
    for (const e of v?.events ?? []) {
      const dk = detectorOf(e.kind);
      const a = xOf(p, view, e.start);
      if (!m[dk].on || a > width || xOf(p, view, e.end) < 0) continue;
      g.fillStyle = col(RIDE_COLOURS[dk]);
      g.fillRect(a, 8, Math.max(2, xOf(p, view, e.end) - a), TICK_H[dk]);
    }
    const pts = v?.curve ?? [];
    if (pts.length) {
      const path = () => {
        g.moveTo(0, y(pts[0]!.db));
        for (const q of pts) g.lineTo(xOf(p, view, q.at), y(q.db));
        g.lineTo(width, y(pts[pts.length - 1]!.db));
      };
      g.beginPath();
      g.moveTo(0, mid);
      path();
      g.lineTo(width, mid);
      g.closePath();
      g.globalAlpha = 0.3;
      g.fillStyle = col("--md-green");
      g.fill();
      g.globalAlpha = 1;
      g.strokeStyle = col("--md-green");
      g.lineWidth = 1.5;
      g.beginPath();
      path();
      g.stroke();
    }
    g.fillStyle = col("--md-text");
    g.fillRect(Math.round(xOf(p, view, view.playhead)), 0, 1, RIDE_H);
  });
  if (!m) return null;
  const name = `Fader · Smart-rider · ${strip.name}`;
  return (
    <div className="md-row md-lane" role="listitem" style={{ gap: 0, alignItems: "stretch" }} data-testid="ride-lane" data-guide="ride-lane">
      <div className="md-lane-head" style={{ width: COLUMN_W, borderLeft: `4px solid var(--md-hue-${strip.hue % 8})` }}>
        <b>Smart-rider ride</b>
        <span>{strip.name}</span>
        <span className="md-mono">{v?.events ? `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(1)} dB` : "analysing…"}</span>
      </div>
      <canvas
        ref={c}
        className="md-lane-canvas"
        style={{ width, height: RIDE_H }}
        role="img"
        aria-label={`${name}: ${v?.events?.length ?? 0} events, ${m.pins.length} pinned regions, ${value.toFixed(1)} dB at the playhead. Click places the playhead; ⌥-click a pinned region gives it back. Open Smart-rider on the Desk to review the rides.`}
        onPointerDown={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const at = Math.max(0, Math.round(tAt(p, view, e.clientX - r.left)));
          if (e.altKey) {
            if (!m.pins.some((x) => at >= x.from && at <= x.to)) return props.onSay("There is no pinned region there.", true);
            const pin = m.pins.find((x) => at >= x.from && at <= x.to)!;
            const why = props.onEdit(`Give back ride at ${rideClock(pin.from, p.rate)} · Smart-rider · ${strip.name}`, (q) => restorePin(q, strip.id, m.id, at));
            if (why) props.onSay(why, true);
            return;
          }
          props.onView({ ...view, playhead: at });
        }}
      />
    </div>
  );
}

/** The owner's Smart-Rider's net gain lane (its description: "Editing the net gain lane"), with the
 *  window's own gestures: a click adds a point, a drag moves one (⌥ or ⇧ fine), a right-click
 *  deletes it. Touching it goes from Write to Read. */
function SmartLaneRow(props: AutomationProps & { strip: Track; width: number }) {
  const { project: p, view, strip, width } = props;
  const c = useRef<HTMLCanvasElement>(null);
  const [draft, setDraft] = useState<SmartCurve | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const drag = useRef<{ x: number; y: number; i: number | null; base: SmartCurve; last: SmartCurve | null; moved: boolean } | null>(null);
  const m = smartOf(strip);
  const v = props.smartView?.(strip.id) ?? null;
  const written = v?.written ?? null;
  const lane = draft ?? written?.lane ?? null;
  const gap = Math.max(1, Math.round(p.rate / 1000));
  const y = (h: number) => 4 + ((SMART_LANE_TOP - h) / (SMART_LANE_TOP - SMART_LANE_BOTTOM)) * (LANE_H - 8);
  const valueAt = (py: number) => SMART_LANE_TOP - ((py - 4) / (LANE_H - 8)) * (SMART_LANE_TOP - SMART_LANE_BOTTOM);
  const V = { a: tAt(p, view, 0), b: tAt(p, view, width) };
  const crowded = lane !== null && dense(lane, V, width);
  const value = lane && !m?.bypass ? curveAt(lane, view.playhead) / 100 : 0;
  useEffect(() => {
    const cv = c.current;
    const g = cv && setup(cv, width, LANE_H);
    if (!g) return;
    const css = getComputedStyle(cv!);
    const col = (n: string) => css.getPropertyValue(n).trim();
    for (const d of [0, -12, -24]) {
      g.fillStyle = col(d === 0 ? "--md-text-3" : "--md-line");
      g.fillRect(0, Math.round(y(d * 100)), width, 1);
    }
    const line = (k: SmartCurve, colour: string, w: number) => {
      g.strokeStyle = colour;
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(0, y(curveAt(k, V.a)));
      for (let i = 0; i < k.length; i += 2) if (k[i]! > V.a && k[i]! < V.b) g.lineTo(xOf(p, view, k[i]!), y(k[i + 1]!));
      g.lineTo(width, y(curveAt(k, V.b)));
      g.stroke();
    };
    if (lane && written) {
      if (lane !== written.net) line(written.net, col("--md-text-3"), 1);
      g.globalAlpha = m?.bypass ? 0.4 : 1;
      line(lane, col("--md-green"), 1.6);
      if (!crowded) for (let i = 0; i < lane.length; i += 2) {
        if (lane[i]! < V.a || lane[i]! > V.b) continue;
        g.fillStyle = col(picked === i / 2 ? "--md-text" : "--md-green");
        g.beginPath();
        g.arc(xOf(p, view, lane[i]!), y(lane[i + 1]!), picked === i / 2 ? 5 : 3.4, 0, Math.PI * 2);
        g.fill();
      }
      g.globalAlpha = 1;
    }
    g.fillStyle = col("--md-text");
    g.fillRect(Math.round(xOf(p, view, view.playhead)), 0, 1, LANE_H);
  });
  if (!m) return null;
  const step = (label: string, next: SmartCurve | string) => {
    if (typeof next === "string") return props.onSay(next, true);
    if (!written) return props.onSay("Smart-rider is still analysing the channel. Its lane can be edited as soon as it is written.", true);
    const why = props.onEdit(`${label} · Net gain · ${strip.name}`, (q) => smartRead(q, strip.id, m.id, { ...written, lane: next }));
    if (why) props.onSay(why, true);
  };
  const near = (x: number, py: number): number | null => {
    if (!lane || crowded) return null;
    let best: number | null = null;
    let d = HIT_PX + 2;
    for (let i = 0; i < lane.length; i += 2) {
      const e = Math.hypot(xOf(p, view, lane[i]!) - x, y(lane[i + 1]!) - py);
      if (e < d) {
        d = e;
        best = i / 2;
      }
    }
    return best;
  };
  const place = (e: { clientX: number; clientY: number }) => {
    const r = c.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const text = `${value > 0.05 ? "+" : value < -0.05 ? "−" : ""}${Math.abs(value).toFixed(1)} dB`;
  const mode = m.bypass ? "off" : m.smart.mode;
  return (
    <div className="md-row md-lane" role="listitem" style={{ gap: 0, alignItems: "stretch" }} data-testid="smart-lane" data-guide="smart-lane">
      <div className="md-lane-head" style={{ width: COLUMN_W, borderLeft: `4px solid var(--md-hue-${strip.hue % 8})` }}>
        <b>Smart-rider · net gain</b>
        <span>{strip.name} · {mode}</span>
        <span className="md-mono">{lane ? text : v?.state === "analysing" ? "analysing…" : "no audio"}</span>
      </div>
      <canvas
        ref={c}
        className="md-lane-canvas"
        style={{ width, height: LANE_H }}
        tabIndex={0}
        role="application"
        data-testid="smart-lane-canvas"
        aria-label={`Net gain · Smart-rider · ${strip.name}, ${mode}: ${lane ? lane.length / 2 : 0} points, ${text} at the playhead.`}
        aria-description="A click adds a point, a drag moves one, a right-click deletes it. Return adds one at the playhead; Page Up and Page Down pick a point, the arrows move it, Delete removes it."
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          const at = place(e);
          const i = near(at.x, at.y);
          e.currentTarget.focus();
          if (e.button === 2 && i !== null && lane) {
            setPicked(null);
            return step("Delete point", deleteLanePoint(lane, i));
          }
          if (e.button !== 0 || !lane) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setPicked(i);
          drag.current = { ...at, i, base: lane, last: null, moved: false };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const at = place(e);
          if (!d.moved && Math.hypot(at.x - d.x, at.y - d.y) < DRAG_PX) return;
          d.moved = true;
          if (d.i === null) return;
          const k = e.altKey || e.shiftKey ? 0.2 : 1;
          d.last = moveLanePoint(d.base, d.i, d.base[2 * d.i]! + (tAt(p, view, at.x) - tAt(p, view, d.x)) * k, d.base[2 * d.i + 1]! + (valueAt(at.y) - valueAt(d.y)) * k, gap);
          setDraft(d.last);
        }}
        onPointerUp={() => {
          const d = drag.current;
          drag.current = null;
          setDraft(null);
          if (!d) return;
          if (d.i !== null) return d.last ? step("Move point", d.last) : undefined;
          if (d.moved) return;
          if (crowded) return props.onSay("The points lie too close together here to edit. Zoom in first.", true);
          step("Add point", addLanePoint(d.base, tAt(p, view, d.x), gap, valueAt(d.y)));
        }}
        onPointerCancel={() => {
          drag.current = null;
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (!lane || e.metaKey || e.ctrlKey) return;
          const n = lane.length / 2;
          const on = picked !== null && picked < n ? picked : null;
          const fine = e.altKey || e.shiftKey;
          if (e.key === "PageDown" || e.key === "PageUp") {
            let i = on === null ? 0 : Math.max(0, Math.min(n - 1, on + (e.key === "PageDown" ? 1 : -1)));
            if (on === null) while (i < n - 1 && lane[2 * i]! < view.playhead) i++;
            setPicked(i);
          } else if (e.key === "Enter") step("Add point", addLanePoint(lane, view.playhead, gap));
          else if (on !== null && (e.key === "Delete" || e.key === "Backspace")) {
            setPicked(null);
            step("Delete point", deleteLanePoint(lane, on));
          } else if (on !== null && e.key.startsWith("Arrow")) {
            const dt = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
            const dv = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
            step("Move point", moveLanePoint(lane, on, lane[2 * on]! + dt * (fine ? 1 : 10) * gap, lane[2 * on + 1]! + dv * (fine ? 10 : 100), gap));
          } else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      />
    </div>
  );
}

const SET_DASHES: readonly number[][] = [[], [6, 3], [2, 3], [8, 3, 2, 3], [1, 2]];

/** A lane set's overlay strip (p. 79): its lanes on one 0–100% scale in their liveries (each
 *  with its own dash, so colour is not the only cue), the real values at the playhead beside it.
 *  Drag picks a stretch of time; dragging inside the stretch moves every point in it, across all
 *  the set's lanes, together (the magnet holds the move to eighths; ⌘ turns it off). ⌥ ← →
 *  moves the stretch's points by an eighth. One step each. */
function SetOverlay(props: AutomationProps & { n: number; rows: readonly Row[]; width: number }) {
  const { project: p, view, n, rows, width } = props;
  const c = useRef<HTMLCanvasElement>(null);
  const [span, setSpan] = useState<{ from: number; to: number } | null>(null);
  const [shift, setShift] = useState(0);
  const drag = useRef<{ x: number; inside: boolean; moved: boolean } | null>(null);
  const H = LANE_H;
  useEffect(() => {
    const cv = c.current;
    const g = cv && setup(cv, width, H);
    if (!g) return;
    const css = getComputedStyle(cv!);
    const v = (k: string) => css.getPropertyValue(k).trim();
    g.strokeStyle = v("--md-line");
    for (const f of [0, 0.5, 1]) {
      g.beginPath();
      g.moveTo(0, 6 + (1 - f) * (H - 12) + 0.5);
      g.lineTo(width, 6 + (1 - f) * (H - 12) + 0.5);
      g.stroke();
    }
    if (span) {
      const a = xOf(p, view, span.from + shift);
      const b = xOf(p, view, span.to + shift);
      g.fillStyle = v("--md-blue");
      g.globalAlpha = 0.16;
      g.fillRect(a, 0, Math.max(2, b - a), H);
      g.globalAlpha = 1;
    }
    rows.forEach((r, i) => {
      const sc = scaleOf(r.lane, r.strip);
      const pts = pointsOf(r.lane).map((q) => (span && q.at >= span.from && q.at <= span.to ? { ...q, at: q.at + shift } : q)).sort((a, b) => a.at - b.at);
      const y = (val: number) => 6 + (1 - sc.pos(val)) * (H - 12);
      g.strokeStyle = v(`--md-hue-${r.strip.hue % 8}`) || v("--md-blue");
      g.lineWidth = 2;
      g.setLineDash(SET_DASHES[i % SET_DASHES.length]!);
      if (pts.length) {
        g.beginPath();
        g.moveTo(0, y(pts[0]!.db));
        for (const q of pts) g.lineTo(xOf(p, view, q.at), y(q.db));
        g.lineTo(width, y(pts[pts.length - 1]!.db));
        g.stroke();
      }
      g.setLineDash([]);
    });
    g.fillStyle = v("--md-text");
    g.fillRect(Math.round(xOf(p, view, view.playhead)), 0, 1, H);
  });
  const xAt = (e: { clientX: number }) => e.clientX - c.current!.getBoundingClientRect().left;
  // The magnet holds the earliest point in the stretch to the eighths, as a dragged point is held.
  const inSpan = span ? rows.flatMap((r) => pointsOf(r.lane).filter((q) => q.at >= span.from && q.at <= span.to).map((q) => q.at as number)) : [];
  const lead = span ? (inSpan.length ? Math.min(...inSpan) : span.from) : 0;
  const snapDt = (dt: number, meta: boolean) => (meta || !span ? dt : snapToLine(p, view.pps, lead + dt) - lead);
  const move = (dt: number, label: string) => {
    if (!span || dt === 0) return;
    const why = props.onEdit(`${label} · Lane set ${n}`, (q) => moveLaneSetPoints(q, n, span.from, span.to, dt));
    if (why) props.onSay(why, true);
    else setSpan({ from: span.from + dt, to: span.to + dt });
  };
  const values = rows.map((r) => {
    const val = laneDbAt(pointsOf(r.lane), view.playhead);
    return `${laneName(p, r.lane)} · ${r.strip.name} ${val === null ? "no points" : scaleOf(r.lane, r.strip).text(val)}`;
  });
  return (
    <div className="md-row md-lane md-lane-set" role="listitem" style={{ gap: 0, alignItems: "stretch" }} data-testid={`lane-set-${n}`}>
      <div className="md-lane-head" style={{ width: COLUMN_W }}>
        <b>Lane set {n}</b>
        <ul className="md-set-legend" aria-label={`Lane set ${n} at the playhead`}>
          {rows.map((r, i) => (
            <li key={r.lane.id} style={{ color: `var(--md-hue-${r.strip.hue % 8})` }}>
              <svg width="16" height="6" aria-hidden="true"><line x1="0" y1="3" x2="16" y2="3" stroke="currentColor" strokeWidth="2" strokeDasharray={(SET_DASHES[i % SET_DASHES.length] ?? []).join(" ")} /></svg>
              <span>{laneName(p, r.lane)} · {r.strip.name}</span>
              <span className="md-set-val">{values[i]!.slice(`${laneName(p, r.lane)} · ${r.strip.name} `.length)}</span>
            </li>
          ))}
        </ul>
      </div>
      <canvas
        ref={c}
        className="md-lane-canvas"
        style={{ width, height: H }}
        tabIndex={0}
        role="img"
        data-testid={`lane-set-canvas-${n}`}
        data-guide="lane-set"
        data-span={span ? `${span.from}-${span.to}` : ""}
        aria-label={`Lane set ${n} overlay, ${rows.length} lanes on one 0 to 100% scale: ${values.join("; ")}. Drag picks a stretch of time; drag inside it moves every point in it across the set; ⌥ left and right move it by an eighth.`}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const x = xAt(e);
          const t = tAt(p, view, x);
          e.currentTarget.setPointerCapture(e.pointerId);
          e.currentTarget.focus();
          drag.current = { x, inside: !!span && t >= span.from && t <= span.to, moved: false };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const x = xAt(e);
          if (!d.moved && Math.abs(x - d.x) < DRAG_PX) return;
          d.moved = true;
          if (d.inside) setShift(Math.max(-(span?.from ?? 0), Math.round(snapDt(tAt(p, view, x) - tAt(p, view, d.x), e.metaKey || e.ctrlKey))));
          else {
            const a = Math.max(0, Math.round(tAt(p, view, Math.min(d.x, x))));
            const b = Math.max(0, Math.round(tAt(p, view, Math.max(d.x, x))));
            setSpan({ from: a, to: b });
          }
        }}
        onPointerUp={() => {
          const d = drag.current;
          drag.current = null;
          if (!d) return;
          if (!d.moved) {
            if (!d.inside) setSpan(null);
            return;
          }
          if (d.inside) {
            const dt = shift;
            setShift(0);
            move(dt, "Move points");
          }
        }}
        onKeyDown={(e) => {
          if (!span || !e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
          e.preventDefault();
          e.stopPropagation();
          const target = e.key === "ArrowLeft" ? eighthLine(p, lead - 1, "earlier") : eighthLine(p, lead + 1, "later");
          move(target - lead, "Move points");
        }}
      />
    </div>
  );
}

// ---- The binaural position lane (owner's list, 2026-12-19) ----
// PAN+'s Motion path as a lane: the angle drawn solid from −180° (bottom) to 180° (top), the height
// dashed and the distance dotted on their own scales behind it. A click adds a point on the path
// with the angle under the pointer, a drag moves a point (⇧ keeps time, ⌘ frees it from the
// eighths), and the keys work as on the other lanes. Every change is one step.

const AZ_Y = (az: number) => 6 + (1 - (az + 180) / 360) * (LANE_H - 12);
const AZ_AT = (py: number) => Math.round(Math.min(180, Math.max(-180, (1 - (py - 6) / (LANE_H - 12)) * 360 - 180)));
const EL_Y = (el: number) => 6 + (1 - (el + 40) / 130) * (LANE_H - 12);
const DIST_Y = (d: number) => 6 + (1 - Math.log(d / 0.3) / Math.log(10 / 0.3)) * (LANE_H - 12);
const azText = (a: number) => (Math.abs(a) < 0.5 ? "ahead" : Math.abs(a) > 179.5 ? "behind" : `${Math.round(Math.abs(a))}° ${a < 0 ? "left" : "right"}`);

function BinauralRow(props: AutomationProps & { strip: Track; width: number }) {
  const { project: p, view, strip, width } = props;
  const c = useRef<HTMLCanvasElement>(null);
  const pos = positionOf(strip);
  const base: readonly PlacePoint[] = pos.active >= 0 ? (pos.passes[pos.active] ?? []) : (pos.passes[pos.passes.length - 1] ?? []);
  const [draft, setDraft] = useState<readonly PlacePoint[] | null>(null);
  const [pick, setPick] = useState<number | null>(null);
  const drag = useRef<{ x: number; y: number; on: number | null; moved: boolean } | null>(null);
  const points = draft ?? base;
  const name = `Binaural position · ${strip.name}`;
  const here = placeAt(base, view.playhead);
  const hue = `var(--md-hue-${strip.hue % 8})`;
  useEffect(() => setPick(null), [p]);

  useEffect(() => {
    const cv = c.current;
    const g = cv && setup(cv, width, LANE_H);
    if (!g) return;
    const css = getComputedStyle(cv!);
    const v = (n: string) => css.getPropertyValue(n).trim();
    const to = tAt(p, view, width);
    g.strokeStyle = v("--md-line");
    g.lineWidth = 1;
    for (const l of gridLines(p, view.pps, view.t0, to)) {
      if (l.kind === "sub") continue;
      const x = Math.round(xOf(p, view, l.t)) + 0.5;
      g.globalAlpha = l.kind === "bar" ? 0.9 : 0.4;
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, LANE_H);
      g.stroke();
    }
    g.globalAlpha = 1;
    g.setLineDash([3, 4]);
    g.beginPath();
    g.moveTo(0, AZ_Y(0) + 0.5);
    g.lineTo(width, AZ_Y(0) + 0.5);
    g.stroke();
    const colour = v(`--md-hue-${strip.hue % 8}`) || v("--md-blue");
    const line = (yOf: (q: PlacePoint) => number, dash: number[], w: number, alpha: number) => {
      if (!points.length) return;
      g.setLineDash(dash);
      g.globalAlpha = alpha;
      g.strokeStyle = colour;
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(0, yOf(points[0]!));
      for (const q of points) g.lineTo(xOf(p, view, q.at), yOf(q));
      g.lineTo(width, yOf(points[points.length - 1]!));
      g.stroke();
      g.globalAlpha = 1;
      g.setLineDash([]);
    };
    line((q) => DIST_Y(q.dist), [1, 3], 1.5, 0.6);
    line((q) => EL_Y(q.el), [5, 4], 1.5, 0.6);
    line((q) => AZ_Y(q.az), [], 2, 1);
    points.forEach((q, i) => {
      const x = xOf(p, view, q.at);
      if (x < -8 || x > width + 8) return;
      g.beginPath();
      g.arc(x, AZ_Y(q.az), pick === i ? 5.5 : 4, 0, Math.PI * 2);
      g.fillStyle = pick === i ? v("--md-text") : colour;
      g.fill();
      g.strokeStyle = v("--md-bg");
      g.lineWidth = 1.5;
      g.stroke();
    });
    const ph = xOf(p, view, view.playhead);
    g.fillStyle = v("--md-text");
    g.fillRect(Math.round(ph), 0, 1, LANE_H);
  });

  const commit = (label: string, next: readonly PlacePoint[]) => {
    const why = props.onEdit(`${label} · ${name}`, (q) => setMotionPoints(q, strip.id, next));
    if (why) props.onSay(why, true);
  };
  const local = (e: { clientX: number; clientY: number }) => {
    const r = c.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const hit = (x: number, py: number) => {
    let best: number | null = null;
    let bd = HIT_PX;
    base.forEach((q, i) => {
      const d = Math.hypot(xOf(p, view, q.at) - x, AZ_Y(q.az) - py);
      if (d <= bd) {
        bd = d;
        best = i;
      }
    });
    return best;
  };
  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const { x, y: py } = local(e);
    const on = hit(x, py);
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    drag.current = { x, y: py, on, moved: false };
    setPick(on);
  };
  const moved = (e: RPointerEvent<HTMLCanvasElement>): PlacePoint[] | null => {
    const d = drag.current;
    if (!d || d.on === null) return null;
    const { x, y: py } = local(e);
    const lead = base[d.on]!;
    let at = e.shiftKey ? lead.at : Math.max(0, lead.at + tAt(p, view, x) - tAt(p, view, d.x));
    if (!e.shiftKey && !(e.metaKey || e.ctrlKey)) at = snapToLine(p, view.pps, at);
    const az = AZ_AT(AZ_Y(lead.az) + py - d.y);
    return base.map((q, i) => (i === d.on ? { ...q, at: samples(at), az } : q)).sort((a, b) => a.at - b.at);
  };
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d) return;
    const { x, y: py } = local(e);
    if (!d.moved && Math.abs(x - d.x) < DRAG_PX && Math.abs(py - d.y) < DRAG_PX) return;
    d.moved = true;
    const next = moved(e);
    if (next) setDraft(next);
  };
  const up = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const { x, y: py } = local(e);
    if (d.on === null && !d.moved) {
      const raw = Math.max(0, tAt(p, view, x));
      const at = samples(e.metaKey || e.ctrlKey ? raw : snapToLine(p, view.pps, raw));
      commit("Add point", [...base, { ...placeAt(base, at), az: AZ_AT(py), at }]);
      return;
    }
    if (d.moved && d.on !== null) {
      const next = moved(e);
      setDraft(null);
      if (next) commit("Move point", next);
    }
  };
  const key = (e: KeyboardEvent<HTMLCanvasElement>) => {
    const own = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if ((e.key === "Delete" || e.key === "Backspace") && pick !== null) {
      own();
      commit("Delete point", base.filter((_, i) => i !== pick));
    } else if (e.key === "Enter") {
      own();
      const at = samples(Math.max(0, snapToLine(p, view.pps, view.playhead)));
      commit("Add point", [...base, { ...placeAt(base, at), at }]);
    } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.altKey && base.length) {
      own();
      const step = e.key === "ArrowLeft" ? -1 : 1;
      const from = pick ?? (step < 0 ? base.length : -1);
      const next = Math.min(base.length - 1, Math.max(0, from + step));
      setPick(next);
      props.onView({ ...view, playhead: base[next]!.at });
    } else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && pick !== null) {
      own();
      const d = (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 15 : 3);
      const keep = pick;
      commit("Move point", base.map((q, i) => (i === pick ? { ...q, az: Math.min(180, Math.max(-180, q.az + d)) } : q)));
      setPick(keep);
    }
  };
  return (
    <div className="md-row md-lane" role="listitem" style={{ gap: 0, alignItems: "stretch" }} data-testid="binaural-lane">
      <div className="md-lane-head" style={{ width: COLUMN_W, borderLeft: `4px solid ${hue}` }} data-guide="auto-binaural">
        <div style={{ fontWeight: 600 }}>Binaural position</div>
        <div className="md-hint">{strip.name}{pos.active < 0 ? " · not playing (PAN+ Pass: None)" : ""}</div>
        <div className="md-hint" style={{ fontFamily: "var(--md-mono)" }} data-testid="binaural-value">{azText(here.az)} · {Math.round(here.el)}° up · {here.dist.toFixed(1)} m</div>
        <div className="md-hint">Solid angle · dashed height · dotted distance</div>
      </div>
      <canvas
        ref={c}
        style={{ width, height: LANE_H }}
        tabIndex={0}
        role="application"
        aria-label={`${name}: ${points.length} point${points.length === 1 ? "" : "s"}; at the playhead ${azText(here.az)}, ${Math.round(here.el)} degrees up, ${here.dist.toFixed(1)} metres. Click adds a point, drag moves one; arrows pick and turn points, Return adds one at the playhead, Delete removes.`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onKeyDown={key}
      />
    </div>
  );
}
