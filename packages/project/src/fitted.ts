// The fitted Smart-rider (docs/spec/modules/smart-rider.md, "The fitted rider"). The engine
// (crates/modules/src/fitted.rs) levels the channel by its loudness, finds how far each 5 ms should
// go down, and makes one gain curve of the two; this file holds what a project says about it: the
// three dials, and the stretches of the curve set by hand. Every edit here is one named undo step
// where it is made.
//
// What is set by hand belongs to its file: its places are the file's own samples, so it follows the
// audio wherever a clip is moved, cut or trimmed, and stays as it is when a dial is turned.
import { withModule } from "./desk.ts";
import { type Clip, type Edit, type FitHand, type Project, type RiderFit, type RiderModule } from "./model.ts";
import { curveAt } from "./smart.ts";

/** What the dips are fitted with, as the owner's page names it. */
export const FIT_MODEL = "rider-1";
/** Frames a second. */
export const FIT_FRAMES = 200;

export const FIT_LEVEL_STEP = 0.01;
export const FIT_DEPTH: readonly [number, number] = [0.4, 1.6];
export const FIT_DEPTH_STEP = 0.05;
export const FIT_THRESHOLD: readonly [number, number] = [0.5, 8];
export const FIT_THRESHOLD_STEP = 0.5;

/** A new Smart-rider: the Leveler at revision 10's strength (`SMART_DEFAULTS`), the dials as the page opens. */
export const FIT_NEW: RiderFit = { level: 0.68, depth: 1, threshold: 1, hand: [] };

export function checkFit(m: RiderFit): string | null {
  if (!(m.level >= 0 && m.level <= 1)) return "Leveler goes from 0 to 100 %.";
  if (!(m.depth >= FIT_DEPTH[0] && m.depth <= FIT_DEPTH[1])) return "Depth goes from 40 to 160 %.";
  if (!(m.threshold >= FIT_THRESHOLD[0] && m.threshold <= FIT_THRESHOLD[1])) return "Threshold goes from 0.5 to 8 dB.";
  for (const h of m.hand) {
    const c = h.points;
    if (!Number.isSafeInteger(h.from) || !Number.isSafeInteger(h.to) || h.to <= h.from) return "A stretch of Smart-rider's curve ends before it starts.";
    if (c.length % 2 !== 0) return "Smart-rider's curve holds a time and a gain for every point.";
    for (let i = 0; i < c.length; i += 2) {
      if (!Number.isSafeInteger(c[i]!) || c[i]! < (i ? c[i - 2]! + 1 : h.from) || c[i]! > h.to) return "Smart-rider's points come one after another.";
      if (!Number.isInteger(c[i + 1]!) || Math.abs(c[i + 1]!) > 12_000) return "A point of Smart-rider's curve is out of range.";
    }
  }
  return null;
}

/** The fitted Smart-rider on a strip (bypassed or not), or null. */
export function fittedOf(t: { readonly modules: readonly { readonly kind: string }[] }): (RiderModule & { readonly fit: RiderFit }) | null {
  const m = t.modules.find((x) => x.kind === "rider") as RiderModule | undefined;
  return m?.fit ? (m as RiderModule & { readonly fit: RiderFit }) : null;
}

/** Change the fitted Smart-rider: `next` makes its new state, or says why not. */
function changeFit(p: Project, stripId: string, moduleId: string, next: (f: RiderFit) => RiderFit | string): Edit {
  return withModule(p, stripId, moduleId, (m) => {
    if (m.kind !== "rider" || !m.fit) return "That module is not the fitted Smart-rider.";
    const f = next(m.fit);
    if (typeof f === "string") return f;
    const why = checkFit(f);
    if (why) return why;
    return f === m.fit ? m : { ...m, fit: f };
  });
}

export type FitDials = Pick<RiderFit, "level" | "depth" | "threshold">;

export function setFitDials(p: Project, stripId: string, moduleId: string, patch: Partial<FitDials>): Edit {
  return changeFit(p, stripId, moduleId, (f) => (Object.entries(patch).every(([k, v]) => f[k as keyof RiderFit] === v) ? f : { ...f, ...patch }));
}

/** An older Smart-rider becomes the fitted one: its own settings are let go of. */
export function useFittedRider(p: Project, stripId: string, moduleId: string): Edit {
  return withModule(p, stripId, moduleId, (m) => {
    if (m.kind !== "rider") return "That module is not Smart-rider.";
    if (m.fit) return "This is already the new Smart-rider.";
    const { smart: _gone, ...rest } = m;
    return { ...rest, fit: FIT_NEW };
  });
}

/** Why the rider cannot read a channel, or null. */
export function fitRefusal(clips: readonly Clip[], rate: number): string | null {
  if (clips.length === 0) return "The channel has no audio yet. Put a clip on it on the Deck.";
  const n = clips.reduce((a, c) => Math.max(a, c.start + c.length), 0) - fitOrigin(clips);
  if (n < rate) return "This channel is shorter than one second, so there is nothing for Smart-rider to read.";
  if (n > rate * 60 * 10) return "This channel is longer than 10 minutes: cut it first.";
  return null;
}

/** The channel's first sample, where the rider starts to read. */
export function fitOrigin(clips: readonly Clip[]): number {
  return clips.reduce((a, c) => Math.min(a, c.start), Number.MAX_SAFE_INTEGER);
}

/** What the rider takes off each frame, dB, after the dials: its dip times Depth, dropped below
 *  Threshold. */
export function fitShape(depth: Float32Array, f: Pick<RiderFit, "depth" | "threshold">): Float32Array<ArrayBuffer> {
  const out = new Float32Array(depth.length);
  for (let i = 0; i < out.length; i++) {
    const d = depth[i]! * f.depth;
    out[i] = d >= f.threshold && d > 0 ? d : 0;
  }
  return out;
}

// ---- The gain curve by hand ----

/** Where each clip is the one heard: the stretches of the song in which it lies on top. The halves of
 *  a clip cut in two are one for as long as they lie side by side, so a cut changes nothing. */
export function heardClips(clips: readonly Clip[]): { readonly clip: Clip; readonly from: number; readonly to: number }[] {
  const edges = [...new Set(clips.flatMap((c) => [c.start, c.start + c.length]))].sort((a, b) => a - b);
  const out: { clip: Clip; from: number; to: number }[] = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    let top: Clip | null = null;
    for (const c of clips) {
      if (c.start > edges[i]! || c.start + c.length < edges[i + 1]!) continue;
      const by = top ? (c.over ?? 0) - (top.over ?? 0) || c.start - top.start : 1;
      if (by > 0) top = c;
    }
    if (!top) continue;
    const last = out[out.length - 1];
    if (last && last.clip.source === top.source && last.clip.start - last.clip.sourceStart === top.start - top.sourceStart && last.to === edges[i]) last.to = edges[i + 1]!;
    else out.push({ clip: top, from: edges[i]!, to: edges[i + 1]! });
  }
  return out;
}

/** A stretch of a curve set by hand: its two ends, and the points between them (a sample and a gain
 *  in hundredths of a dB for each). The line starts and ends on what the rider does there. */
export interface FitStretch {
  readonly from: number;
  readonly to: number;
  readonly points: readonly number[];
}

/** The part of a stretch inside [from, to]. Cut between two points, the line's own place there is
 *  kept as a point; cut beyond them, the line joins the rider's curve at the cut. */
function within(h: FitStretch, from: number, to: number): FitStretch | null {
  const [a, b] = [Math.max(from, h.from), Math.min(to, h.to)];
  if (b <= a) return null;
  const c = h.points;
  const n = c.length;
  const mid: number[] = [];
  for (let i = 0; i < n; i += 2) if (c[i]! >= a && c[i]! <= b) mid.push(c[i]!, c[i + 1]!);
  const held = (t: number) => n > 0 && t > c[0]! && t < c[n - 2]!;
  if (a > h.from && held(a) && mid[0] !== a) mid.unshift(a, Math.round(curveAt(c, a)));
  if (b < h.to && held(b) && mid[mid.length - 2] !== b) mid.push(b, Math.round(curveAt(c, b)));
  return { from: a, to: b, points: mid };
}

const shift = (h: FitStretch, by: number): FitStretch => ({ from: h.from + by, to: h.to + by, points: h.points.map((v, i) => (i % 2 ? v : v + by)) });

/** The stretches set by hand where the channel plays them, in the song's samples and in order. */
export function fitStretches(clips: readonly Clip[], hand: readonly FitHand[]): FitStretch[] {
  if (hand.length === 0) return [];
  const out: FitStretch[] = [];
  for (const { clip, from, to } of heardClips(clips)) {
    for (const h of hand) {
      if (h.source !== clip.source) continue;
      const s = within(shift(h, clip.start - clip.sourceStart), from, to);
      if (s) out.push(s);
    }
  }
  return out.sort((a, b) => a.from - b.from);
}

/** Every point the window shows: the rider's own (`auto`, a curve in the song's samples), with the
 *  stretches set by hand in their place. A stretch's ends stand on the rider's curve. */
export function fitPoints(auto: readonly number[], stretches: readonly FitStretch[], autoAt: (at: number) => number): number[] {
  const out: number[] = [];
  let i = 0;
  const put = (at: number, v: number) => {
    if (out.length === 0 || out[out.length - 2]! < at) out.push(at, v);
  };
  for (const s of stretches) {
    for (; i < auto.length && auto[i]! < s.from; i += 2) put(auto[i]!, auto[i + 1]!);
    if (s.points[0] !== s.from) put(s.from, Math.round(autoAt(s.from)));
    for (let k = 0; k < s.points.length; k += 2) put(s.points[k]!, s.points[k + 1]!);
    put(s.to, Math.round(autoAt(s.to)));
    while (i < auto.length && auto[i]! <= s.to) i += 2;
  }
  for (; i < auto.length; i += 2) put(auto[i]!, auto[i + 1]!);
  return out;
}

/** The hand's stretches with a file's [from, to] taken out of them. */
function clear(hand: readonly FitHand[], source: string, from: number, to: number): FitHand[] {
  return hand.flatMap((h) => {
    if (h.source !== source || h.to <= from || h.from >= to) return [h];
    return [within(h, h.from, from), within(h, to, h.to)].flatMap((s) => (s ? [{ source, ...s }] : []));
  });
}

/** Set the curve by hand: `shown` is every point as the window has it now, and between `from` and
 *  `to` (the points on either side of what was changed) it is no longer the rider's. */
export function setFitPoints(p: Project, stripId: string, moduleId: string, shown: readonly number[], from: number, to: number): Edit {
  const clips = p.tracks.find((t) => t.id === stripId)?.clips ?? [];
  return changeFit(p, stripId, moduleId, (f) => {
    let [a, b] = [from, to];
    // A stretch it reaches into becomes one with it.
    const old = fitStretches(clips, f.hand);
    for (const s of old) if (s.from < to && s.to > from) [a, b] = [Math.min(a, s.from), Math.max(b, s.to)];
    const points: number[] = [];
    // An end that already holds a point (at a clip's edge) keeps it; any other joins the rider's curve.
    const held = (t: number) => old.some((s) => (s.from === t && s.points[0] === t) || (s.to === t && s.points[s.points.length - 2] === t));
    const [lo, hi] = [held(a), held(b)];
    for (let i = 0; i < shown.length; i += 2) if ((lo ? shown[i]! >= a : shown[i]! > a) && (hi ? shown[i]! <= b : shown[i]! < b)) points.push(shown[i]!, shown[i + 1]!);
    const whole: FitStretch = { from: a, to: b, points };
    let hand: readonly FitHand[] = f.hand;
    const cuts = heardClips(clips).flatMap(({ clip, from, to }) => {
      const cut = within(whole, from, to);
      return cut ? [{ source: clip.source, ...shift(cut, clip.sourceStart - clip.start) }] : [];
    });
    // Where one edit reaches over the same audio twice, the place with the most points is the last word.
    for (const s of [...cuts].sort((x, y) => x.points.length - y.points.length)) hand = [...clear(hand, s.source, s.from, s.to), s];
    if (!cuts.length) return "There is no audio here, so there is nothing to turn up or down.";
    return { ...f, hand: [...hand].sort((x, y) => (x.source < y.source ? -1 : x.source > y.source ? 1 : x.from - y.from)) };
  });
}

/** Let the rider set the curve again in every stretch that reaches into [from, to] of the song. */
export function freeFitPoints(p: Project, stripId: string, moduleId: string, from: number, to: number): Edit {
  const clips = p.tracks.find((t) => t.id === stripId)?.clips ?? [];
  return changeFit(p, stripId, moduleId, (f) => {
    let hand: readonly FitHand[] = f.hand;
    for (const { clip, from: lo, to: hi } of heardClips(clips)) {
      const by = clip.sourceStart - clip.start;
      for (const h of f.hand) {
        const [a, b] = [Math.max(lo, h.from - by), Math.min(hi, h.to - by)];
        if (h.source === clip.source && b > a && a < to && b > from) hand = clear(hand, h.source, a + by, b + by);
      }
    }
    return hand.length === f.hand.length && hand.every((h, i) => h === f.hand[i]) ? "Nothing is set by hand here: the curve is already the rider's own." : { ...f, hand };
  });
}
