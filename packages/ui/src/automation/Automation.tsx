// The Automation room (docs/spec/modules/automation.md; draft pp. 78–79): the Deck's time axis,
// zoom and playhead with a lane under it for every automated control. Each lane head carries the
// channel's colour, the parameter, the channel and the value at the playhead. One smart tool on a
// lane: a click adds a point, a drag on a point moves it (and every picked point with it), a drag
// on empty space picks the points it covers. The magnet holds points to the grid's eighths; ⌘
// turns it off, ⇧ keeps time (only the value moves), ⌥ copies. Delete removes the picked points.
// Typing filters the lanes by name. Every change is one named step.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { addFaderLane, FADER_MAX_DB, FADER_MIN_DB, laneDbAt, samples, setLanePoints, type Edit, type Lane, type LanePoint, type Project, type Track } from "@md/project";
import { COLUMN_W, gridLines, snapToEighth, tAt, timeLabel, xOf, type DeckView } from "../deck/geometry.ts";
import { dbAt, fmtDb, posOf } from "../desk/taper.ts";

export interface AutomationProps {
  readonly project: Project;
  readonly view: DeckView;
  readonly playing: boolean;
  onView(next: DeckView): void;
  onEdit(label: string, edit: (p: Project) => Edit): string | null;
  onSay(text: string, refusal?: boolean): void;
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

type Pick = { readonly lane: string; readonly at: readonly number[] };

function rowsOf(p: Project, filter: string): Row[] {
  const f = filter.trim().toLowerCase();
  const out: Row[] = [];
  for (const s of [...p.tracks, ...p.auxes]) {
    for (const lane of s.lanes) {
      const name = `Fader · ${s.name}`;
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

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(200, el.clientWidth - COLUMN_W - 2)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const strips = [...p.tracks, ...p.auxes];
  const unlaned = strips.filter((s) => !s.lanes.some((l) => l.target === "fader"));

  return (
    <div ref={box} className="md-auto" data-testid="automation" style={{ height: "100%", display: "flex", flexDirection: "column", minHeight: 0 }}>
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
            aria-label="Add a fader lane for a channel"
            value={adding}
            data-testid="lane-add"
            onChange={(e) => {
              const id = e.currentTarget.value;
              setAdding("");
              if (!id) return;
              const s = strips.find((x) => x.id === id);
              const why = props.onEdit(`Add lane · Fader · ${s?.name ?? ""}`, (q) => addFaderLane(q, id));
              if (why) props.onSay(why, true);
            }}
          >
            <option value="">Fader of…</option>
            {unlaned.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <span className="md-hint">Click adds a point, drag moves it, drag on empty space picks points. ⌘ magnet off, ⇧ keeps time, ⌥ copies, Delete removes.</span>
      </div>
      <Ruler project={p} view={view} width={width} onView={props.onView} />
      <div style={{ overflowY: "auto", minHeight: 0, flex: 1 }} role="list" aria-label="Lanes">
        {rows.length === 0 ? (
          <p className="md-hint" style={{ padding: 16 }} data-testid="lanes-empty">
            {filter ? "No lane matches that name." : "No automated controls yet. Hold A and click a fader in the Desk, or add a lane above."}
          </p>
        ) : (
          rows.map((r) => <LaneRow key={r.lane.id} row={r} {...props} width={width} pick={pick?.lane === r.lane.id ? pick : null} onPick={setPick} />)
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
      <div style={{ width: COLUMN_W, flex: "none", fontSize: 11, color: "var(--md-text-3)", fontFamily: "var(--md-mono)" }}>{timeLabel(p, view.playhead)}</div>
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

function LaneRow(props: AutomationProps & { row: Row; width: number; pick: Pick | null; onPick(p: Pick | null): void }) {
  const { project: p, view, row, width } = props;
  const c = useRef<HTMLCanvasElement>(null);
  const [draft, setDraft] = useState<readonly LanePoint[] | null>(null);
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const drag = useRef<{ x: number; y: number; on: number | null; moved: boolean; base: readonly LanePoint[] } | null>(null);
  const points = draft ?? pointsOf(row.lane);
  const picked = new Set(props.pick?.at ?? []);
  const y = (db: number) => 6 + (1 - posOf(db)) * (LANE_H - 12);
  const dbOfY = (py: number) => Math.round(dbAt(1 - (py - 6) / (LANE_H - 12)) * 10) / 10;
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
    // 0 dB, for reference.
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
    if (why) props.onSay(why, true);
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
  const clampDb = (db: number) => Math.min(FADER_MAX_DB, Math.max(FADER_MIN_DB, db));

  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const { x, y: py } = local(e);
    const on = hit(x, py);
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    drag.current = { x, y: py, on, moved: false, base: pointsOf(row.lane) };
    if (on !== null && !picked.has(on)) props.onPick({ lane: row.lane.id, at: e.shiftKey ? [...picked, on] : [on] });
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
    if (!e.shiftKey && !(e.metaKey || e.ctrlKey)) dt = snapToEighth(p, lead.at + dt) - lead.at;
    const ddb = dbOfY(y(lead.db) + py - d.y) - lead.db;
    const shifted = sel.map((i) => ({ at: samples(Math.max(0, d.base[i]!.at + dt)), db: clampDb(Math.round((d.base[i]!.db + ddb) * 10) / 10) }));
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
      const at = e.metaKey || e.ctrlKey ? raw : snapToEighth(p, raw);
      const db = clampDb(dbOfY(py));
      commit("Add point", [...d.base, { at: samples(at), db }]);
      props.onPick(null);
      return;
    }
    if (d.on === null && marquee) {
      const [a, b] = [Math.min(marquee.x0, marquee.x1), Math.max(marquee.x0, marquee.x1)];
      const [t, bt] = [Math.min(marquee.y0, marquee.y1), Math.max(marquee.y0, marquee.y1)];
      const inside = points.map((q, i) => ({ q, i })).filter(({ q }) => xOf(p, view, q.at) >= a && xOf(p, view, q.at) <= b && y(q.db) >= t && y(q.db) <= bt).map(({ i }) => i);
      props.onPick(inside.length ? { lane: row.lane.id, at: e.shiftKey ? [...new Set([...picked, ...inside])] : inside } : null);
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
  const key = (e: KeyboardEvent<HTMLCanvasElement>) => {
    if ((e.key === "Delete" || e.key === "Backspace") && picked.size) {
      e.preventDefault();
      e.stopPropagation();
      const left = pointsOf(row.lane).filter((_, i) => !picked.has(i));
      commit(`Delete ${picked.size === 1 ? "point" : `${picked.size} points`}`, left);
      props.onPick(null);
    }
  };

  return (
    <div className="md-row md-lane" role="listitem" style={{ gap: 0, alignItems: "stretch" }} data-testid="lane">
      <div className="md-lane-head" style={{ width: COLUMN_W, borderLeft: `4px solid ${hue}` }}>
        <b>Fader</b>
        <span>{row.strip.name}</span>
        <span className="md-mono" data-testid="lane-value">{value === null ? "no points" : `${fmtDb(value)} dB`}</span>
      </div>
      <canvas
        ref={c}
        className="md-lane-canvas"
        style={{ width, height: LANE_H }}
        tabIndex={0}
        role="img"
        aria-label={`${row.name} lane, ${points.length} point${points.length === 1 ? "" : "s"}${value === null ? "" : `, ${fmtDb(value)} dB at the playhead`}. Click adds a point; Delete removes picked points.`}
        data-testid="lane-canvas"
        data-guide="lane"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onKeyDown={key}
      />
    </div>
  );
}
