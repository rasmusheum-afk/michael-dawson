// The fitted Smart-rider (docs/spec/modules/smart-rider.md, "The fitted rider"; the owner's
// Vocal-Rider page, reference/fitted-rider). The engine (crates/modules/src/fitted.rs) finds how
// far each 5 ms of the channel should go down; this file holds what a project says about it: the
// strip in front of the rider, the two dials, and the flags that correct its dips. Every edit
// here is one named undo step where it is made.
//
// A flag belongs to its file, as on the page: its places are the file's own samples, so it follows
// the audio wherever a clip is moved, cut or trimmed, and holds for the strip it was made with.
import { withModule } from "./desk.ts";
import { type Clip, type Edit, type FitFlag, type FitFlagKind, type FitStrip, type Project, type RiderFit, type RiderModule } from "./model.ts";
import { samples } from "./samples.ts";

/** What the flags are fitted against, as the page names it. */
export const FIT_MODEL = "rider-1";
export const FIT_TREES = 400;
/** Frames a second, and features a frame. */
export const FIT_FRAMES = 200;
export const FIT_FEATURES = 67;

/** The strips in front of the rider (chains.json), as the page names and describes them. */
export const FIT_STRIPS: readonly { readonly name: string; readonly does: string }[] = [
  { name: "No chain", does: "original (normalised only)" },
  { name: "Bold chain", does: "bold, gain -3.4 dB, HPF 90 Hz, tilt +1.5 dB, low +1, air -1.2, bell 678 Hz +7 dB Q1.89, bell 3028 Hz +4.5 dB Q2.14, comp -24.7 dB 7.53:1, exp -41.3 dB 2.1:1, leveler 60%" },
  { name: "Medium chain", does: "medium, gain +3.3 dB, tilt +0.5 dB, low +0.3, air +1, bell 8561 Hz +2 dB Q0.78, comp -29.6 dB 2.56:1, exp -42.1 dB 1.83:1" },
  { name: "Subtle chain", does: "subtle, gain -0.7 dB, tilt +1.3 dB, low +0.8, air +1.5, bell 5926 Hz +1.3 dB Q1.37, exp -47.5 dB 1.34:1" },
];

export const FIT_DEPTH: readonly [number, number] = [0.4, 1.6];
export const FIT_DEPTH_STEP = 0.05;
export const FIT_THRESHOLD: readonly [number, number] = [0.5, 8];
export const FIT_THRESHOLD_STEP = 0.5;
/** The longest flag, in frames, and the longest note. */
export const FIT_FLAG_FRAMES = 240;
export const FIT_NOTE_MAX = 1_200;

/** A new Smart-rider: the page as it opens. */
export const FIT_NEW: RiderFit = { strip: 0, depth: 1, threshold: 1, useFlags: true, flags: [], notes: [] };

export const FIT_KINDS: Readonly<Record<FitFlagKind, { readonly letter: string; readonly name: string; readonly step: string; readonly said: string }>> = {
  remove: { letter: "X", name: "dip removed", step: "Remove a dip", said: "Dip removed" },
  shallower: { letter: "S", name: "made shallower", step: "Make a dip shallower", said: "Dip made 3 dB shallower" },
  deeper: { letter: "D", name: "made deeper", step: "Make a dip deeper", said: "Dip made 3 dB deeper" },
  add: { letter: "M", name: "dip added", step: "Add a dip", said: "Dip added (6 dB)" },
};

export function checkFit(m: RiderFit): string | null {
  // 0 is no dips at all: "1 Before" in the window plays it, and no dial or file can hold it.
  if (!(m.depth >= FIT_DEPTH[0] && m.depth <= FIT_DEPTH[1])) return "Depth goes from 40 to 160 %.";
  if (!(m.threshold >= FIT_THRESHOLD[0] && m.threshold <= FIT_THRESHOLD[1])) return "Threshold goes from 0.5 to 8 dB.";
  for (const f of m.flags) {
    if (f.dips.length === 0 || f.dips.length > FIT_FLAG_FRAMES || f.was.length !== f.dips.length) return `A flag covers 1 to ${FIT_FLAG_FRAMES} frames, each with its dip before and after.`;
    for (const v of [...f.dips, ...f.was]) if (!(v >= 0 && v <= 60)) return "A flag's dip is out of range.";
    if (f.features !== null && f.features.length !== Math.ceil((f.dips.length * FIT_FEATURES * 2) / 3) * 4) return "A flag's features are not all there.";
  }
  for (const n of m.notes) if (n.text.length > FIT_NOTE_MAX) return `A note has at most ${FIT_NOTE_MAX.toLocaleString("en")} characters.`;
  return null;
}

/** The fitted Smart-rider on a strip (bypassed or not), or null. */
export function fittedOf(t: { readonly modules: readonly { readonly kind: string }[] }): (RiderModule & { readonly fit: RiderFit }) | null {
  const m = t.modules.find((x) => x.kind === "rider") as RiderModule | undefined;
  return m?.fit ? (m as RiderModule & { readonly fit: RiderFit }) : null;
}

/** Change the fitted Smart-rider: `next` makes its new state, or says why not. */
export function changeFit(p: Project, stripId: string, moduleId: string, next: (f: RiderFit) => RiderFit | string): Edit {
  return withModule(p, stripId, moduleId, (m) => {
    if (m.kind !== "rider" || !m.fit) return "That module is not the fitted Smart-rider.";
    const f = next(m.fit);
    if (typeof f === "string") return f;
    const why = checkFit(f);
    if (why) return why;
    return f === m.fit ? m : { ...m, fit: f };
  });
}

export function setFitStrip(p: Project, stripId: string, moduleId: string, strip: FitStrip): Edit {
  return changeFit(p, stripId, moduleId, (f) => (f.strip === strip ? f : { ...f, strip }));
}

export function setFitDials(p: Project, stripId: string, moduleId: string, patch: Partial<Pick<RiderFit, "depth" | "threshold" | "useFlags">>): Edit {
  return changeFit(p, stripId, moduleId, (f) => (Object.entries(patch).every(([k, v]) => f[k as keyof RiderFit] === v) ? f : { ...f, ...patch }));
}

/** The same flag set twice at one place replaces the first. */
const sameFlag = (a: FitFlag, b: FitFlag, rate: number) => a.source === b.source && a.strip === b.strip && a.kind === b.kind && Math.round((a.at * 1_000) / rate) === Math.round((b.at * 1_000) / rate);

export function addFitFlag(p: Project, stripId: string, moduleId: string, flag: FitFlag): Edit {
  return changeFit(p, stripId, moduleId, (f) => ({ ...f, flags: [...f.flags.filter((x) => !sameFlag(x, flag, p.rate)), flag] }));
}

export function removeFitFlag(p: Project, stripId: string, moduleId: string, id: string): Edit {
  return changeFit(p, stripId, moduleId, (f) => (f.flags.some((x) => x.id === id) ? { ...f, flags: f.flags.filter((x) => x.id !== id) } : "That flag is no longer there."));
}

export function setFitNote(p: Project, stripId: string, moduleId: string, source: string, text: string, when: number): Edit {
  return changeFit(p, stripId, moduleId, (f) => {
    if ((f.notes.find((n) => n.source === source)?.text ?? "") === text) return f;
    const rest = f.notes.filter((n) => n.source !== source);
    return { ...f, notes: text ? [...rest, { source, text, when }] : rest };
  });
}

/** An older Smart-rider becomes the fitted one: its own settings are let go of. */
export function useFittedRider(p: Project, stripId: string, moduleId: string): Edit {
  return withModule(p, stripId, moduleId, (m) => {
    if (m.kind !== "rider") return "That module is not Smart-rider.";
    if (m.fit) return "This is already the fitted Smart-rider.";
    const { smart: _gone, ...rest } = m;
    return { ...rest, fit: FIT_NEW };
  });
}

/** Where a file's sample plays on the channel: once for every clip that holds it. */
export function placesOf(clips: readonly Clip[], source: string, at: number): number[] {
  return clips.filter((c) => c.source === source && at >= c.sourceStart && at < c.sourceStart + c.length).map((c) => c.start + at - c.sourceStart).sort((a, b) => a - b);
}

/** The clip that plays at a place of the song: the one on top. */
export function clipAt(clips: readonly Clip[], at: number): Clip | null {
  let best: Clip | null = null;
  for (const c of clips) if (at >= c.start && at < c.start + c.length && (!best || (c.over ?? 0) > (best.over ?? 0) || ((c.over ?? 0) === (best.over ?? 0) && c.start > best.start))) best = c;
  return best;
}

/** Why the rider cannot read a channel, as the page refuses a file, or null. */
export function fitRefusal(clips: readonly Clip[], rate: number): string | null {
  if (clips.length === 0) return "The channel has no audio yet. Put a clip on it on the Deck.";
  const n = clips.reduce((a, c) => Math.max(a, c.start + c.length), 0) - fitOrigin(clips);
  if (n < rate) return "This channel is shorter than one second, so there is nothing for Smart-rider to read.";
  if (n > rate * 60 * 10) return "This channel is longer than 10 minutes: cut it first.";
  return null;
}

/** The channel's clips as the rider sees them: its first sample and its frames' length. */
export function fitOrigin(clips: readonly Clip[]): number {
  return clips.reduce((a, c) => Math.min(a, c.start), Number.MAX_SAFE_INTEGER);
}

/** The flags of a strip whose audio is on the channel, in the order they were set. */
export function activeFlags(f: RiderFit, clips: readonly Clip[]): FitFlag[] {
  const here = new Set(clips.map((c) => c.source));
  return f.flags.filter((x) => x.strip === f.strip && here.has(x.source)).sort((a, b) => a.when - b.when);
}

/** A strip's modules as far as they are heard: a fitted rider's notes, its flags on other chains and
 *  the figures kept with a flag change no sound, so no render's key holds them. */
export function heardModules<M extends { readonly kind: string }>(modules: readonly M[]): readonly M[] {
  if (!modules.some((m) => (m as { fit?: RiderFit }).fit)) return modules;
  return modules.map((m) => {
    const fit = (m as { fit?: RiderFit }).fit;
    if (!fit) return m;
    const flags = fit.useFlags ? fit.flags.filter((f) => f.strip === fit.strip).sort((a, b) => a.when - b.when).map((f) => ({ source: f.source, from: f.from, dips: f.dips })) : [];
    return { ...m, fit: { strip: fit.strip, depth: fit.depth, threshold: fit.threshold, flags } };
  });
}

/** What the rider takes off each frame, dB, after the dials and the flags: a frame's dip times
 *  Depth, dropped below Threshold, and a flag's own value wherever one says so. */
export function fitShape(depth: Float32Array, f: RiderFit, clips: readonly Clip[], rate: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(depth.length);
  if (f.depth === 0) return out;
  for (let i = 0; i < out.length; i++) {
    const d = depth[i]! * f.depth;
    out[i] = d >= f.threshold && d > 0 ? d : 0;
  }
  if (!f.useFlags) return out;
  const origin = fitOrigin(clips);
  const hop = rate / FIT_FRAMES;
  for (const x of activeFlags(f, clips)) {
    for (const c of clips) {
      if (c.source !== x.source) continue;
      const first = Math.round((c.start + x.from - c.sourceStart - origin) / hop);
      // Only the frames this clip plays, and not those another clip covers.
      const lo = Math.max(0, first, Math.ceil((c.start - origin) / hop));
      const hi = Math.min(out.length - 1, first + x.dips.length - 1, Math.floor((c.start + c.length - origin) / hop));
      for (let i = lo; i <= hi; i++) {
        const top = clipAt(clips, origin + Math.round(i * hop));
        if (top === c || top === null) out[i] = x.dips[i - first]!;
      }
    }
  }
  return out;
}

/** The run of dipped frames at a frame, or the nearest within `reach` frames. */
export function dipAround(shape: ArrayLike<number>, f: number, reach: number): readonly [number, number] | null {
  let s = -1;
  if (shape[f]! > 0) s = f;
  else
    for (let d = 1; d <= reach && s < 0; d++) {
      if (f - d >= 0 && shape[f - d]! > 0) s = f - d;
      else if (f + d < shape.length && shape[f + d]! > 0) s = f + d;
    }
  if (s < 0) return null;
  let a = s;
  let b = s;
  while (a > 0 && shape[a - 1]! > 0) a--;
  while (b < shape.length - 1 && shape[b + 1]! > 0) b++;
  return [a, b];
}

const tenth = (v: number) => Math.round(v * 10) / 10;

/** The dips a flag at frame `f` sets: its first frame, and what every frame is now and becomes. */
export function flagDips(shape: Float32Array, f: number, kind: FitFlagKind): { readonly first: number; readonly was: number[]; readonly dips: number[] } | string {
  let a: number;
  let b: number;
  const dips: number[] = [];
  if (kind === "add") {
    if (shape[f]! >= 6) return `There is already a dip of ${shape[f]!.toFixed(1)} dB here. Use “Deeper” instead.`;
    a = Math.max(0, f - 8);
    b = Math.min(shape.length - 1, f + 8);
    for (let i = a; i <= b; i++) dips.push(tenth(Math.max(shape[i]!, 6 * (0.5 + 0.5 * Math.cos((Math.PI * (i - f)) / 9)))));
  } else {
    const at = dipAround(shape, f, 30);
    if (!at) return "No dip within 0.15 s of the playhead. Use “Dip missing here” to add one.";
    a = at[0];
    b = Math.min(at[1], a + FIT_FLAG_FRAMES - 1);
    for (let i = a; i <= b; i++) {
      const d = shape[i]!;
      dips.push(tenth(kind === "remove" ? 0 : kind === "deeper" ? Math.min(30, d + 3) : d - 3 < 1 ? 0 : d - 3));
    }
  }
  return { first: a, was: Array.from(shape.subarray(a, b + 1), tenth), dips };
}

/** A flag at the song's sample `at` on a channel analysed from its first clip, or why not.
 *  `features` holds 67 whole hundredths a frame, kept with the flag for the next fit. */
export function makeFlag(p: Project, clips: readonly Clip[], fit: RiderFit, shape: Float32Array, features: Int16Array, at: number, kind: FitFlagKind, when: number): FitFlag | string {
  const c = clipAt(clips, at);
  if (!c) return "There is no clip under the playhead. Put it on the voice and try again.";
  const hop = p.rate / FIT_FRAMES;
  const origin = fitOrigin(clips);
  const f = Math.min(shape.length - 1, Math.max(0, Math.round((at - origin) / hop)));
  const d = flagDips(shape, f, kind);
  if (typeof d === "string") return d;
  const inFile = at - c.start + c.sourceStart;
  return {
    id: `${c.source}_p${fit.strip}_${kind}_${Math.round((inFile * 1_000) / p.rate)}`,
    source: c.source, strip: fit.strip, kind, at: samples(inFile), from: Math.round(origin + d.first * hop) - c.start + c.sourceStart,
    depth: fit.depth, threshold: fit.threshold, was: d.was, dips: d.dips,
    features: packHundredths(features.subarray(d.first * FIT_FEATURES, (d.first + d.dips.length) * FIT_FEATURES)), when,
  };
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** 16-bit numbers as base64, low byte first. */
export function packHundredths(v: Int16Array): string {
  const b = new Uint8Array(v.length * 2);
  const w = new DataView(b.buffer);
  v.forEach((x, i) => w.setInt16(2 * i, x, true));
  let s = "";
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i]! << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    s += B64[n >> 18]! + B64[(n >> 12) & 63]! + (i + 1 < b.length ? B64[(n >> 6) & 63]! : "=") + (i + 2 < b.length ? B64[n & 63]! : "=");
  }
  return s;
}
export function unpackHundredths(s: string): Int16Array {
  const clean = s.replace(/=+$/, "");
  const b = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let n = 0;
  let bits = 0;
  let o = 0;
  for (const ch of clean) {
    n = ((n << 6) | B64.indexOf(ch)) & 0xffffff;
    bits += 6;
    if (bits >= 8) b[o++] = (n >> (bits -= 8)) & 255;
  }
  const w = new DataView(b.buffer);
  return Int16Array.from({ length: b.length >> 1 }, (_, i) => w.getInt16(2 * i, true));
}

/** Every flag and note of a Smart-rider as the page's database holds them (`rd_flags`,
 *  `rd_notes`), so that the model can be fitted again with them. */
export function flagsFile(p: Project, fit: RiderFit): string {
  const file = (id: string) => p.pool.find((s) => s.id === id);
  const idOf = (id: string) => (file(id)?.fingerprint ?? id).slice(0, 40);
  return `${JSON.stringify({
    rd_flags: fit.flags.map((f) => {
      const t = Math.round((f.at * 1_000) / p.rate);
      const s = file(f.source);
      return {
        v: 1, model: FIT_MODEL, id: `${idOf(f.source)}_p${f.strip}_${f.kind}_${t}`, fileId: idOf(f.source), fileName: s?.name ?? "", dur: s ? Math.round((s.length / p.rate) * 100) / 100 : 0,
        preset: f.strip, kind: f.kind, t: t / 1_000, fa: Math.round((f.from * FIT_FRAMES) / p.rate), k: f.depth, thr: f.threshold, pred: f.was, tgt: f.dips,
        F: f.features === null ? null : Array.from(unpackHundredths(f.features), (x) => x / 100), at: f.when, deleted: false,
      };
    }),
    rd_notes: fit.notes.map((n) => ({ v: 1, fileId: idOf(n.source), fileName: file(n.source)?.name ?? "", text: n.text, at: n.when })),
  })}\n`;
}
