// Smart-rider (docs/spec/modules/smart-rider.md; draft pp. 67–69). The engine finds the events and
// their rides at unit strength; this file turns them into the ride the fader lane carries: scaled
// by Intensity and each detector's trim, held within Range, with pinned regions kept exactly as
// they were left (p. 68). Edits are stored relative to 0 dB, so a ride behaves the same at any
// fader setting (p. 68, "Fader versus curve").
import { withModule } from "./desk.ts";
import { laneDbAt } from "./lanes.ts";
import { refuse, type Edit, type LanePoint, type Project, type RideDetectorName, type RidePin, type RiderLeveler, type RiderModule } from "./model.ts";
import { samples } from "./samples.ts";
import { checkFit } from "./fitted.ts";
import { checkSmart } from "./smart.ts";

/** One ride Smart-rider found, as the engine reports it (samples of the project, dB at unit
 *  strength): zero at `lead`, `depthDb` from `start` to `end`, zero again at `tail`. */
export interface RideEvent {
  readonly kind: "pop" | "click" | "sibilant" | "breath" | "phrase" | "tail";
  readonly lead: number;
  readonly start: number;
  readonly end: number;
  readonly tail: number;
  readonly depthDb: number;
  /** What the engine reported, when `depthDb` has been set from it by the Smart-rider's Balance
   *  or Tail-lift (`shownEvents`). */
  readonly raw?: number;
}

export const RIDE_KIND_NAMES: Readonly<Record<RideEvent["kind"], string>> = { pop: "Pop", click: "Click", sibilant: "Sibilant", breath: "Breath", phrase: "Phrase", tail: "Tail" };

/** Balance tonal and non-tonal's default: sibilants held 10 dB under the singing (owner's list,
 *  2026-12-20: duck "a little extra gain for sibilance and breaths"). */
export const RIDER_BALANCE_DB = 10;
export const RIDER_BALANCE_RANGE: readonly [number, number] = [0, 24];
/** Breaths are held this much further down than sibilants. */
export const RIDER_BREATH_EXTRA_DB = 6;
/** Tail-lift's default and range, dB. */
export const RIDER_TAIL_LIFT_DB = 2;
export const RIDER_TAIL_LIFT_RANGE: readonly [number, number] = [0, 6];

/** The events as the ride uses them. With Balance (owner's list, 2026-12-20) a sibilant's or a
 *  breath's level against the singing becomes its dip: down to `balanceDb` under it (breaths 6 dB
 *  further), none when it is already there; a phrase tail is lifted by its shortfall, up to
 *  `tailLiftDb`. Events already set (`raw`) and those of an older Smart-rider pass as they are. */
export function shownEvents(m: RiderModule, events: readonly RideEvent[]): RideEvent[] {
  const out: RideEvent[] = [];
  for (const e of events) {
    if (e.raw !== undefined) {
      out.push(e);
      continue;
    }
    if (e.kind === "tail") {
      const lift = Math.min(m.tailLiftDb ?? 0, e.depthDb);
      if (lift >= 0.1) out.push({ ...e, depthDb: lift, raw: e.depthDb });
      continue;
    }
    if (m.balanceDb !== undefined && (e.kind === "sibilant" || e.kind === "breath")) {
      const over = e.depthDb + m.balanceDb + (e.kind === "breath" ? RIDER_BREATH_EXTRA_DB : 0);
      const dip = -Math.min(12, Math.max(0, over));
      if (dip <= -0.5) out.push({ ...fastDrop(m, e), depthDb: dip, raw: e.depthDb });
      continue;
    }
    out.push(e);
  }
  return out;
}

/** A sibilant's or breath's ramps at the Smart-rider's own drop (version 8): the engine's ramps
 *  scaled from its 20 ms to `dropMs`, in whole samples, so the dip is reached as the sound starts. */
function fastDrop(m: RiderModule, e: RideEvent): RideEvent {
  if (m.dropMs === undefined || m.dropMs === ENGINE_DROP_MS) return e;
  const lead = e.start - Math.round(((e.start - e.lead) * m.dropMs) / ENGINE_DROP_MS);
  const tail = e.end + Math.round(((e.tail - e.end) * m.dropMs) / ENGINE_DROP_MS);
  return { ...e, lead: Math.max(0, lead), tail };
}

/** A time as m:ss.hh, as the events list shows it. */
export function rideClock(at: number, rate: number): string {
  const s = at / rate;
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(2).padStart(5, "0")}`;
}

/** Which detector wrote an event (p. 68: transients, non-tonal, tonal leveling). */
export function detectorOf(kind: RideEvent["kind"]): RideDetectorName {
  return kind === "pop" || kind === "click" ? "transients" : kind === "phrase" || kind === "tail" ? "tonal" : "nontonal";
}

export const RIDER_DEFAULTS = {
  intensity: 1,
  rangeDb: 12,
  transients: { on: true, sensitivity: 0.5, trim: 1 },
  nontonal: { on: true, sensitivity: 0.5, trim: 1 },
  tonal: { on: true, sensitivity: 0.5, trim: 1 },
} as const;

/** The loudness leveler artifact's defaults, for every new Smart-rider (owner's notes, 2026-12-10). */
export const LEVELER_DEFAULTS: RiderLeveler = { deviation: 3, spacingMs: 10, tension: 1, lookaheadMs: 10, windowMs: 400 };

/** A new Smart-rider's Leveler (owner's list, 2026-12-20: "by default somewhat slower, and work in
 *  tandem with the compressor"): curve points 40 ms apart and 20 ms of look-ahead, so it rides
 *  phrases and words, not syllables, and leaves the fast work to the Compressor. */
export const LEVELER_NEW: RiderLeveler = { ...LEVELER_DEFAULTS, spacingMs: 100, lookaheadMs: 100 };
/** Revision 7's new Leveler (40 ms points, 20 ms of look-ahead), now Speed's Medium. */
export const LEVELER_R7: RiderLeveler = { ...LEVELER_DEFAULTS, spacingMs: 40, lookaheadMs: 20 };

/** Sibilance and breaths' drop (owner's list for version 8: "faster drops for non-tonal … ~10 ms
 *  with 10 ms lookahead"): the dip falls in this many ms, reached as the sound starts, and comes
 *  back as fast. Older Smart-riders (no `dropMs`) keep the engine's 20 ms. */
export const RIDER_DROP_MS = 10;
/** The engine's own drop for sibilants and breaths, ms (half its 40 ms reaction). */
export const ENGINE_DROP_MS = 20;

/** Speed's three choices: curve point spacing and look-ahead. */
export const RIDER_SPEEDS: readonly { readonly name: "Slow" | "Medium" | "Fast"; readonly spacingMs: number; readonly lookaheadMs: number }[] = [
  { name: "Slow", spacingMs: 100, lookaheadMs: 100 },
  { name: "Medium", spacingMs: 40, lookaheadMs: 20 },
  { name: "Fast", spacingMs: 10, lookaheadMs: 10 },
];

/** A new Smart-rider's Range: the most the Leveler asks of any millisecond (the artifact's ±18 dB). */
export const LEVELER_RANGE_DB = 18;

/** The artifact's ranges, in its words. */
export function checkLeveler(l: RiderLeveler): string | null {
  const whole = (v: number, lo: number, hi: number) => Number.isInteger(v) && v >= lo && v <= hi;
  if (!(l.deviation >= 1.5 && l.deviation <= 8)) return "Leveling amount goes from ÷1.5 to ÷8.";
  if (!whole(l.spacingMs, 2, 200)) return "Curve point spacing goes from 2 to 200 ms, in whole milliseconds.";
  if (!(l.tension >= 0 && l.tension <= 1.5)) return "Curve smoothness goes from 0 to 1.5.";
  if (!whole(l.lookaheadMs, 0, 200)) return "Look-ahead goes from 0 to 200 ms, in whole milliseconds.";
  if (!whole(l.windowMs, 100, 400)) return "The loudness window goes from 100 to 400 ms, in whole milliseconds.";
  return null;
}

export const RIDER_INTENSITY_MAX = 2;
export const RIDER_RANGE_DB: readonly [number, number] = [1, 24];

/** The same checks as the window's, so a file cannot hold what the window would refuse. */
export function checkRider(m: Omit<RiderModule, "id" | "kind" | "bypass">): string | null {
  if (m.smart) {
    const why = checkSmart(m.smart);
    if (why) return why;
  }
  if (m.fit) {
    const why = checkFit(m.fit);
    if (why) return why;
  }
  if (!(m.intensity >= 0 && m.intensity <= RIDER_INTENSITY_MAX)) return "Amount goes from 0 to 200 %.";
  if (!(m.rangeDb >= RIDER_RANGE_DB[0] && m.rangeDb <= RIDER_RANGE_DB[1])) return `Range goes from ${RIDER_RANGE_DB[0]} to ${RIDER_RANGE_DB[1]} dB.`;
  if (m.balanceDb !== undefined && !(m.balanceDb >= RIDER_BALANCE_RANGE[0] && m.balanceDb <= RIDER_BALANCE_RANGE[1])) return `Balance goes from ${RIDER_BALANCE_RANGE[0]} to ${RIDER_BALANCE_RANGE[1]} dB under the singing.`;
  if (m.dropMs !== undefined && !(Number.isInteger(m.dropMs) && m.dropMs >= 2 && m.dropMs <= ENGINE_DROP_MS)) return `The drop for sibilance and breaths goes from 2 to ${ENGINE_DROP_MS} ms, in whole milliseconds.`;
  if (m.tailLiftDb !== undefined && !(m.tailLiftDb >= RIDER_TAIL_LIFT_RANGE[0] && m.tailLiftDb <= RIDER_TAIL_LIFT_RANGE[1])) return `Tail-lift goes from ${RIDER_TAIL_LIFT_RANGE[0]} to ${RIDER_TAIL_LIFT_RANGE[1]} dB.`;
  if (m.leveler) {
    const why = checkLeveler(m.leveler);
    if (why) return why;
  }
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

type RiderSettings = Pick<RiderModule, "intensity" | "rangeDb" | "transients" | "nontonal" | "tonal" | "leveler" | "balanceDb" | "tailLiftDb" | "dropMs">;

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

/** The Leveler's gain curve as Smart-rider made it (owner's loudness leveler artifact,
 *  2026-12-10): dB at the start of every millisecond from the song's start, one more value than
 *  there are milliseconds, at the project's rate. */
export interface RideLevel {
  readonly gain: ArrayLike<number>;
  readonly rate: number;
}

/** How much of the Leveler's curve the ride carries: Intensity times its own intensity, none when
 *  it is switched off or the Smart-rider has the phrase Leveler from before. */
function levelScale(m: RiderModule): number {
  return m.leveler && m.tonal.on ? m.intensity * m.tonal.trim : 0;
}

/** The ride without pins: the events' scaled trapezoids added, and the Leveler's curve (scaled)
 *  added to them every millisecond, held within Range. */
export function unpinnedRide(m: RiderModule, events: readonly RideEvent[], skip?: RideEvent, level?: RideLevel | null): LanePoint[] {
  const out = rideSum(m, events, skip, level).map((q) => ({ at: q.at, db: Math.max(-m.rangeDb, Math.min(m.rangeDb, q.db)) }));
  // Two times that round to one sample keep the later value.
  return out.filter((q, i) => i + 1 >= out.length || out[i + 1]!.at !== q.at);
}

/** The ride without pins before Range holds it: the events' scaled trapezoids and the Leveler's
 *  scaled curve, added. */
export function rideSum(m: RiderModule, events: readonly RideEvent[], skip?: RideEvent, level?: RideLevel | null): LanePoint[] {
  const live = shownEvents(m, events).filter((e) => e !== skip && !(skip && e.raw !== undefined && skip.raw === e.raw && skip.start === e.start && skip.kind === e.kind) && scaleOf(m, e) !== 0 && e.tail > e.lead);
  const times = [...new Set(live.flatMap((e) => [e.lead, e.start, e.end, e.tail]))].sort((a, b) => a - b);
  const ev: LanePoint[] = [];
  for (const t of times) {
    // Added in the events' order, so the sum is the same every time.
    let v = 0;
    for (const e of live) if (e.lead < t && t < e.tail) v += scaleOf(m, e) * shape(e, t);
    ev.push({ at: samples(Math.max(0, Math.round(t))), db: v });
  }
  const scale = levelScale(m);
  return level && scale !== 0 && level.gain.length > 0 ? withLevel(ev, level, scale) : ev;
}

/** The events' ride plus the Leveler's curve times `scale`, at every millisecond and every
 *  event's corner: both are straight lines between their points, so their sum is exact there. */
function withLevel(ev: readonly LanePoint[], level: RideLevel, scale: number): LanePoint[] {
  const g = level.gain;
  const n = g.length;
  const k = level.rate / 1000;
  const lt = (j: number) => Math.round(j * k);
  const out: LanePoint[] = [];
  let j = 0;
  let q = 0;
  // The Leveler's point at or before t, and the events' point at or before t.
  let pl = 0;
  let pe = -1;
  const levAt = (t: number) => {
    while (pl + 1 < n && lt(pl + 1) <= t) pl++;
    if (pl + 1 >= n) return g[n - 1]!;
    const a = lt(pl);
    const b = lt(pl + 1);
    return t <= a ? g[pl]! : g[pl]! + ((g[pl + 1]! - g[pl]!) * (t - a)) / (b - a);
  };
  const evAt = (t: number) => {
    if (ev.length === 0) return 0;
    while (pe + 1 < ev.length && ev[pe + 1]!.at <= t) pe++;
    if (pe < 0) return ev[0]!.db;
    if (pe + 1 >= ev.length) return ev[pe]!.db;
    const a = ev[pe]!;
    const b = ev[pe + 1]!;
    return b.at === a.at ? b.db : a.db + ((b.db - a.db) * (t - a.at)) / (b.at - a.at);
  };
  while (j < n || q < ev.length) {
    const a = j < n ? lt(j) : Infinity;
    const b = q < ev.length ? ev[q]!.at : Infinity;
    const t = Math.min(a, b);
    if (a === t) j++;
    if (b === t) q++;
    out.push({ at: samples(t), db: scale * levAt(t) + evAt(t) });
  }
  return out;
}

/** A ride's value at a time (0 dB with no ride), found by halving: with the Leveler a ride has a
 *  point every millisecond. */
function valueAt(points: readonly LanePoint[], at: number): number {
  return laneDbAt(points, at) ?? 0;
}

/** A pinned region joins the events' ride around it over this long, so a later analysis or an
 *  Intensity change never steps the gain at its edge (half the default Reaction). */
export const PIN_JOIN_MS = 20;

/** The ride the fader lane plays (relative dB): the events' ride, with each pinned region's own
 *  points in its place, joined to the events' ride by a line over PIN_JOIN_MS either side. */
export function rideCurve(m: RiderModule, events: readonly RideEvent[], rate: number, level?: RideLevel | null): LanePoint[] {
  const base = unpinnedRide(m, events, undefined, level);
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
export function acceptEvent(p: Project, stripId: string, m: RiderModule, events: readonly RideEvent[], e: RideEvent, level?: RideLevel | null): Edit {
  if (isPinned(m, e)) return refuse("That ride is already pinned. ⌥-click its bar to give it back to Smart-rider.");
  return pinRegion(p, stripId, m.id, Math.round(e.lead), Math.round(e.tail), slice(rideCurve(m, events, p.rate, level), e.lead, e.tail));
}

/** Delete: dismiss an event, pinned without its ride, so Smart-rider does not put it back (p. 68). */
export function dismissEvent(p: Project, stripId: string, m: RiderModule, events: readonly RideEvent[], e: RideEvent, level?: RideLevel | null): Edit {
  if (isPinned(m, e)) return refuse("That ride is already pinned. ⌥-click its bar to give it back to Smart-rider.");
  return pinRegion(p, stripId, m.id, Math.round(e.lead), Math.round(e.tail), slice(unpinnedRide(m, events, e, level), e.lead, e.tail));
}

/** A hand edit: an event's own ride set to `depthDb` at its deepest, on top of the rest of the
 *  ride there (the Leveler's curve and other events), pinned. Range holds the sum: a depth that
 *  would take the ride past it is refused, with the depths that fit. */
export function setEventDepth(p: Project, stripId: string, m: RiderModule, events: readonly RideEvent[], e: RideEvent, depthDb: number, level?: RideLevel | null): Edit {
  if (!(Math.abs(depthDb) <= m.rangeDb)) return refuse(`This ride goes from −${m.rangeDb} to +${m.rangeDb} dB (Range).`);
  const others = unpinnedRide(m, events, e, level);
  const share = (t: number) => (e.depthDb === 0 ? 0 : shape(e, t) / e.depthDb);
  const pts = [e.lead, e.start, e.end, e.tail].map((t) => ({ at: samples(Math.round(t)), db: valueAt(others, t), f: share(t) }));
  const within = others.filter((q) => q.at > e.lead && q.at < e.tail && !pts.some((x) => x.at === q.at)).map((q) => ({ at: q.at, db: q.db, f: share(q.at) }));
  const all = [...pts, ...within];
  // The depths that keep every point of the sum within Range (the rest of the ride is within it).
  let lo = -m.rangeDb;
  let hi = m.rangeDb;
  for (const q of all) {
    if (q.f <= 0) continue;
    lo = Math.max(lo, (-m.rangeDb - q.db) / q.f);
    hi = Math.min(hi, (m.rangeDb - q.db) / q.f);
  }
  const tenth = (x: number) => `${x < 0 ? "−" : x > 0 ? "+" : ""}${Math.abs(x).toFixed(1)}`;
  if (depthDb < lo - 1e-9 || depthDb > hi + 1e-9) {
    const rest = valueAt(others, (e.start + e.end) / 2);
    return refuse(`With the rest of the ride here at ${tenth(rest)} dB, this event's own ride goes from ${tenth(Math.ceil(lo * 10) / 10)} to ${tenth(Math.floor(hi * 10) / 10)} dB (Range ±${m.rangeDb} dB).`);
  }
  return pinRegion(p, stripId, m.id, Math.round(e.lead), Math.round(e.tail), all.map((q) => ({ at: q.at, db: q.db + q.f * depthDb })).sort((a, b) => a.at - b.at));
}

/** A pinned event's own ride at its deepest, read back: the ride as it plays (`curve`) less the
 *  rest of the ride there as Range holds it, from the ride without pins before Range holds it
 *  (`sum`, rideSum). It is the depth setEventDepth was given, also where the ride meets Range. */
export function pinnedDepth(m: RiderModule, e: RideEvent, sum: readonly LanePoint[], curve: readonly LanePoint[]): number {
  const mid = (e.start + e.end) / 2;
  const rest = Math.max(-m.rangeDb, Math.min(m.rangeDb, valueAt(sum, mid) - e.depthDb * scaleOf(m, e)));
  return valueAt(curve, mid) - rest;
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
  // A loop, not a spread: the Leveler's ride has a point every millisecond of the song.
  let cut = 0;
  let lift = 0;
  for (const q of points) {
    if (q.db < cut) cut = q.db;
    if (q.db > lift) lift = q.db;
  }
  return { share: length > 0 ? Math.min(1, away / length) : 0, cut, lift };
}

/** The Smart-rider on a strip that writes its fader lane: the first one, if it is not bypassed.
 *  The owner's Smart-Rider (format 43) writes a lane of its own (`smartOf`), and the
 *  fitted one (format 44) none (`fittedOf`). */
export function riderOf(t: { readonly modules: readonly { readonly kind: string }[] }): RiderModule | null {
  const m = t.modules.find((x) => x.kind === "rider") as RiderModule | undefined;
  return m && !m.bypass && !m.smart && !m.fit ? m : null;
}
