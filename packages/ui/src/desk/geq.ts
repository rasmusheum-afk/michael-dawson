// The Graph EQ artifact's words, numbers and analyser for the EQ's window
// (reference/demos/graph-eq.html; owner's notes, 2026-12-10: "All FX should closely match their
// corresponding artifacts"). Display only: nothing here makes sound.
import { EQ_MAX_HZ, EQ_MIN_HZ, qOfOctaves, type BandDynamic, type BandKind, type EqBand, type EqPlace } from "@md/project";
import type { EqSpectrum } from "./Desk.tsx";
import { bandDb } from "./taper.ts";

export const MINUS = "−";

/** The artifact's eight regions, their edges and what each is for. */
export const REGIONS = ["Sub", "Bass", "Low-mid", "Mid", "Upper-mid", "Presence", "Brilliance", "Air"] as const;
export const REGION_TIPS = [
  "Rumble and weight you feel more than hear",
  "Bass: warmth and body",
  "Low mids: where mud builds up",
  "Mids: the body of voices and instruments",
  "Upper mids: clarity, and harshness when too much",
  "Presence: edge and definition",
  "Brilliance: sparkle and sizzle",
  "Air: openness at the very top",
] as const;
export const EDGES = [EQ_MIN_HZ, 60, 250, 500, 2_000, 4_000, 6_000, 12_000, EQ_MAX_HZ] as const;
/** Which region a frequency is in (the artifact's rangeIdx). */
export function regionOf(f: number): number {
  let i = 0;
  while (i < REGIONS.length - 1 && f >= EDGES[i + 1]!) i++;
  return i;
}

/** The Bark bands' edges and a frequency's band (1 to 24), as the artifact's. */
export const BARK = [0, 100, 200, 300, 400, 510, 630, 770, 920, 1080, 1270, 1480, 1720, 2000, 2320, 2700, 3150, 3700, 4400, 5300, 6400, 7700, 9500, 12000, 15500] as const;
export function barkIdx(f: number): number {
  for (let k = 1; k < BARK.length; k++) if (f < BARK[k]!) return k;
  return 24;
}
export const barkLabel = (f: number): string => {
  const k = barkIdx(f);
  return `Bark ${k}, ${Math.round(BARK[k - 1]!)}–${Math.round(BARK[k]!)} Hz`;
};
/** The Bark bands a bell spans: "Bark 9–11, 920–1480 Hz". */
export function barkSpan(f: number, widthOct: number): string {
  const a = barkIdx(f * 2 ** (-widthOct / 2));
  const b = barkIdx(f * 2 ** (widthOct / 2));
  return `${a === b ? `Bark ${a}` : `Bark ${a}–${b}`}, ${Math.round(BARK[a - 1]!)}–${Math.round(BARK[b]!)} Hz`;
}

/** The artifact's point types and their names. */
export const TYPES: readonly (readonly [BandKind, string])[] = [["peaking", "Bell"], ["lowshelf", "Low shelf"], ["highshelf", "High shelf"], ["highpass", "Low cut"], ["lowpass", "High cut"]];
export const typeName = (k: BandKind): string => TYPES.find((x) => x[0] === k)?.[1] ?? k;
export const isCut = (b: Pick<EqBand, "kind">): boolean => b.kind === "highpass" || b.kind === "lowpass";
export const hasGain = (b: Pick<EqBand, "kind">): boolean => !isCut(b);
export const isShelf = (b: Pick<EqBand, "kind">): boolean => b.kind === "lowshelf" || b.kind === "highshelf";
/** A bell's width in octaves from its Q, and back (the artifact's wOfQ and qOfW). */
export const octavesOfQ = (q: number): number => (2 * Math.asinh(1 / (2 * q))) / Math.LN2;
export const qOfWidth = (w: number): number => qOfOctaves(w);

// ---- where a point acts: our places as the artifact's layers ----

export const PARTNER: Readonly<Record<EqPlace, EqPlace>> = { stereo: "stereo", mid: "side", side: "mid", left: "right", right: "left" };
export const NAME: Readonly<Record<EqPlace, string>> = { stereo: "Stereo", mid: "Mid", side: "Side", left: "Left", right: "Right" };
export const placeOf = (b: Pick<EqBand, "place">): EqPlace => b.place ?? "stereo";
/** A Mid/Side or Left/Right point with gain: two linked dots, equal and opposite. */
export const isPair = (b: Pick<EqBand, "place" | "kind">): boolean => placeOf(b) !== "stereo" && hasGain(b);
/** A pair's two images in the artifact's order (Mid then Side, Left then Right). */
export function imagesOf(b: Pick<EqBand, "place" | "kind">): readonly [EqPlace, EqPlace] | null {
  if (!isPair(b)) return null;
  const pl = placeOf(b);
  return pl === "mid" || pl === "side" ? ["mid", "side"] : ["left", "right"];
}
/** The sign a point gives one image: its own +1, its partner's −1 (a pair), or none. */
export function signOn(b: Pick<EqBand, "place" | "kind">, image: EqPlace): 1 | -1 | null {
  const pl = placeOf(b);
  if (pl === "stereo" || pl === image) return 1;
  if (hasGain(b) && PARTNER[pl] === image) return -1;
  return null;
}
/** A point's gain on its dot (0 the first image, 1 the second). */
export function dotGain(b: EqBand, dot: 0 | 1): number {
  const im = imagesOf(b);
  return im ? b.gainDb * (signOn(b, im[dot]) ?? 1) : b.gainDb;
}
/** The pair kind of a place, as the artifact's Placement buttons name it. */
export const pairOf = (pl: EqPlace): "stereo" | "ms" | "lr" | EqPlace => (pl === "mid" || pl === "side" ? "ms" : pl === "left" || pl === "right" ? "lr" : "stereo");
/** The artifact's Placement as a place: a pair keeps which of its images leads; a cut acts on one. */
export function placeFor(b: EqBand, choice: "stereo" | "ms" | "lr" | EqPlace): EqPlace {
  if (choice === "stereo") return "stereo";
  if (isCut(b)) return choice === "ms" ? "mid" : choice === "lr" ? "left" : choice;
  const second = placeOf(b) === "side" || placeOf(b) === "right";
  if (choice === "ms" || choice === "mid" || choice === "side") return second ? "side" : "mid";
  return second ? "right" : "left";
}
/** What the artifact's chips and screen readers call a point's place. */
export function layerName(b: EqBand): string {
  const pl = placeOf(b);
  if (pl === "stereo") return "";
  if (isCut(b)) return `${NAME[pl]} only`;
  return pl === "mid" || pl === "side" ? "Mid / Side" : "Left / Right";
}
export function layerBadge(b: EqBand): string {
  const pl = placeOf(b);
  if (pl === "stereo") return "";
  if (isCut(b)) return NAME[pl][0]!;
  return pl === "mid" || pl === "side" ? "M/S" : "L/R";
}

// ---- the curve ----

/** A point's response in dB at `f`: a cut with a slope is that many Butterworth sections over
 *  12 dB per octave, as the engine runs it. */
export function pointDb(b: Pick<EqBand, "kind" | "freq" | "q" | "gainDb" | "slope">, f: number, rate: number): number {
  if (isCut(b) && b.slope) {
    const m = b.slope / 12;
    let s = 0;
    for (let k = 0; k < m; k++) s += bandDb({ kind: b.kind, freq: b.freq, q: 1 / (2 * Math.sin(((2 * k + 1) * Math.PI) / (4 * m))), gainDb: 0 }, f, rate);
    return s;
  }
  return bandDb(b, f, rate);
}
/** A dot's height: the point's own response at its frequency on that image (a shelf's dot sits
 *  at half its gain, a cut's at −3 dB, as the artifact draws them). */
export function dotDb(b: EqBand, dot: 0 | 1, rate: number, gain = dotGain(b, dot)): number {
  return pointDb({ ...b, gainDb: gain }, b.freq, rate);
}
/** The response of the points on one image at `f` (the Stereo image: Stereo points alone). */
export function imageDb(bands: readonly EqBand[], image: EqPlace, f: number, rate: number, skip = -1): number {
  let s = 0;
  bands.forEach((b, i) => {
    if (!b.on || i === skip) return;
    const sign = image === "stereo" ? (placeOf(b) === "stereo" ? 1 : null) : signOn(b, image);
    if (sign !== null) s += pointDb({ ...b, gainDb: b.gainDb * sign }, f, rate);
  });
  return s;
}

/** Which curves the artifact draws, and how: the first image solid, the second dashed, those
 *  not looked at faint. */
export interface CurvePlan {
  readonly k: EqPlace;
  readonly dash: readonly number[];
  readonly lw: number;
  readonly a: number;
}
export function curvePlan(bands: readonly EqBand[], view: EqPlace): CurvePlan[] {
  let ms = false;
  let lr = false;
  for (const b of bands) {
    if (!b.on) continue;
    const pl = placeOf(b);
    if (pl === "mid" || pl === "side") ms = true;
    if (pl === "left" || pl === "right") lr = true;
  }
  if (!ms && !lr && view === "stereo") return [{ k: "stereo", dash: [], lw: 3, a: 1 }];
  const showMs = (view === "stereo" && ms) || view === "mid" || view === "side";
  const showLr = (view === "stereo" && lr) || view === "left" || view === "right";
  const both = showMs && showLr;
  const dim = (k: EqPlace) => (view === "stereo" || view === k ? 1 : 0.32);
  const out: CurvePlan[] = [];
  if (showMs) out.push({ k: "mid", dash: [], lw: both ? 2.4 : 3, a: dim("mid") }, { k: "side", dash: [9, 6], lw: both ? 2.4 : 3, a: dim("side") });
  if (showLr) out.push({ k: "left", dash: [], lw: both ? 1.7 : 3, a: dim("left") }, { k: "right", dash: [9, 6], lw: both ? 1.7 : 3, a: dim("right") });
  return out;
}

// ---- words and numbers ----

/** Frequencies to a tenth of a hertz below 1 kHz and to the hertz above. */
export const roundHz = (f: number): number => (f < 1000 ? Math.round(f * 10) / 10 : Math.round(f));
/** "208 Hz", "2.5 kHz", "12.5 kHz", "45.0 Hz", as the artifact writes them. */
export function fmtHz(f: number): string {
  if (f >= 1000) return `${+(f / 1000).toFixed(f >= 10_000 ? 1 : 2)} kHz`;
  return f >= 100 ? `${Math.round(f)} Hz` : `${+f.toFixed(1)} Hz`;
}
/** "+3.0 dB", "−1.5 dB", "0.0 dB". */
export function fmtDb(g: number, d = 1): string {
  const r = Math.abs(g).toFixed(d);
  const e = 0.5 * 10 ** -d;
  return `${g < -e ? MINUS : g > e ? "+" : ""}${r} dB`;
}
export const fmtMs = (ms: number): string => (ms >= 100 ? `${Math.round(ms)} ms` : ms >= 10 ? `${+ms.toFixed(0)} ms` : `${+ms.toFixed(1)} ms`);
const NOTES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"] as const;
/** A frequency's nearest note, such as "D♯7" (none outside MIDI notes 12 to 127). */
export function noteOf(f: number): string {
  const n = Math.round(12 * Math.log2(f / 440) + 69);
  return n < 12 || n > 127 ? "" : `${NOTES[n % 12]}${Math.floor(n / 12) - 1}`;
}
/** "1.2k", "1200", "1.2 kHz" or "80 Hz" as Hz; NaN when it is not a frequency. */
export function parseHz(s: string): number {
  const m = /^([\d.]+)\s*(k|khz|hz)?/.exec(s.trim().toLowerCase().replace(",", "."));
  if (!m) return Number.NaN;
  const v = Number.parseFloat(m[1]!);
  return m[2]?.[0] === "k" ? v * 1000 : v;
}
export const parseNum = (s: string): number => Number.parseFloat(s.replace(",", ".").replace(MINUS, "-"));

/** The artifact's four ways a dynamic point reacts. */
export type Mode = "dl" | "ul" | "uq" | "dq";
export const MODES: Readonly<Record<Mode, string>> = { dl: "Turns down when loud", ul: "Turns up when loud", uq: "Turns up when quiet", dq: "Turns down when quiet" };
export const modeOf = (d: BandDynamic): Mode => (d.dir === "louder" ? (d.rangeDb < 0 ? "dl" : "ul") : d.rangeDb < 0 ? "dq" : "uq");
export function withMode(d: BandDynamic, m: Mode): BandDynamic {
  const a = Math.abs(d.rangeDb) || 4;
  return { ...d, dir: m === "uq" || m === "dq" ? "quieter" : "louder", rangeDb: m[0] === "d" ? -a : a };
}

/** A point in words, for its chip and for screen readers (the artifact's chipTxt). */
export function chipText(b: EqBand): string {
  const im = imagesOf(b);
  const where = layerName(b);
  return `${typeName(b.kind)}${where ? ` ${where}` : ""} ${fmtHz(b.freq)}${isCut(b) ? "" : ` ${fmtDb(b.gainDb)}${im ? ` on ${NAME[placeOf(b)]}, the opposite on ${NAME[PARTNER[placeOf(b)]]}` : ""}`}`;
}

/** The artifact's hover text: "Mid, 1.2 kHz (D♯6), +3.0 dB, Mid, Bark 9". */
export function tipText(f: number, g: number | null, view: EqPlace | null, extra = ""): string {
  const nt = noteOf(f);
  return `${view && view !== "stereo" ? `${NAME[view]}, ` : ""}${fmtHz(f)}${nt ? ` (${nt})` : ""}${g === null ? "" : `, ${fmtDb(g)}`}, ${REGIONS[regionOf(f)]}, Bark ${barkIdx(f)}${extra}`;
}

// ---- the analyser (the artifact's, on this channel's frames) ----

/** −120..0 dB as 0..255, back to power. */
export const POW: Float64Array = (() => {
  const a = new Float64Array(256);
  for (let b = 0; b < 256; b++) a[b] = 10 ** ((-120 + (b / 255) * 120) / 10);
  return a;
})();
/** Rows per octave, and each row's centre frequency. */
export const rowsPerOct = (s: EqSpectrum): number => s.db.length / Math.log2(s.fmax / s.fmin);
export const rowFreq = (s: EqSpectrum, r: number): number => s.fmin * (s.fmax / s.fmin) ** ((r + 0.5) / s.db.length);
export const rowOfFreq = (s: EqSpectrum, f: number): number => Math.min(s.db.length - 1, Math.max(0, rowsPerOct(s) * Math.log2(f / s.fmin) - 0.5));

/** The Mid and Side power per row over a stretch of columns (the artifact's planeRows), or over
 *  the whole song. */
export function planes(s: EqSpectrum, c0 = 0, c1 = s.cols - 1): { pm: Float64Array; ps: Float64Array } {
  const rows = s.db.length;
  const pm = new Float64Array(rows);
  const ps = new Float64Array(rows);
  const n = c1 - c0 + 1;
  for (let r = 0; r < rows; r++) {
    let a = 0;
    let b = 0;
    const o = r * s.cols;
    for (let c = c0; c <= c1; c++) {
      a += POW[s.mid[o + c]!]!;
      if (s.side) b += POW[s.side[o + c]!]!;
    }
    pm[r] = a / n;
    ps[r] = b / n;
  }
  return { pm, ps };
}
/** The columns within half a second of a project sample. */
export function columnsAt(s: EqSpectrum, at: number, rate: number): [number, number] {
  const per = s.span / s.cols;
  const c0 = Math.min(s.cols - 1, Math.max(0, Math.floor((at - rate / 2 - s.from) / per)));
  const c1 = Math.min(s.cols - 1, Math.max(c0, Math.ceil((at + rate / 2 - s.from) / per) - 1));
  return [c0, c1];
}
/** The artifact's smoothing: a third, a sixth or a twelfth of an octave around each row. */
export function smooth(p: Float64Array, s: EqSpectrum, mode: "3" | "6" | "12"): Float64Array {
  const rpo = rowsPerOct(s);
  const hw = Math.max(1, Math.round(rpo * (mode === "12" ? 1 / 24 : mode === "6" ? 1 / 12 : 1 / 6)));
  const pre = new Float64Array(p.length + 1);
  for (let r = 0; r < p.length; r++) pre[r + 1] = pre[r]! + p[r]!;
  const out = new Float64Array(p.length);
  for (let r = 0; r < p.length; r++) {
    const a = Math.max(0, r - hw);
    const b = Math.min(p.length - 1, r + hw);
    out[r] = (pre[b + 1]! - pre[a]!) / (b - a + 1);
  }
  return out;
}
/** Each image's response at the analyser's rows, the points at rest. */
export function rowCurves(s: EqSpectrum, bands: readonly EqBand[], rate: number): Record<EqPlace, Float64Array> {
  const n = s.db.length;
  const o = { stereo: new Float64Array(n), mid: new Float64Array(n), side: new Float64Array(n), left: new Float64Array(n), right: new Float64Array(n) };
  for (const b of bands) {
    if (!b.on) continue;
    for (const im of ["stereo", "mid", "side", "left", "right"] as const) {
      const sign = im === "stereo" ? (placeOf(b) === "stereo" ? 1 : null) : placeOf(b) === "stereo" ? null : signOn(b, im);
      if (sign === null) continue;
      const a = o[im];
      for (let r = 0; r < n; r++) a[r] = a[r]! + pointDb({ ...b, gainDb: b.gainDb * sign }, rowFreq(s, r), rate);
    }
  }
  return o;
}
const P10 = (x: number) => 10 ** (x / 10);
/** The power of one image per row, before or after the EQ (the artifact's viewPow: Left and
 *  Right are told from Mid and Side, their mean power exact and their difference not). */
export function viewPow(view: EqPlace, pm: Float64Array, ps: Float64Array, rc: Record<EqPlace, Float64Array> | null): Float64Array {
  const out = new Float64Array(pm.length);
  for (let r = 0; r < pm.length; r++) {
    const m = pm[r]!;
    const sd = ps[r]!;
    if (!rc) {
      out[r] = view === "mid" ? m : view === "side" ? sd : m + sd;
      continue;
    }
    const st = rc.stereo[r]!;
    const gm = m * P10(st + rc.mid[r]!);
    const gs = sd * P10(st + rc.side[r]!);
    const lrA = (P10(rc.left[r]!) + P10(rc.right[r]!)) / 2;
    out[r] = view === "mid" ? gm * lrA : view === "side" ? gs * lrA : view === "left" ? (gm + gs) * P10(rc.left[r]!) : view === "right" ? (gm + gs) * P10(rc.right[r]!) : (gm + gs) * lrA;
  }
  return out;
}

// ---- the Sweep's strip: how far each frequency stands out from its surroundings ----

/** How far each row stands out from the third of an octave around it, in dB: a narrow window
 *  (about a tenth of an octave) against the rest of the wide one (the artifact's excOf). */
export function standOut(p: Float64Array, s: EqSpectrum): Float64Array {
  const rpo = rowsPerOct(s);
  const hwN = Math.max(2, Math.round(rpo / 10));
  const hwS = Math.round(rpo / 3);
  const n = p.length;
  const cs = new Float64Array(n + 1);
  for (let r = 0; r < n; r++) cs[r + 1] = cs[r]! + p[r]!;
  const out = new Float64Array(n);
  for (let r = 0; r < n; r++) {
    const a = Math.max(0, r - hwN);
    const b = Math.min(n - 1, r + hwN);
    const c = Math.max(0, r - hwS);
    const d = Math.min(n - 1, r + hwS);
    const fs = cs[b + 1]! - cs[a]!;
    const fn = b - a + 1;
    const bs = cs[d + 1]! - cs[c]! - fs;
    const bn = d - c + 1 - fn;
    out[r] = bn > 0 && fs > 0 && bs > 0 ? 10 * Math.log10(fs / fn) - 10 * Math.log10(bs / bn) : 0;
  }
  return out;
}
export interface Resonance {
  readonly row: number;
  readonly freq: number;
  readonly exc: number;
  /** Its width in octaves, where it stands out by within 3 dB of its top. */
  readonly widthOct: number;
}
/** The resonances ‹ Peak and Peak › step to (the artifact's detect): rows from 40 Hz to 16 kHz
 *  standing out by 4 dB or more, the highest in their neighbourhood, at most twelve, at least a
 *  sixth of an octave apart, low to high. */
export function resonances(exc: Float64Array, s: EqSpectrum, sens = 4): Resonance[] {
  const rpo = rowsPerOct(s);
  const hwN = Math.max(2, Math.round(rpo / 10));
  const n = exc.length;
  let r40 = 0;
  let r16k = n - 1;
  for (let r = 0; r < n; r++) {
    if (rowFreq(s, r) < 40) r40 = r + 1;
    if (rowFreq(s, r) <= 16_000) r16k = r;
  }
  const cand: Resonance[] = [];
  const w = hwN + 1;
  for (let r = r40; r <= r16k; r++) {
    const e = exc[r]!;
    if (e < sens) continue;
    let top = true;
    for (let j = Math.max(0, r - w); j <= Math.min(n - 1, r + w); j++) {
      if (j === r) continue;
      if (j < r ? exc[j]! > e : exc[j]! >= e) {
        top = false;
        break;
      }
    }
    if (!top) continue;
    let l = r;
    let h = r;
    while (l > 0 && exc[l]! > e - 3) l--;
    while (h < n - 1 && exc[h]! > e - 3) h++;
    cand.push({ row: r, freq: rowFreq(s, r), exc: e, widthOct: Math.min(1, Math.max(1 / 12, (h - l) / rpo)) });
  }
  cand.sort((a, b) => b.exc - a.exc);
  const keep: Resonance[] = [];
  for (const c of cand) {
    if (keep.every((k) => Math.abs(Math.log2(c.freq / k.freq)) > 1 / 6)) keep.push(c);
    if (keep.length >= 12) break;
  }
  return keep.sort((a, b) => a.freq - b.freq);
}
/** How steadily a row stands out: the share of the frames in which it stands out by at least
 *  half of what it does on average (the artifact's persAt). */
export function persistence(s: EqSpectrum, row: number, exc: number): number {
  const rpo = rowsPerOct(s);
  const hwN = Math.max(2, Math.round(rpo / 10));
  const hwS = Math.round(rpo / 3);
  const n = s.db.length;
  const a = Math.max(0, row - hwN);
  const b = Math.min(n - 1, row + hwN);
  const c = Math.max(0, row - hwS);
  const d = Math.min(n - 1, row + hwS);
  const fn = b - a + 1;
  const bn = d - c + 1 - fn;
  const need = Math.max(2, exc * 0.5);
  let cnt = 0;
  let act = 0;
  for (let col = 0; col < s.cols; col++) {
    let fs = 0;
    let all = 0;
    for (let r = c; r <= d; r++) {
      const v = POW[s.mid[r * s.cols + col]!]! + (s.side ? POW[s.side[r * s.cols + col]!]! : 0);
      all += v;
      if (r >= a && r <= b) fs += v;
    }
    const bs = all - fs;
    if (bs / bn < 1e-10) continue;
    act++;
    if (10 * Math.log10(fs / fn + 1e-30) - 10 * Math.log10(bs / bn) >= need) cnt++;
  }
  return act ? cnt / act : 0;
}
/** What the Sweep suggests for what it stands on: a static cut for a steady resonance, a
 *  dynamic one for one that comes and goes, none where nothing stands out by 3 dB. */
export const suggest = (exc: number, pers: number): "static" | "dynamic" | null => (exc >= 3 ? (pers >= 0.6 ? "static" : "dynamic") : null);

/** The level meter's scale for a point: its level's 1st to 99.9th percentile, 4 dB beyond, or
 *  −80 to −10 dB until it is known (the artifact's meterScale). */
export function meterScale(levels: Float32Array | null): { lo: number; hi: number; min: number; max: number } | null {
  if (!levels || levels.length === 0) return null;
  const s = Float32Array.from(levels).sort();
  const at = (p: number) => s[Math.min(s.length - 1, Math.max(0, Math.floor(p * s.length)))]!;
  const min = at(0.01);
  const max = at(0.999);
  return { lo: Math.max(-110, min - 4), hi: Math.min(6, max + 4), min, max };
}

// ---- the frequency axis: logarithmic, with the artifact's lens that gives one region more room ----

/** The share of the width a region with more room takes (the artifact's LENS.share). */
export const LENS_SHARE = 0.62;
/** A region given more room, and how far open it is (0 to 1, while it opens and closes). */
export interface Lens {
  readonly a: number;
  readonly b: number;
  readonly k: number;
}
export interface AxisMap {
  uOf(f: number): number;
  fOfU(u: number): number;
  readonly u0: number;
  readonly u1: number;
}
/** The axis from 10 Hz to 22 kHz: the log of the frequency, warped so the lens's region takes its
 *  share of the width and the rest is squeezed into what is left, in proportion (the artifact's). */
export function axisMap(lens: Lens | null): AxisMap {
  const B0 = Math.log(EQ_MIN_HZ);
  const B1 = Math.log(EQ_MAX_HZ);
  if (!lens || lens.k < 0.002 || !(lens.a > 0)) return { uOf: (f) => Math.log(f), fOfU: (u) => Math.exp(u), u0: B0, u1: B1 };
  const ra = Math.max(B0, Math.log(lens.a));
  const rb = Math.min(B1, Math.log(lens.b));
  const T = B1 - B0;
  const l = Math.max(ra - B0, 1e-6);
  const r = Math.max(rb - ra, 1e-6);
  const t = Math.max(B1 - rb, 1e-6);
  const nat = r / T;
  const wr = (nat + (Math.max(LENS_SHARE, nat) - nat) * lens.k) * T;
  const rest = T - wr;
  const wl = Math.max((rest * l) / (l + t), 1e-9);
  const wt = Math.max((rest * t) / (l + t), 1e-9);
  const warp = (u: number) => (u <= ra ? B0 + ((u - B0) / l) * wl : u <= rb ? B0 + wl + ((u - ra) / r) * wr : B0 + wl + wr + ((u - rb) / t) * wt);
  const unwarp = (w: number) => {
    const w1 = B0 + wl;
    const w2 = w1 + wr;
    return w <= w1 ? B0 + ((w - B0) / wl) * l : w <= w2 ? ra + ((w - w1) / wr) * r : rb + ((w - w2) / wt) * t;
  };
  return { uOf: (f) => warp(Math.log(f)), fOfU: (u) => Math.exp(unwarp(u)), u0: B0, u1: B1 };
}

/** The graph's paddings (the artifact's G): the dB labels on the left, the Bark ticks on top, the
 *  frequency labels underneath. */
export const PAD = { l: 46, r: 12, t: 26, b: 20 } as const;
/** x of a frequency on a plot from x0, pw wide. */
export const xOfF = (ax: AxisMap, f: number, x0: number, pw: number): number => x0 + ((ax.uOf(f) - ax.u0) / (ax.u1 - ax.u0)) * pw;
export const fOfX = (ax: AxisMap, x: number, x0: number, pw: number): number => ax.fOfU(ax.u0 + ((x - x0) / pw) * (ax.u1 - ax.u0));

/** The frequency ticks: the round numbers first, then the others where there is room, so a region
 *  with more room gets more of them (the artifact's fTicks). */
export function fTicks(ax: AxisMap, x0: number, pw: number): [number, number][] {
  const lv: Record<string, number> = { 1: 0, 2: 1, 5: 1, 3: 2, 7: 2, 4: 3, 6: 3, 8: 3, 9: 3, 1.5: 3 };
  const gap = [26, 32, 40, 40];
  const cand: { f: number; x: number; l: number }[] = [];
  for (let d = 1; d <= 10_000; d *= 10) for (const b of [1, 1.5, 2, 3, 4, 5, 6, 7, 8, 9]) {
    const f = b * d;
    if (f < EQ_MIN_HZ * 0.999 || f > EQ_MAX_HZ * 1.001) continue;
    cand.push({ f, x: xOfF(ax, f, x0, pw), l: lv[String(b)]! });
  }
  const kept: { f: number; x: number }[] = [];
  for (let L = 0; L <= 3; L++) for (const c of cand) if (c.l === L && kept.every((k) => Math.abs(k.x - c.x) >= gap[L]!)) kept.push(c);
  return kept.map((c) => [c.f, c.x]);
}
export const fLabel = (f: number): string => (f >= 1000 ? `${+(f / 1000).toFixed(1)}k` : String(f));
/** A round step for a span drawn over `px` pixels with at least `minpx` between lines. */
export function niceStep(span: number, px: number, minpx: number): number {
  const raw = span / (px / minpx);
  const m = 10 ** Math.floor(Math.log10(raw));
  const r = raw / m;
  return (r <= 1 ? 1 : r <= 2 ? 2 : r <= 5 ? 5 : 10) * m;
}

/** The analyser's top: the 98.5th percentile of twenty snapshots across the song, 3 dB above (the
 *  artifact's fitSpec); its bottom is 62 dB below. */
export function specTop(s: EqSpectrum, mode: "3" | "6" | "12", rate: number): number {
  const vals: number[] = [];
  for (let i = 0; i < 20; i++) {
    const at = s.from + ((i + 0.5) / 20) * s.span;
    const [c0, c1] = columnsAt(s, at, rate);
    const { pm, ps } = planes(s, c0, c1);
    const tot = new Float64Array(pm.length);
    for (let r = 0; r < tot.length; r++) tot[r] = pm[r]! + ps[r]!;
    const sm = smooth(tot, s, mode);
    for (let r = 0; r < sm.length; r++) {
      const f = rowFreq(s, r);
      if (f > 30 && f < 16_000) vals.push(10 * Math.log10(sm[r]! + 1e-13));
    }
  }
  vals.sort((a, b) => a - b);
  return (vals[Math.floor(vals.length * 0.985)] ?? -40) + 3;
}

// ---- snapping (the artifact's, with the house's modifiers: ⌘ lets go of the magnet) ----

export type SnapF = "off" | "notes";
export type SnapG = "off" | "0.5" | "1" | "3";
export function snapFreq(f: number, mode: SnapF, free: boolean): number {
  if (free || mode === "off") return f;
  return 440 * 2 ** (Math.round(12 * Math.log2(f / 440)) / 12);
}
export function snapGain(g: number, step: SnapG, detent: boolean, free: boolean): number {
  if (free) return g;
  const st = step === "off" ? 0 : Number(step);
  let v = st ? Math.round(g / st) * st : g;
  if (detent && Math.abs(v) < 0.3) v = 0;
  return v;
}

// ---- a point's gain and range in the artifact's frame: on its first image (Mid or Left) ----

/** The gain on the first image of a pair (the artifact's n.g), or the point's own gain. */
export const g1Of = (b: EqBand): number => (imagesOf(b) ? dotGain(b, 0) : b.gainDb);
/** The point with that gain on its first image. */
export function withG1(b: EqBand, g: number): EqBand {
  const im = imagesOf(b);
  return { ...b, gainDb: im ? g * (signOn(b, im[0]) ?? 1) : g };
}
/** A dynamic point's range on one of its dots. */
export function dotRange(b: EqBand, dot: 0 | 1): number {
  const r = b.dynamic?.rangeDb ?? 0;
  const im = imagesOf(b);
  return im ? r * (signOn(b, im[dot]) ?? 1) : r;
}
/** The image a dot shows: Mid, Side, Left, Right, or null for a Stereo point. */
export function dotImage(b: EqBand, dot: 0 | 1): EqPlace | null {
  const im = imagesOf(b);
  if (im) return im[dot];
  return placeOf(b) === "stereo" ? null : placeOf(b);
}

// ---- colours: each region its own, read from the tokens by the painters ----

/** Each region's colour, low to high (the regions under the graph). */
export const REGION_COLOUR = ["--md-red", "--md-orange", "--md-amber", "--md-green", "--md-teal", "--md-blue", "--md-purple", "--md-pink"] as const;
export const colourOf = (f: number): string => `var(${REGION_COLOUR[regionOf(f)]})`;

/** A #RRGGBB colour with an alpha, for the painters (the tokens are hex). */
export function withAlpha(c: string, a: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(c.trim());
  if (!m) return c;
  const n = Number.parseInt(m[1]!, 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}
/** The curve's colours along the axis: each frequency in its region's colour. */
export function regionGradient(g: CanvasRenderingContext2D, ax: AxisMap, x0: number, pw: number, v: (n: string) => string, a = 1): CanvasGradient {
  const gr = g.createLinearGradient(x0, 0, x0 + pw, 0);
  for (let i = 0; i <= 24; i++) {
    const u = i / 24;
    gr.addColorStop(u, withAlpha(v(REGION_COLOUR[regionOf(fOfX(ax, x0 + u * pw, x0, pw))]!), a));
  }
  return gr;
}
/** "2.5k" on the tab. */
export const swLabel = (f: number): string => (f >= 1000 ? `${+(f / 1000).toFixed(f >= 10_000 ? 1 : 2)}k` : String(Math.round(f)));
