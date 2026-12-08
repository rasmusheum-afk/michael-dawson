// Smart-rider (docs/spec/modules/smart-rider.md; draft pp. 67–69). The engine finds the events and
// their rides at unit strength; this file turns them into the ride the fader lane carries: scaled
// by Intensity and each detector's trim, held within Range, with pinned regions kept exactly as
// they were left (p. 68). Edits are stored relative to 0 dB, so a ride behaves the same at any
// fader setting (p. 68, "Fader versus curve").
import { withModule } from "./desk.ts";
import { refuse, type Edit, type LanePoint, type Project, type RideDetectorName, type RidePin, type RiderModule } from "./model.ts";
import { samples } from "./samples.ts";

/** One ride Smart-rider found, as the engine reports it (samples of the project, dB at unit
 *  strength): zero at `lead`, `depthDb` from `start` to `end`, zero again at `tail`. */
export interface RideEvent {
  readonly kind: "pop" | "click" | "sibilant" | "breath" | "phrase";
  readonly lead: number;
  readonly start: number;
  readonly end: number;
  readonly tail: number;
  readonly depthDb: number;
}

export const RIDE_KIND_NAMES: Readonly<Record<RideEvent["kind"], string>> = { pop: "Pop", click: "Click", sibilant: "Sibilant", breath: "Breath", phrase: "Phrase" };

/** A time as m:ss.hh, as the events list shows it. */
export function rideClock(at: number, rate: number): string {
  const s = at / rate;
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(2).padStart(5, "0")}`;
}

/** Which detector wrote an event (p. 68: transients, non-tonal, tonal leveling). */
export function detectorOf(kind: RideEvent["kind"]): RideDetectorName {
  return kind === "pop" || kind === "click" ? "transients" : kind === "phrase" ? "tonal" : "nontonal";
}

export const RIDER_DEFAULTS = {
  intensity: 1,
  rangeDb: 12,
  transients: { on: true, sensitivity: 0.5, trim: 1 },
  nontonal: { on: true, sensitivity: 0.5, trim: 1 },
  tonal: { on: true, sensitivity: 0.5, trim: 1 },
} as const;

export const RIDER_INTENSITY_MAX = 2;
export const RIDER_RANGE_DB: readonly [number, number] = [1, 24];

/** The same checks as the window's, so a file cannot hold what the window would refuse. */
export function checkRider(m: Omit<RiderModule, "id" | "kind" | "bypass">): string | null {
  if (!(m.intensity >= 0 && m.intensity <= RIDER_INTENSITY_MAX)) return "Intensity goes from 0 to 200 %.";
  if (!(m.rangeDb >= RIDER_RANGE_DB[0] && m.rangeDb <= RIDER_RANGE_DB[1])) return `Range goes from ${RIDER_RANGE_DB[0]} to ${RIDER_RANGE_DB[1]} dB.`;
  for (const d of [m.transients, m.nontonal, m.tonal]) {
    if (!(d.sensitivity >= 0 && d.sensitivity <= 1)) return "A detector's Sensitivity goes from 0 to 100 %.";
    if (!(d.trim >= 0 && d.trim <= 2)) return "A detector's own intensity goes from 0 to 200 %.";
  }
  let last = -1;
  for (const p of [...m.pins].sort((a, b) => a.from - b.from)) {
    if (!(p.to > p.from)) return "A pinned region ends after it starts.";
    if (p.from <= last) return "Pinned regions do not overlap.";
    last = p.to;
    for (const q of p.points) {
      if (q.at < p.from || q.at > p.to) return "A pinned region's points lie inside it.";
      if (!(Math.abs(q.db) <= RIDER_RANGE_DB[1])) return `A ride goes from −${RIDER_RANGE_DB[1]} to +${RIDER_RANGE_DB[1]} dB.`;
    }
  }
  return null;
}

type RiderSettings = Pick<RiderModule, "intensity" | "rangeDb" | "transients" | "nontonal" | "tonal">;

/** Change Smart-rider's dials and switches. Pinned regions stay as they are. */
export function setRider(p: Project, stripId: string, moduleId: string, patch: Partial<RiderSettings>): Edit {
  return withModule(p, stripId, moduleId, (m) => {
    if (m.kind !== "rider") return "That module is not Smart-rider.";
    const next = { ...m, ...patch };
    const why = checkRider(next);
    if (why) return why;
    return JSON.stringify(next) === JSON.stringify(m) ? m : next;
  });
}

/** One event's ride at time t, at unit strength. */
function shape(e: RideEvent, t: number): number {
  if (t <= e.lead || t >= e.tail) return 0;
  if (t < e.start) return (e.depthDb * (t - e.lead)) / (e.start - e.lead);
  if (t <= e.end) return e.depthDb;
  return (e.depthDb * (e.tail - t)) / (e.tail - e.end);
}

function scaleOf(m: RiderModule, e: RideEvent): number {
  const d = m[detectorOf(e.kind)];
  return d.on ? m.intensity * d.trim : 0;
}

/** The ride of the events alone (no pins): their scaled trapezoids added, held within Range. */
export function unpinnedRide(m: RiderModule, events: readonly RideEvent[], skip?: RideEvent): LanePoint[] {
  const live = events.filter((e) => e !== skip && scaleOf(m, e) !== 0 && e.tail > e.lead);
  const times = [...new Set(live.flatMap((e) => [e.lead, e.start, e.end, e.tail]))].sort((a, b) => a - b);
  const out: LanePoint[] = [];
  for (const t of times) {
    // Added in the events' order, so the sum is the same every time.
    let v = 0;
    for (const e of live) if (e.lead < t && t < e.tail) v += scaleOf(m, e) * shape(e, t);
    v = Math.max(-m.rangeDb, Math.min(m.rangeDb, v));
    out.push({ at: samples(Math.max(0, Math.round(t))), db: v });
  }
  // Two times that round to one sample keep the later value.
  return out.filter((q, i) => i + 1 >= out.length || out[i + 1]!.at !== q.at);
}

function valueAt(points: readonly LanePoint[], at: number): number {
  if (points.length === 0) return 0;
  if (at <= points[0]!.at) return points[0]!.db;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (at <= b.at) return b.at === a.at ? b.db : a.db + ((b.db - a.db) * (at - a.at)) / (b.at - a.at);
  }
  return points[points.length - 1]!.db;
}

/** A pinned region joins the events' ride around it over this long, so a later analysis or an
 *  Intensity change never steps the gain at its edge (half the default Reaction). */
export const PIN_JOIN_MS = 20;

/** The ride the fader lane plays (relative dB): the events' ride, with each pinned region's own
 *  points in its place, joined to the events' ride by a line over PIN_JOIN_MS either side. */
export function rideCurve(m: RiderModule, events: readonly RideEvent[], rate: number): LanePoint[] {
  const base = unpinnedRide(m, events);
  if (m.pins.length === 0) return base;
  const ramp = Math.max(1, Math.round((PIN_JOIN_MS * rate) / 1000));
  const pins = [...m.pins].sort((a, b) => a.from - b.from);
  const covered = (t: number) => pins.some((x) => t > x.from - ramp && t < x.to + ramp);
  const out: LanePoint[] = base.filter((q) => !covered(q.at));
  for (const x of pins) {
    const before = x.from - ramp;
    const after = x.to + ramp;
    // Where two pins are closer than the join, the second's join starts at the first's end.
    if (before >= 0 && !pins.some((y) => y !== x && before <= y.to && before >= y.from)) out.push({ at: samples(before), db: valueAt(base, before) });
    out.push(...(x.points.length ? x.points : [{ at: x.from, db: 0 }, { at: x.to, db: 0 }]));
    if (!pins.some((y) => y !== x && after >= y.from && after <= y.to)) out.push({ at: samples(after), db: valueAt(base, after) });
  }
  out.sort((a, b) => a.at - b.at);
  return out.filter((q, i) => i === 0 || out[i - 1]!.at !== q.at);
}

/** The ride between two times, as points (both ends included). */
function slice(points: readonly LanePoint[], from: number, to: number): LanePoint[] {
  const mid = points.filter((q) => q.at > from && q.at < to);
  return [{ at: samples(from), db: valueAt(points, from) }, ...mid, { at: samples(to), db: valueAt(points, to) }];
}

/** Whether a pinned region covers an event's ride. */
export function isPinned(m: RiderModule, e: RideEvent): boolean {
  return m.pins.some((x) => x.from <= e.lead && x.to >= e.tail);
}

/** Pin a region with these points; a pin it overlaps is joined into it, keeping that pin's
 *  points outside the new span. */
export function pinRegion(p: Project, stripId: string, moduleId: string, from: number, to: number, points: readonly LanePoint[]): Edit {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to <= from) return refuse("A pinned region needs a start before its end, in whole samples.");
  return withModule(p, stripId, moduleId, (m) => {
    if (m.kind !== "rider") return "That module is not Smart-rider.";
    const over = m.pins.filter((x) => x.to >= from && x.from <= to);
    const lo = Math.min(from, ...over.map((x) => x.from));
    const hi = Math.max(to, ...over.map((x) => x.to));
    const kept = over.flatMap((x) => x.points.filter((q) => q.at < from || q.at > to));
    const pts = [...kept, ...points.map((q) => ({ at: samples(Math.round(q.at)), db: Math.round(q.db * 100) / 100 }))].sort((a, b) => a.at - b.at);
    const pin: RidePin = { from: samples(lo), to: samples(hi), points: pts };
    const next = { ...m, pins: [...m.pins.filter((x) => !over.includes(x)), pin].sort((a, b) => a.from - b.from) };
    const why = checkRider(next);
    return why ?? next;
  });
}

/** Enter: accept an event's ride as it plays now, pinned (p. 69). */
export function acceptEvent(p: Project, stripId: string, m: RiderModule, events: readonly RideEvent[], e: RideEvent): Edit {
  if (isPinned(m, e)) return refuse("That ride is already pinned. ⌥-click its bar to give it back to Smart-rider.");
  return pinRegion(p, stripId, m.id, Math.round(e.lead), Math.round(e.tail), slice(rideCurve(m, events, p.rate), e.lead, e.tail));
}

/** Delete: dismiss an event, pinned without its ride, so Smart-rider does not put it back (p. 68). */
export function dismissEvent(p: Project, stripId: string, m: RiderModule, events: readonly RideEvent[], e: RideEvent): Edit {
  if (isPinned(m, e)) return refuse("That ride is already pinned. ⌥-click its bar to give it back to Smart-rider.");
  return pinRegion(p, stripId, m.id, Math.round(e.lead), Math.round(e.tail), slice(unpinnedRide(m, events, e), e.lead, e.tail));
}

/** A hand edit: an event's ride set to `depthDb` at its deepest, pinned. */
export function setEventDepth(p: Project, stripId: string, m: RiderModule, events: readonly RideEvent[], e: RideEvent, depthDb: number): Edit {
  if (!(Math.abs(depthDb) <= m.rangeDb)) return refuse(`This ride goes from −${m.rangeDb} to +${m.rangeDb} dB (Range).`);
  const others = unpinnedRide(m, events, e);
  const one = (t: number) => (e.depthDb === 0 ? 0 : (shape(e, t) / e.depthDb) * depthDb);
  const pts = [e.lead, e.start, e.end, e.tail].map((t) => ({ at: samples(Math.round(t)), db: valueAt(others, t) + one(t) }));
  const within = others.filter((q) => q.at > e.lead && q.at < e.tail && !pts.some((x) => x.at === q.at)).map((q) => ({ at: q.at, db: q.db + one(q.at) }));
  return pinRegion(p, stripId, m.id, Math.round(e.lead), Math.round(e.tail), [...pts, ...within].sort((a, b) => a.at - b.at));
}

/** ⌥-click a pinned bar: give the region back to Smart-rider (p. 68). */
export function restorePin(p: Project, stripId: string, moduleId: string, at: number): Edit {
  return withModule(p, stripId, moduleId, (m) => {
    if (m.kind !== "rider") return "That module is not Smart-rider.";
    const pin = m.pins.find((x) => at >= x.from && at <= x.to);
    if (!pin) return "There is no pinned region there.";
    return { ...m, pins: m.pins.filter((x) => x !== pin) };
  });
}

/** The net-change readout (p. 69, Listening): how much of the time the ride is away from 0 dB, its
 *  deepest cut and its largest lift. */
export function rideStats(points: readonly LanePoint[], length: number): { readonly share: number; readonly cut: number; readonly lift: number } {
  let away = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (Math.abs(a.db) > 0.05 || Math.abs(b.db) > 0.05) away += Math.min(b.at, length) - Math.min(a.at, length);
  }
  return { share: length > 0 ? Math.min(1, away / length) : 0, cut: Math.min(0, ...points.map((q) => q.db)), lift: Math.max(0, ...points.map((q) => q.db)) };
}

/** The Smart-rider on a strip that writes its fader lane: the first one, if it is not bypassed. */
export function riderOf(t: { readonly modules: readonly { readonly kind: string }[] }): RiderModule | null {
  const m = t.modules.find((x) => x.kind === "rider") as RiderModule | undefined;
  return m && !m.bypass ? m : null;
}
