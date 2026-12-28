// The owner's Smart-Rider (docs/spec/modules/smart-rider.md; the plug-in description, 2026-12-23):
// its settings and their ranges, the four dials, and the net gain lane that Write keeps and Read
// plays. The engine (crates/modules/src/smart.rs) makes the gains; this file holds what a project
// says about them. Every edit here is one named undo step where it is made.
import { withModule } from "./desk.ts";
import { type Clip, type Edit, type Project, type RiderModule, type RiderSmart, type SmartClip, type SmartCurve, type SmartDials, type SmartSettings, type SmartStage, type SmartWritten } from "./model.ts";

export const SMART_STAGES: readonly { readonly key: SmartStage; readonly name: string }[] = [
  { key: "ride", name: "Ride" }, { key: "ess", name: "Ess" }, { key: "breath", name: "Breath" }, { key: "click", name: "Click" }, { key: "pop", name: "Pop" },
];

export interface SmartSetting {
  readonly label: string;
  /** The drawer's group. */
  readonly group: "Leveler" | "Ess dip" | "Breath dip" | "Shared by ess and breath" | "Click dip" | "Pop dip";
  /** The description's tested range; a depth and Strength also go to nothing, as their dials do. */
  readonly lo: number;
  readonly hi: number;
  readonly step: number;
  readonly unit: "LU" | "dB" | "ms" | "s" | "Hz" | "kHz" | "%" | "";
  readonly log?: true;
  /** What it does, in the description's words. */
  readonly does: string;
}

/** "Processing settings in detail", in the description's order. */
export const SMART_SETTINGS: Readonly<Record<keyof SmartSettings, SmartSetting>> = {
  target: { label: "Target", group: "Leveler", lo: -7, hi: 1, step: 0.1, unit: "LU", does: "Where the ride is neutral, against the channel's average loudness." },
  strength: { label: "Strength", group: "Leveler", lo: 0, hi: 1, step: 0.01, unit: "%", does: "The share of the distance to the target that is corrected." },
  dead: { label: "Dead zone", group: "Leveler", lo: 0, hi: 4, step: 0.1, unit: "dB", does: "Loudness this near the target is left alone. Past it the correction eases in over 1 dB." },
  boost: { label: "Max boost", group: "Leveler", lo: 0, hi: 15, step: 0.5, unit: "dB", does: "The most a quiet part is turned up, as a soft limit." },
  cut: { label: "Max cut", group: "Leveler", lo: 2, hi: 18, step: 0.5, unit: "dB", does: "The most a loud part is turned down, as a soft limit." },
  floor: { label: "Boost floor", group: "Leveler", lo: 12, hi: 40, step: 1, unit: "LU", does: "Parts this far below the average start to lose their boost, and get none 6 LU lower, so breaths and room noise are not lifted." },
  fall: { label: "Fall time", group: "Leveler", lo: 20, hi: 600, step: 1, unit: "ms", log: true, does: "How fast the ride comes down when the voice gets louder." },
  rise: { label: "Rise time", group: "Leveler", lo: 150, hi: 3_000, step: 5, unit: "ms", log: true, does: "How fast the ride comes back up when the voice gets quieter." },
  look: { label: "Lookahead", group: "Leveler", lo: 0, hi: 400, step: 5, unit: "ms", does: "How far ahead of the audio loudness is read." },
  essThr: { label: "Threshold", group: "Ess dip", lo: 10, hi: 34, step: 0.5, unit: "dB", does: "How far brightness must be above normal for half weight. Lower dips more often." },
  essDepth: { label: "Depth", group: "Ess dip", lo: 0, hi: 14, step: 0.5, unit: "dB", does: "The deepest the dip goes." },
  essFocus: { label: "Focus", group: "Ess dip", lo: 0, hi: 1, step: 0.05, unit: "", does: "At 1 only the highs above 2.5 kHz are dipped; at 0 the whole sound is." },
  essQuiet: { label: "Quietest", group: "Ess dip", lo: -34, hi: -8, step: 1, unit: "LU", does: "An ess must be louder than this." },
  essLook: { label: "Lookahead", group: "Ess dip", lo: 0, hi: 60, step: 0.5, unit: "ms", does: "How early the dip starts." },
  essAttack: { label: "Attack", group: "Ess dip", lo: 0.5, hi: 15, step: 0.5, unit: "ms", log: true, does: "How fast the dip comes in." },
  essHold: { label: "Hold", group: "Ess dip", lo: 0, hi: 200, step: 5, unit: "ms", does: "How long the dip stays at full depth after the ess ends." },
  essRelease: { label: "Release", group: "Ess dip", lo: 20, hi: 400, step: 1, unit: "ms", log: true, does: "How fast the dip lets go." },
  brThr: { label: "Threshold", group: "Breath dip", lo: 0, hi: 24, step: 0.5, unit: "dB", does: "How far brightness must be above normal for half weight." },
  brDepth: { label: "Depth", group: "Breath dip", lo: 0, hi: 20, step: 0.5, unit: "dB", does: "The deepest the dip goes." },
  brFocus: { label: "Focus", group: "Breath dip", lo: 0, hi: 1, step: 0.05, unit: "", does: "At 1 only the highs are dipped; at 0 the whole sound is." },
  brLoud: { label: "Loudest", group: "Breath dip", lo: -30, hi: -4, step: 1, unit: "LU", does: "A breath must be quieter than this, and louder than −50 LU, which is silence." },
  brBright: { label: "Brightness limit", group: "Breath dip", lo: 3, hi: 6.5, step: 0.1, unit: "kHz", does: "Noise with its centre above this is too bright to count as a breath." },
  brMin: { label: "Shortest", group: "Breath dip", lo: 40, hi: 300, step: 5, unit: "ms", log: true, does: "Noise shorter than this is not a breath." },
  brLook: { label: "Lookahead", group: "Breath dip", lo: 0, hi: 100, step: 1, unit: "ms", does: "How early the dip starts." },
  brAttack: { label: "Attack", group: "Breath dip", lo: 3, hi: 80, step: 0.5, unit: "ms", log: true, does: "How fast the dip comes in." },
  brHold: { label: "Hold", group: "Breath dip", lo: 0, hi: 300, step: 5, unit: "ms", does: "How long the dip stays at full depth after the breath ends." },
  brRelease: { label: "Release", group: "Breath dip", lo: 30, hi: 500, step: 1, unit: "ms", log: true, does: "How fast the dip lets go." },
  voicing: { label: "Voicing cue", group: "Shared by ess and breath", lo: 0, hi: 1, step: 0.05, unit: "%", does: "How strongly voiced sound is ruled out as noise." },
  adapt: { label: "Adaptation", group: "Shared by ess and breath", lo: 2, hi: 30, step: 0.5, unit: "s", log: true, does: "How quickly normal brightness follows the voice." },
  ckThr: { label: "Sensitivity", group: "Click dip", lo: 8, hi: 24, step: 0.5, unit: "dB", does: "How far a burst must stand out from both sides. Lower catches more, and starts to catch hard consonants." },
  ckAround: { label: "How loud around", group: "Click dip", lo: -34, hi: 6, step: 1, unit: "LU", does: "How loud the surroundings may be. Higher also catches clicks next to or inside words." },
  ckDepth: { label: "Depth", group: "Click dip", lo: 0, hi: 24, step: 0.5, unit: "dB", does: "The deepest the dip goes." },
  ckFocus: { label: "Focus", group: "Click dip", lo: 0, hi: 1, step: 0.05, unit: "", does: "At 1 only the highs are dipped; at 0 the whole sound is." },
  ckHold: { label: "Hold", group: "Click dip", lo: 1, hi: 20, step: 0.5, unit: "ms", does: "How long the dip stays at full depth after the burst." },
  ckRelease: { label: "Release", group: "Click dip", lo: 8, hi: 120, step: 1, unit: "ms", log: true, does: "How fast the dip lets go." },
  ppCentre: { label: "Detector centre", group: "Pop dip", lo: 30, hi: 160, step: 1, unit: "Hz", log: true, does: "The thump is looked for in a band a factor of 3 wide around this." },
  ppBelow: { label: "Dip below", group: "Pop dip", lo: 90, hi: 300, step: 5, unit: "Hz", log: true, does: "The dip turns down everything below this frequency." },
  ppThr: { label: "Sensitivity", group: "Pop dip", lo: 4, hi: 22, step: 0.5, unit: "dB", does: "How far the thump band must jump above its usual level." },
  ppLoud: { label: "How loud", group: "Pop dip", lo: -36, hi: -12, step: 1, unit: "LU", does: "The thump band must be at least this loud." },
  ppDepth: { label: "Depth", group: "Pop dip", lo: 0, hi: 24, step: 0.5, unit: "dB", does: "The deepest the dip goes." },
  ppHold: { label: "Hold", group: "Pop dip", lo: 0, hi: 80, step: 2, unit: "ms", does: "How long the dip stays at full depth after the pop." },
  ppRelease: { label: "Release", group: "Pop dip", lo: 20, hi: 300, step: 1, unit: "ms", log: true, does: "How fast the lows come back." },
};

/** Every setting, in the engine's order (its `Params`), before the five switches. */
export const SMART_KEYS = Object.keys(SMART_SETTINGS) as readonly (keyof SmartSettings)[];

/** The description's values: the ones the Smart-Rider preview uses. */
export const SMART_DEFAULTS: SmartSettings = {
  target: -1.4, strength: 0.68, dead: 1.9, boost: 9, cut: 10.5, floor: 24, fall: 120, rise: 700, look: 150,
  essThr: 16, essDepth: 11, essFocus: 0.85, essQuiet: -20, essLook: 20, essAttack: 2, essHold: 40, essRelease: 120,
  brThr: 5, brDepth: 10, brFocus: 0.3, brLoud: -12, brBright: 4.6, brMin: 100, brLook: 40, brAttack: 25, brHold: 60, brRelease: 150,
  voicing: 1, adapt: 8,
  ckThr: 9.5, ckAround: -2, ckDepth: 24, ckFocus: 0.25, ckHold: 10.5, ckRelease: 48,
  ppCentre: 100, ppBelow: 220, ppThr: 9, ppLoud: -30, ppDepth: 12, ppHold: 20, ppRelease: 80,
};

export const SMART_DIALS: SmartDials = { speed: 1, dips: 1, sens: 0 };
export const SMART_SPEED: readonly [number, number] = [0.5, 2];
export const SMART_SENS: readonly [number, number] = [-6, 6];

/** A new Smart-rider. */
export const SMART_NEW: RiderSmart = { mode: "write", on: { ride: true, ess: true, breath: true, click: true, pop: true }, dials: SMART_DIALS, set: SMART_DEFAULTS };

/** The net gain lane's scale, hundredths of a dB. */
export const SMART_LANE_TOP = 1_200;
export const SMART_LANE_BOTTOM = -3_600;

/** The engine's settings (`Params`): every setting, then a 1 or a 0 for each stage. */
export function smartParams(set: SmartSettings, on: Readonly<Record<SmartStage, boolean>>): number[] {
  return [...SMART_KEYS.map((k) => set[k]), ...SMART_STAGES.map((s) => (on[s.key] ? 1 : 0))];
}

const FOCUS_AT = [SMART_KEYS.indexOf("essFocus"), SMART_KEYS.indexOf("brFocus"), SMART_KEYS.indexOf("ckFocus")] as const;
/** The three focuses out of the engine's settings: what the chain needs to split the dips. */
export function smartFocus(params: readonly number[]): readonly [number, number, number] {
  return [params[FOCUS_AT[0]]!, params[FOCUS_AT[1]]!, params[FOCUS_AT[2]]!];
}

export type SmartDial = "ride" | keyof SmartDials;

const DEPTHS = ["essDepth", "brDepth", "ckDepth", "ppDepth"] as const;
const THRESHOLDS = ["essThr", "brThr", "ckThr", "ppThr"] as const;
const tidy = (v: number) => Math.round(v * 1_000) / 1_000;

/** The settings a dial stands for, at a value of it ("The four dials"). A threshold stops at the
 *  end of its tested range (docs/spec/gaps.md). */
export function smartDialSettings(dial: SmartDial, v: number): Partial<SmartSettings> {
  if (dial === "ride") return { strength: v };
  if (dial === "speed") return { fall: tidy(SMART_DEFAULTS.fall / v), rise: tidy(SMART_DEFAULTS.rise / v) };
  if (dial === "dips") return Object.fromEntries(DEPTHS.map((k) => [k, tidy(SMART_DEFAULTS[k] * v)]));
  return Object.fromEntries(THRESHOLDS.map((k) => [k, Math.min(SMART_SETTINGS[k].hi, Math.max(SMART_SETTINGS[k].lo, tidy(SMART_DEFAULTS[k] - v)))]));
}

export function smartDialValue(m: RiderSmart, dial: SmartDial): number {
  return dial === "ride" ? m.set.strength : m.dials[dial];
}

/** Whether a dial's settings have been changed away from its value in Details: it shows a dot and
 *  the word custom until it is reset. */
export function smartCustom(m: RiderSmart, dial: SmartDial): boolean {
  if (dial === "ride") return false;
  return Object.entries(smartDialSettings(dial, m.dials[dial])).some(([k, v]) => Math.abs(m.set[k as keyof SmartSettings] - v!) > 1e-6);
}

function checkCurve(c: SmartCurve): string | null {
  if (c.length % 2 !== 0) return "Smart-rider's lane holds a time and a gain for every point.";
  for (let i = 0; i < c.length; i += 2) {
    if (!Number.isSafeInteger(c[i]!) || (i > 0 && c[i]! <= c[i - 2]!)) return "Smart-rider's points come one after another.";
    if (!Number.isInteger(c[i + 1]!) || Math.abs(c[i + 1]!) > 12_000) return "A point of Smart-rider's lane is out of range.";
  }
  return null;
}

export function checkSmart(m: RiderSmart): string | null {
  for (const k of SMART_KEYS) {
    const s = SMART_SETTINGS[k];
    if (!(m.set[k] >= s.lo && m.set[k] <= s.hi)) return `${s.group}'s ${s.label} goes from ${s.lo} to ${s.hi}${s.unit && s.unit !== "%" ? ` ${s.unit}` : ""}.`;
  }
  if (!(m.dials.speed >= SMART_SPEED[0] && m.dials.speed <= SMART_SPEED[1])) return "Speed goes from 0.5× to 2×.";
  if (!(m.dials.dips >= 0 && m.dials.dips <= 1)) return "Dips goes from 0 to 100 %.";
  if (!(m.dials.sens >= SMART_SENS[0] && m.dials.sens <= SMART_SENS[1])) return "Sensitivity goes from −6 to +6 dB.";
  if (m.mode === "read" && !m.written) return "Read plays written gains, and there are none.";
  const w = m.written;
  if (w) {
    if (w.params.length !== SMART_KEYS.length + SMART_STAGES.length || w.params.some((x) => !Number.isFinite(x))) return "The settings Smart-rider wrote with are not all there.";
    if (!(Math.abs(w.matchDb) <= 60)) return "Smart-rider's level match is out of range.";
    for (const c of [w.ride, w.ess, w.breath, w.click, w.pop, w.net, w.lane]) {
      const why = checkCurve(c);
      if (why) return why;
    }
    for (let i = 1; i < w.lane.length; i += 2) if (w.lane[i]! > SMART_LANE_TOP || w.lane[i]! < SMART_LANE_BOTTOM) return "The net gain lane goes from +12 to −36 dB.";
  }
  return null;
}

/** The Smart-rider with the owner's Smart-Rider on a strip (bypassed or not), or null. */
export function smartOf(t: { readonly modules: readonly { readonly kind: string }[] }): (RiderModule & { readonly smart: RiderSmart }) | null {
  const m = t.modules.find((x) => x.kind === "rider") as RiderModule | undefined;
  return m?.smart && !m.fit ? (m as RiderModule & { readonly smart: RiderSmart }) : null;
}

/** Change the owner's Smart-Rider: `next` makes its new state, or says why not. */
export function changeSmart(p: Project, stripId: string, moduleId: string, next: (s: RiderSmart) => RiderSmart | string, bypass?: boolean): Edit {
  return withModule(p, stripId, moduleId, (m) => {
    if (m.kind !== "rider" || !m.smart) return "That module is not the new Smart-rider.";
    const s = next(m.smart);
    if (typeof s === "string") return s;
    const why = checkSmart(s);
    if (why) return why;
    if (s === m.smart && (bypass === undefined || bypass === m.bypass)) return m;
    return { ...m, smart: s, ...(bypass !== undefined ? { bypass } : {}) };
  });
}

export function setSmartDial(p: Project, stripId: string, moduleId: string, dial: SmartDial, v: number): Edit {
  return changeSmart(p, stripId, moduleId, (s) => ({ ...s, set: { ...s.set, ...smartDialSettings(dial, v) }, ...(dial === "ride" ? {} : { dials: { ...s.dials, [dial]: v } }) }));
}

export function setSmartSettings(p: Project, stripId: string, moduleId: string, patch: Partial<SmartSettings>): Edit {
  return changeSmart(p, stripId, moduleId, (s) => ({ ...s, set: { ...s.set, ...patch } }));
}

export function setSmartStage(p: Project, stripId: string, moduleId: string, stage: SmartStage, on: boolean): Edit {
  return changeSmart(p, stripId, moduleId, (s) => ({ ...s, on: { ...s.on, [stage]: on } }));
}

/** Write: the gains follow the audio and the dials again, and the lane that was read is let go
 *  (undo brings it back). */
export function smartWrite(p: Project, stripId: string, moduleId: string): Edit {
  return changeSmart(p, stripId, moduleId, (s) => {
    if (s.mode === "write") return s;
    const { written: _gone, ...rest } = s;
    return { ...rest, mode: "write" };
  }, false);
}

/** Read: play these written gains, whatever the dials do now. */
export function smartRead(p: Project, stripId: string, moduleId: string, written: SmartWritten): Edit {
  return changeSmart(p, stripId, moduleId, (s) => (s.mode === "read" && s.written === written ? s : { ...s, mode: "read", written }), false);
}

/** An older Smart-rider becomes the owner's Smart-Rider: its own settings are let go of. */
export function useNewSmart(p: Project, stripId: string, moduleId: string): Edit {
  return withModule(p, stripId, moduleId, (m) => {
    if (m.kind !== "rider") return "That module is not Smart-rider.";
    if (m.smart || m.fit) return "This is already the new Smart-rider.";
    return { ...m, smart: SMART_NEW };
  });
}

// ---- Curves ----

/** Hundredths of a dB on a curve at a sample. */
export function curveAt(c: SmartCurve, at: number): number {
  const n = c.length / 2;
  if (n === 0) return 0;
  if (at <= c[0]!) return c[1]!;
  if (at >= c[2 * n - 2]!) return c[2 * n - 1]!;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (c[2 * mid]! <= at) lo = mid;
    else hi = mid;
  }
  const a = c[2 * lo]!;
  const b = c[2 * hi]!;
  return c[2 * lo + 1]! + ((c[2 * hi + 1]! - c[2 * lo + 1]!) * (at - a)) / (b - a);
}

/** A curve in dB at the middle of each of `n` ticks of `tick` samples. */
export function curveTicks(c: SmartCurve, n: number, tick: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(n);
  if (c.length === 0) return out;
  const half = tick >> 1;
  let k = 0; // the last point at or before the tick, once there is one
  for (let t = 0; t < n; t++) {
    const at = t * tick + half;
    while (k + 2 < c.length && c[k + 2]! <= at) k += 2;
    const a = c[k]!;
    const va = c[k + 1]!;
    out[t] = (at <= a || k + 2 >= c.length ? va : va + ((c[k + 3]! - va) * (at - a)) / (c[k + 2]! - a)) / 100;
  }
  return out;
}

const CURVES = ["ride", "ess", "breath", "click", "pop", "net", "lane"] as const;

function mapCurves(w: SmartWritten, f: (c: SmartCurve) => SmartCurve): SmartWritten {
  // An untouched lane stays the same curve as the net gain, so it still changes nothing.
  const out: { -readonly [K in keyof SmartWritten]: SmartWritten[K] } = { ...w };
  for (const k of CURVES) out[k] = k === "lane" && w.lane === w.net ? out.net : f(w[k]);
  return out;
}

/** A curve's points in [from, to], with one at each end. */
function part(c: SmartCurve, from: number, to: number): number[] {
  const out = [from, Math.round(curveAt(c, from))];
  for (let i = 0; i < c.length; i += 2) if (c[i]! > from && c[i]! < to) out.push(c[i]!, c[i + 1]!);
  if (to > from) out.push(to, Math.round(curveAt(c, to)));
  return out;
}

export function clipLayout(clips: readonly Clip[]): SmartWritten["clips"] {
  return clips.map((c) => ({ id: c.id, source: c.source, start: c.start, length: c.length, from: c.sourceStart })).sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : 1));
}

/** The clip a clip's audio lay in when the gains were written. A clip cut in two leaves a half
 *  under a new id, and a copy has one of its own: those are known by their audio. A half takes the
 *  clip that no longer holds that audio itself; between equals, the one it lies nearest to. */
function layIn(was: readonly SmartClip[], now: readonly SmartClip[], c: SmartClip): SmartClip | undefined {
  const shared = (x: SmartClip, y: SmartClip) => (x.source === y.source ? Math.min(x.from + x.length, y.from + y.length) - Math.max(x.from, y.from) : 0);
  const same = was.find((x) => x.id === c.id && shared(x, c) === c.length);
  if (same) return same;
  let best: { readonly clip: SmartClip; readonly rank: readonly number[] } | undefined;
  for (const x of was) {
    const own = x.id === c.id ? 1 : 0;
    const n = shared(x, c);
    if (!own && n <= 0) continue;
    const left = now.some((y) => y.id === x.id && y.id !== c.id && shared(y, c) > 0) ? 0 : 1;
    const rank = [own, n, left, -Math.abs(c.start - c.from - (x.start - x.from))];
    const d = best ? rank.map((v, i) => v - best!.rank[i]!).find((v) => v !== 0) ?? 0 : 1;
    if (d > 0) best = { clip: x, rank };
  }
  return best?.clip;
}

/** The written gains where the channel's clips lie now: the lane belongs to the clips, so a clip
 *  that moved takes its part along. Unchanged when none has. */
export function followClips(w: SmartWritten, clips: readonly Clip[]): SmartWritten {
  const now = clipLayout(clips);
  if (JSON.stringify(now) === JSON.stringify(w.clips)) return w;
  const spans: { from: number; to: number; by: number }[] = [];
  for (const c of now) {
    const old = layIn(w.clips, now, c);
    if (!old) continue;
    // Where this audio lay when it was written: a trimmed edge moves the clip, not its sound.
    const by = c.start - c.from - (old.start - old.from);
    const last = spans[spans.length - 1];
    const from = Math.max(c.start, last ? last.to + 1 : c.start);
    const to = c.start + c.length;
    if (to <= from) continue;
    if (last && last.by === by && last.to + 1 >= from) last.to = to;
    else spans.push({ from, to, by });
  }
  const out = mapCurves(w, (c) => {
    if (c.length === 0) return c;
    if (spans.every((s) => s.by === 0)) return c;
    return spans.flatMap((s) => part(c, s.from - s.by, s.to - s.by).map((v, i) => (i % 2 === 0 ? v + s.by : v)));
  });
  return { ...out, clips: now };
}

/** The written gains after a ripple cut took [from, to) out of the song. */
export function cutWritten(w: SmartWritten, from: number, to: number): SmartWritten {
  const d = to - from;
  const cut = (c: SmartCurve): SmartCurve => {
    if (d <= 0 || c.length === 0 || from > c[c.length - 2]!) return c;
    const out: number[] = [];
    for (let i = 0; i < c.length && c[i]! < from - 1; i += 2) out.push(c[i]!, c[i + 1]!);
    // The gains on either side of the join are the ones that were there before the cut.
    if (from > 0) out.push(from - 1, Math.round(curveAt(c, from - 1)));
    out.push(from, Math.round(curveAt(c, to)));
    for (let i = 0; i < c.length; i += 2) if (c[i]! > to) out.push(c[i]! - d, c[i + 1]!);
    return out;
  };
  // A clip the cut goes through is left in two parts, one on each side of the join.
  const clips = w.clips.flatMap((c) => {
    const end = c.start + c.length;
    const at = Math.max(c.start, to);
    return [
      ...(c.start < from ? [{ ...c, length: Math.min(end, from) - c.start }] : []),
      ...(end > to ? [{ ...c, start: at - d, length: end - at, from: c.from + at - c.start }] : []),
    ];
  });
  return { ...mapCurves(w, cut), clips };
}

/** Why a stretch cannot be written with the settings now, or null. A Focus and "Dip below" split
 *  the sound itself, so they hold for the whole song: changed for a stretch, they would change how
 *  the gains outside it sound. */
export function spliceRefusal(w: SmartWritten, params: readonly number[]): string | null {
  const names = (["essFocus", "brFocus", "ckFocus", "ppBelow"] as const).filter((k) => w.params[SMART_KEYS.indexOf(k)] !== params[SMART_KEYS.indexOf(k)]).map((k) => `${SMART_SETTINGS[k].group}: ${SMART_SETTINGS[k].label}`);
  if (names.length === 0) return null;
  return `${names.join(" and ")} changed since the lane was written, and ${names.length > 1 ? "they hold" : "it holds"} for the whole song. Set ${names.length > 1 ? "them" : "it"} back, or press Re-analyse to write the whole lane.`;
}

/** Write in selection: `fresh` in [from, to], the old gains outside, crossing over `fade` samples
 *  inside each edge (the description: 100 ms). */
export function spliceWritten(old: SmartWritten, fresh: SmartWritten, from: number, to: number, fade: number): SmartWritten {
  const f = Math.max(1, Math.min(fade, Math.floor((to - from) / 2) - 1));
  const mix = (a: SmartCurve, b: SmartCurve): SmartCurve => {
    if (a.length === 0) return b;
    const out: number[] = [];
    const add = (at: number, v: number) => {
      if (out.length === 0 || at > out[out.length - 2]!) out.push(at, Math.round(v));
    };
    for (let i = 0; i < a.length; i += 2) if (a[i]! < from) out.push(a[i]!, a[i + 1]!);
    // Across a fade both curves' points are kept, each weighed by how far the fade has come.
    const fadeOver = (x: number, y: number, up: boolean) => {
      const at = new Set([x, y]);
      for (const c of [a, b]) for (let i = 0; i < c.length; i += 2) if (c[i]! > x && c[i]! < y) at.add(c[i]!);
      for (const t of [...at].sort((p, q) => p - q)) {
        const w = up ? (t - x) / (y - x) : (y - t) / (y - x);
        add(t, curveAt(a, t) * (1 - w) + curveAt(b, t) * w);
      }
    };
    fadeOver(from, from + f, true);
    for (let i = 0; i < b.length; i += 2) if (b[i]! > from + f && b[i]! < to - f) add(b[i]!, b[i + 1]!);
    fadeOver(to - f, to, false);
    for (let i = 0; i < a.length; i += 2) if (a[i]! > to) add(a[i]!, a[i + 1]!);
    return out;
  };
  const out = { ...fresh, input: `~${fresh.input}` } as { -readonly [K in keyof SmartWritten]: SmartWritten[K] };
  for (const k of CURVES) out[k] = mix(old[k], fresh[k]);
  out.matchDb = old.matchDb;
  return out;
}

// ---- The lane's gestures (the Bloom module's: click adds, drag moves, right-click deletes) ----

const inLane = (v: number) => Math.min(SMART_LANE_TOP, Math.max(SMART_LANE_BOTTOM, Math.round(v)));

/** Add a point at a sample (at the lane's own gain unless `v` is given). `gap`: 1 ms, the least
 *  between two points. */
export function addLanePoint(c: SmartCurve, at: number, gap: number, v?: number): SmartCurve | string {
  const t = Math.max(0, Math.round(at));
  for (let i = 0; i < c.length; i += 2) if (Math.abs(c[i]! - t) < gap) return "There is a point there already: drag it.";
  let i = 0;
  while (i < c.length && c[i]! < t) i += 2;
  return [...c.slice(0, i), t, inLane(v ?? curveAt(c, t)), ...c.slice(i)];
}

/** Move point `index` (0 the first) to a time and a gain, between its neighbours. */
export function moveLanePoint(c: SmartCurve, index: number, at: number, v: number, gap: number): SmartCurve {
  const i = 2 * index;
  const lo = i > 0 ? c[i - 2]! + gap : 0;
  const hi = i + 2 < c.length ? c[i + 2]! - gap : Number.MAX_SAFE_INTEGER;
  const t = hi < lo ? c[i]! : Math.min(hi, Math.max(lo, Math.round(at)));
  return [...c.slice(0, i), t, inLane(v), ...c.slice(i + 2)];
}

export function deleteLanePoint(c: SmartCurve, index: number): SmartCurve {
  return [...c.slice(0, 2 * index), ...c.slice(2 * index + 2)];
}

/** Raise or lower the lane between two samples by `by` hundredths of a dB, its points there kept. */
export function liftLane(c: SmartCurve, from: number, to: number, by: number): SmartCurve {
  const out = c.slice();
  for (let i = 0; i < out.length; i += 2) if (out[i]! >= from && out[i]! <= to) out[i + 1] = inLane(out[i + 1]! + by);
  return out;
}
