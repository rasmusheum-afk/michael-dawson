// Smart-rider's window (docs/spec/modules/smart-rider.md; draft pp. 67–69). The top line says what
// it reads and where it writes; Intensity and Range; the three detector cards with their switch,
// Sensitivity and own intensity; the Reading (the ride over the whole song, with event ticks and
// pinned regions); the net change; and the events list, the review workflow: N and P step, Return
// pins a ride as it is, Delete pins it flat, ⌥-click gives a pinned one back. Hold B to hear the
// channel without its ride, hold D to hear only what the ride removed.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { rideNode } from "@md/graph";
import {
  acceptEvent, detectorOf, laneDbAt, dismissEvent, isPinned, refuse, restorePin, rideClock, RIDE_KIND_NAMES, RIDER_RANGE_DB, setEventDepth, setRider,
  type RideDetectorName, type RideEvent, type RiderModule,
} from "@md/project";
import { NumberField, type WinProps } from "./windows.tsx";

const DETECTORS: readonly { key: RideDetectorName; name: string; colour: string; what: string }[] = [
  { key: "transients", name: "Transients", colour: "--md-amber", what: "Pops and clicks. Each dip leads its burst by the burst's own rise." },
  { key: "nontonal", name: "Non-tonal", colour: "--md-teal", what: "Sibilants and breaths, measured against the tonal level around them." },
  { key: "tonal", name: "Tonal leveling", colour: "--md-purple", what: "The Leveler: each phrase toward the whole performance's level, lowering before raising." },
];

const GLYPH: Readonly<Record<RideEvent["kind"], string>> = { pop: "P", click: "C", sibilant: "S", breath: "B", phrase: "L" };
const KINDS = ["pop", "click", "sibilant", "breath", "phrase"] as const;

const STATUS = { hatched: "Waiting to analyse: runs 250 ms after the last change.", progress: "Analysing…", outlined: "Analysing…", solid: "Ready." } as const;

/** Tick heights per detector in the Reading and the ride row, so shape tells them apart too. */
export const TICK_H: Readonly<Record<RideDetectorName, number>> = { transients: 9, nontonal: 6, tonal: 3 };

const clock = rideClock;

const sign = (db: number) => `${db > 0 ? "+" : db < 0 ? "−" : ""}${Math.abs(db).toFixed(1)}`;

export function RiderBody(p: WinProps & { m: RiderModule }) {
  const t = p.track;
  const m = p.m;
  const v = p.riderView?.(t.id) ?? null;
  const events = v?.events ?? null;
  const [filter, setFilter] = useState<RideEvent["kind"] | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  // A switched-off detector's events stay found (its switch only scales the ride) but are not listed.
  const shown = useMemo(() => (events ?? []).map((e, i) => ({ e, i })).filter((x) => m[detectorOf(x.e.kind)].on && (filter === null || x.e.kind === filter)), [events, filter, m]);
  const picked = sel !== null && events ? (events[sel] ?? null) : null;
  useEffect(() => {
    if (sel !== null && (!events || sel >= events.length)) setSel(null);
  }, [events, sel]);
  const edit = (label: string, f: Parameters<WinProps["onEdit"]>[1]) => p.onEdit(`${label} · Smart-rider · ${t.name}`, f);
  const at = (e: RideEvent) => `${RIDE_KIND_NAMES[e.kind]} at ${clock(e.start, v?.rate ?? 48_000)}`;
  const scale = (e: RideEvent) => {
    const d = m[detectorOf(e.kind)];
    return d.on ? m.intensity * d.trim : 0;
  };
  // What plays at an event: its own ride when Smart-rider's, the pinned ride when pinned.
  const played = (e: RideEvent) => Math.round((isPinned(m, e) ? (laneDbAt(v?.curve ?? [], (e.start + e.end) / 2) ?? 0) : e.depthDb * scale(e)) * 10) / 10;
  const step = (dir: 1 | -1) => {
    if (!shown.length) return;
    const k = shown.findIndex((x) => x.i === sel);
    const next = shown[k < 0 ? (dir > 0 ? 0 : shown.length - 1) : Math.max(0, Math.min(shown.length - 1, k + dir))]!;
    setSel(next.i);
    p.onSeek?.(Math.max(0, next.e.lead));
  };
  const accept = (e: RideEvent) => events && edit(`Accept ride · ${at(e)}`, (q) => acceptEvent(q, t.id, m, events, e));
  const dismiss = (e: RideEvent) => events && edit(`Dismiss ride · ${at(e)}`, (q) => dismissEvent(q, t.id, m, events, e));
  const restore = (e: RideEvent) => edit(`Give back ride at ${clock(e.start, v?.rate ?? 48_000)}`, (q) => restorePin(q, t.id, m.id, Math.round(e.start)));
  const held = useRef<string | null>(null);
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || (e.target as HTMLElement).closest("input, select, textarea")) return;
    const own = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.code === "KeyN") {
      own();
      step(1);
    } else if (e.code === "KeyP") {
      own();
      step(-1);
    } else if ((e.key === "Enter") && picked && !(e.target as HTMLElement).closest("button")) {
      own();
      accept(picked);
    } else if ((e.key === "Delete" || e.key === "Backspace") && picked) {
      own();
      if (isPinned(m, picked)) restore(picked);
      else dismiss(picked);
    } else if ((e.code === "KeyB" || e.code === "KeyD") && !e.repeat) {
      own();
      held.current = e.code;
      p.onRiderAudition?.(t.id, e.code === "KeyB" ? "bypass" : "removed");
    }
  };
  const up = (e: KeyboardEvent<HTMLDivElement>) => {
    if (held.current === e.code) {
      held.current = null;
      e.stopPropagation();
      p.onRiderAudition?.(t.id, null);
    }
  };
  useEffect(() => () => p.onRiderAudition?.(t.id, null), []); // eslint-disable-line react-hooks/exhaustive-deps
  const state = v?.state ?? p.renderState(rideNode(t.id));
  const audition = p.riderAudition?.strip === t.id ? p.riderAudition.mode : null;
  // A hold ends when its key comes up anywhere, or when the page loses focus.
  useEffect(() => {
    if (!audition) return;
    const end = () => {
      held.current = null;
      p.onRiderAudition?.(t.id, null);
    };
    const keyup = (e: globalThis.KeyboardEvent) => {
      if (e.code === "KeyB" || e.code === "KeyD" || e.code === "Space" || e.code === "Enter") end();
    };
    const hidden = () => document.hidden && end();
    window.addEventListener("keyup", keyup, true);
    window.addEventListener("blur", end);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("keyup", keyup, true);
      window.removeEventListener("blur", end);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [audition]); // eslint-disable-line react-hooks/exhaustive-deps
  const hold = (mode: "bypass" | "removed") => ({
    onPointerDown: (e: RPointerEvent<HTMLButtonElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      p.onRiderAudition?.(t.id, mode);
    },
    onPointerUp: () => p.onRiderAudition?.(t.id, null),
    onPointerCancel: () => p.onRiderAudition?.(t.id, null),
    onBlur: () => p.onRiderAudition?.(t.id, null),
    onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
      if ((e.key === " " || e.key === "Enter") && !e.repeat) {
        e.preventDefault();
        e.stopPropagation();
        p.onRiderAudition?.(t.id, mode);
      }
    },
  });
  const counts = new Map(KINDS.map((k) => [k, (events ?? []).filter((e) => e.kind === k).length]));
  return (
    <div className="md-rider" onKeyDown={key} onKeyUp={up} data-testid="rider" data-guide="smart-rider">
      <p className="md-hint" data-testid="rider-reads">Reads: after {v?.reads ?? "the clips"} · Writes: fader lane</p>
      <p className={`md-state-line md-${state}`} role="status" data-testid="rider-state">{state === "solid" && v?.curve.some((q) => q.db !== 0) ? "Ready. Ride written to the fader lane." : STATUS[state]}</p>
      <div className="md-panel">
        <NumberField refuse label="Intensity" unit="%" value={m.intensity * 100} min={0} max={200} onCommit={(x) => edit("Intensity", (q) => setRider(q, t.id, m.id, { intensity: x / 100 }))} />
        <NumberField refuse label="Range" unit="dB" value={m.rangeDb} min={RIDER_RANGE_DB[0]} max={RIDER_RANGE_DB[1]} onCommit={(x) => edit("Range", (q) => setRider(q, t.id, m.id, { rangeDb: x }))} />
      </div>
      <div className="md-rider-cards">
        {DETECTORS.map((d) => {
          const x = m[d.key];
          return (
            <section key={d.key} className={`md-rider-card${x.on ? "" : " md-off"}`} style={{ ["--c" as string]: `var(${d.colour})` }} aria-label={d.name} aria-description={d.what} title={d.what}>
              <div className="md-rider-card-head">
                <b>{d.name}</b>
                <button className="md-wb" aria-pressed={x.on} aria-label={`${d.name} detector`} data-testid={`rider-on-${d.key}`} onClick={() => edit(`${x.on ? "Switch off" : "Switch on"} ${d.name}`, (q) => setRider(q, t.id, m.id, { [d.key]: { ...x, on: !x.on } }))}>{x.on ? "On" : "Off"}</button>
              </div>
              <NumberField refuse label="Sensitivity" unit="%" name={`${d.name} sensitivity`} value={x.sensitivity * 100} min={0} max={100} onCommit={(s) => edit(`${d.name} sensitivity`, (q) => setRider(q, t.id, m.id, { [d.key]: { ...x, sensitivity: s / 100 } }))} />
              <NumberField refuse label="Own intensity" unit="%" name={`${d.name} own intensity`} value={x.trim * 100} min={0} max={200} onCommit={(s) => edit(`${d.name} own intensity`, (q) => setRider(q, t.id, m.id, { [d.key]: { ...x, trim: s / 100 } }))} />
            </section>
          );
        })}
      </div>
      <Reading {...p} m={m} sel={picked} onPick={(i) => setSel(i)} />
      <p className="md-hint" data-testid="rider-net">
        {v && events ? `Riding ${Math.round(v.stats.share * 100)} % of the time · deepest cut ${sign(v.stats.cut)} dB · largest lift ${sign(v.stats.lift)} dB` : "The net change shows once the analysis is in."}
      </p>
      <div className="md-row" style={{ gap: 6 }}>
        <button className="md-wb" aria-pressed={audition === "bypass"} data-testid="rider-hold-b" {...hold("bypass")}>Hold B: without the ride</button>
        <button className="md-wb" aria-pressed={audition === "removed"} data-testid="rider-hold-d" {...hold("removed")}>Hold D: only what it removes</button>
      </div>
      <div className="md-row md-rider-chips" role="group" aria-label="Show events">
        <button className="md-wb" aria-pressed={filter === null} onClick={() => setFilter(null)}>All {events?.length ?? 0}</button>
        {KINDS.map((k) => (
          <button key={k} className="md-wb" aria-pressed={filter === k} data-testid={`rider-chip-${k}`} onClick={() => setFilter(filter === k ? null : k)}>{RIDE_KIND_NAMES[k]}s {counts.get(k)}</button>
        ))}
      </div>
      <div className="md-rider-list" role="listbox" tabIndex={0} aria-label="Events. N and P step, Return pins the ride as it is, Delete pins it flat or gives a pinned one back." data-testid="rider-events" aria-activedescendant={sel !== null ? `ride-ev-${sel}` : undefined}>
        {events === null && <p className="md-hint">No events yet: the analysis runs after the channel's audio is in.</p>}
        {shown.map(({ e, i }) => {
          const pinned = isPinned(m, e);
          return (
            <div
              key={i}
              id={`ride-ev-${i}`}
              role="option"
              aria-selected={sel === i}
              className={`md-rider-row${sel === i ? " md-sel" : ""}`}
              data-kind={e.kind}
              data-pinned={pinned}
              onClick={(ev) => {
                if (ev.altKey && pinned) return restore(e);
                setSel(i);
                p.onSeek?.(Math.max(0, e.lead));
              }}
            >
              <span className="md-mono">{clock(e.start, v?.rate ?? 48_000)}</span>
              <span className="md-rider-glyph" style={{ color: `var(${DETECTORS.find((d) => d.key === detectorOf(e.kind))!.colour})` }} aria-hidden="true">{GLYPH[e.kind]}</span>
              <span>{RIDE_KIND_NAMES[e.kind]}</span>
              <span className="md-mono">{sign(played(e))} dB</span>
              <span>{pinned ? "📌 pinned" : ""}</span>
            </div>
          );
        })}
      </div>
      {picked && events && (
        <div className="md-row md-rider-picked" data-testid="rider-picked">
          <span>{at(picked)}</span>
          <NumberField refuse label="Ride at its deepest" unit="dB" value={played(picked)} min={-m.rangeDb} max={m.rangeDb} onCommit={(x) => edit(`Ride · ${at(picked)}`, (q) => setEventDepth(q, t.id, m, events, picked, x))} />
          {isPinned(m, picked) ? (
            <button className="md-wb" onClick={() => restore(picked)}>Give back to Smart-rider</button>
          ) : (
            <>
              <button className="md-wb" onClick={() => accept(picked)}>Accept (Return)</button>
              <button className="md-wb" onClick={() => dismiss(picked)}>Dismiss (Delete)</button>
            </>
          )}
        </div>
      )}
      <p className="md-hint">A fader is broadband: a dip on a sibilant dips everything sounding then. For a long “sss” a de-esser stays more surgical.</p>
    </div>
  );
}

/** The Reading: the ride over the whole song on the lane's own axis, cuts filled down and lifts
 *  up, event ticks above in their detector's colour, pinned regions as solid bars with a pin. */
function Reading(p: WinProps & { m: RiderModule; sel: RideEvent | null; onPick(i: number): void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const v = p.riderView?.(p.track.id) ?? null;
  const W = 600;
  const H = 96;
  const TOP = 14;
  useEffect(() => {
    const c = ref.current;
    const g = c?.getContext("2d");
    if (!c || !g || !v) return;
    const css = getComputedStyle(c);
    const col = (n: string) => css.getPropertyValue(n).trim() || "#888";
    const dpr = window.devicePixelRatio || 1;
    c.width = W * dpr;
    c.height = H * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const len = Math.max(1, v.length);
    const x = (t: number) => (t / len) * W;
    const range = p.m.rangeDb;
    const mid = TOP + (H - TOP) / 2;
    const y = (db: number) => mid - (db / range) * ((H - TOP) / 2 - 4);
    g.strokeStyle = col("--md-line");
    g.beginPath();
    g.moveTo(0, mid);
    g.lineTo(W, mid);
    g.stroke();
    g.fillStyle = col("--md-text-3");
    g.font = "10px sans-serif";
    g.fillText("0 dB (fader)", 4, mid - 3);
    // Pinned regions: a solid bar along the top with a pin mark.
    for (const pin of p.m.pins) {
      g.fillStyle = col("--md-text-2");
      g.fillRect(x(pin.from), TOP - 3, Math.max(3, x(pin.to) - x(pin.from)), 3);
      g.beginPath();
      g.arc(x(pin.from), TOP - 2, 2.5, 0, Math.PI * 2);
      g.fill();
    }
    // Event ticks above the lane.
    // Ticks differ in height by detector, and carry their glyph where there is room.
    let lastGlyph = -99;
    for (const e of v.events ?? []) {
      const dk = detectorOf(e.kind);
      if (!p.m[dk].on) continue;
      const d = DETECTORS.find((k) => k.key === dk)!;
      g.fillStyle = col(d.colour);
      const x0 = x(e.start);
      g.fillRect(x0, 0, Math.max(2, x(e.end) - x0), TICK_H[dk] + (e === p.sel ? 3 : 0));
      if (e.kind !== "phrase" && x0 - lastGlyph > 10) {
        g.font = "9px sans-serif";
        g.fillText(GLYPH[e.kind], x0 + 3, 10);
        lastGlyph = x0;
      }
    }
    // The ride.
    const pts = v.curve;
    if (pts.length) {
      g.beginPath();
      g.moveTo(0, mid);
      g.lineTo(0, y(pts[0]!.db));
      for (const q of pts) g.lineTo(x(q.at), y(q.db));
      g.lineTo(W, y(pts[pts.length - 1]!.db));
      g.lineTo(W, mid);
      g.closePath();
      g.globalAlpha = 0.35;
      g.fillStyle = col("--md-green");
      g.fill();
      g.globalAlpha = 1;
      g.strokeStyle = col("--md-green");
      g.beginPath();
      g.moveTo(0, y(pts[0]!.db));
      for (const q of pts) g.lineTo(x(q.at), y(q.db));
      g.lineTo(W, y(pts[pts.length - 1]!.db));
      g.stroke();
    }
    g.strokeStyle = col("--md-text");
    g.beginPath();
    g.moveTo(x(p.playhead), 0);
    g.lineTo(x(p.playhead), H);
    g.stroke();
  }, [v?.curve, v?.events, v?.length, p.m, p.sel, p.playhead]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <canvas
      ref={ref}
      className="md-rider-reading"
      style={{ width: W, height: H }}
      data-testid="rider-reading"
      role="img"
      aria-label={`The ride over the whole song: ${v?.events?.length ?? 0} events, ${p.m.pins.length} pinned regions. Ticks: tallest for pops and clicks, middle for sibilants and breaths, lowest for phrases. Click to move the playhead or pick an event; ⌥-click a pinned region to give it back.`}
      onClick={(e) => {
        if (!v) return;
        const cv = e.currentTarget;
        const r = cv.getBoundingClientRect();
        const px = e.clientX - r.left - cv.clientLeft;
        const at = Math.round((px / W) * v.length);
        const near = (Math.max(4, 0) / W) * v.length; // 4 px either side
        const pin = p.m.pins.find((x) => at >= x.from - near && at <= x.to + near);
        if (e.altKey) {
          p.onEdit(`Give back ride at ${clock(pin?.from ?? at, v.rate)} · Smart-rider · ${p.track.name}`, (q) => (pin ? restorePin(q, p.track.id, p.m.id, pin.from) : refuse("There is no pinned region there.")));
          return;
        }
        // The nearest event's tick within 4 px picks it.
        let best = -1;
        let gap = near;
        (v.events ?? []).forEach((x, i) => {
          if (x.kind === "phrase" || !p.m[detectorOf(x.kind)].on) return;
          const d = at < x.start ? x.start - at : at > x.end ? at - x.end : 0;
          if (d <= gap) {
            gap = d;
            best = i;
          }
        });
        if (best >= 0) p.onPick(best);
        p.onSeek?.(at);
      }}
    />
  );
}
