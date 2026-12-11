// What PAN+'s window reads of the mix (the owner's PAN+ artifact: its `remix` figures, `peaksOf`,
// `foldFlags`, `sums`, `chanSums`, `corrWin` and `earLevel`). Readouts for the window only: the
// mix never hears them. A channel's figures are gathered while the Stereo bounce renders, from
// what leaves its chain before the fader; a bounce's from its whole render.
import type { Engine } from "@md/engine-wasm";
import type { Project, Track } from "@md/project";
import { addPanned } from "./panner.ts";
import type { RenderedTrack } from "./mix.ts";

/** How many bins the timeline's waveform has (the artifact's 1200). */
export const PEAK_BINS = 1200;

/** The fold row's window in milliseconds: the artifact's 24 000 samples at 48 kHz. */
export const FOLD_WINDOW_MS = 500;
/** The fold row's window in samples at a rate. */
export const foldWindow = (rate: number) => Math.round((FOLD_WINDOW_MS * rate) / 1000);

/** One channel's sums over the song, as they gather. */
export interface PanChannelAcc {
  /** Its Stereo panner's output at unity: Σl², Σr², Σlr. */
  ll: number;
  rr: number;
  lr: number;
  /** Its highest sample there. */
  pk: number;
  /** Its own audio's power, Σx² for one side or Σ(l² + r²)/2 for two (the artifact's EN0). */
  e: number;
  n: number;
  /** Its own two sides per fold window: Σl², Σr², Σlr (two-sided channels only). */
  readonly wll: number[];
  readonly wrr: number[];
  readonly wlr: number[];
}

/** Add one block of a channel (its chain's output, before the fader) to its sums. */
export function panStatsAdd(engine: Engine, project: Project, strip: Track, t: RenderedTrack, from: number, length: number, acc: Map<string, PanChannelAcc>): void {
  let a = acc.get(strip.id);
  if (!a) acc.set(strip.id, (a = { ll: 0, rr: 0, lr: 0, pk: 0, e: 0, n: 0, wll: [], wrr: [], wlr: [] }));
  const pl = engine.alloc(length);
  const pr = engine.alloc(length);
  try {
    addPanned(engine, project, strip, pl, pr, t.l, t.r, 1, t.stereo, from, "stereo");
    const L = engine.read(pl);
    const R = engine.read(pr);
    for (let i = 0; i < length; i++) {
      const l = L[i]!;
      const r = R[i]!;
      a.ll += l * l;
      a.rr += r * r;
      a.lr += l * r;
      const m = Math.max(Math.abs(l), Math.abs(r));
      if (m > a.pk) a.pk = m;
    }
  } finally {
    engine.free(pl);
    engine.free(pr);
  }
  const x = engine.read(t.l);
  const win = foldWindow(project.rate);
  if (t.stereo) {
    const y = engine.read(t.r);
    for (let i = 0; i < length; i++) {
      const l = x[i]!;
      const r = y[i]!;
      a.e += 0.5 * (l * l + r * r);
      const k = Math.floor((from + i) / win);
      while (a.wll.length <= k) {
        a.wll.push(0);
        a.wrr.push(0);
        a.wlr.push(0);
      }
      a.wll[k] = a.wll[k]! + l * l;
      a.wrr[k] = a.wrr[k]! + r * r;
      a.wlr[k] = a.wlr[k]! + l * r;
    }
  } else {
    for (let i = 0; i < length; i++) a.e += x[i]! * x[i]!;
  }
  a.n += length;
}

/** A channel's figures for the window. */
export interface PanChannelFigures {
  /** Its Stereo panner's output at unity, per sample: mean l², r² and l·r. */
  readonly ll: number;
  readonly rr: number;
  readonly lr: number;
  /** Its highest sample there (the goniometer's scale). */
  readonly peak: number;
  /** Its own audio's mean power (the artifact's EN0). */
  readonly energy: number;
  /** Its own two sides' correlation per fold window (1 where silent); null for one side. */
  readonly corr: Float32Array<ArrayBuffer> | null;
}

export function channelFigures(a: PanChannelAcc, songLength: number, rate: number): PanChannelFigures {
  const n = a.n > 0 ? a.n : 1;
  let corr: Float32Array<ArrayBuffer> | null = null;
  if (a.wll.length > 0) {
    const nw = Math.ceil(songLength / foldWindow(rate));
    corr = new Float32Array(nw > 0 ? nw : 1);
    for (let k = 0; k < corr.length; k++) {
      const ll = a.wll[k] ?? 0;
      const rr = a.wrr[k] ?? 0;
      const lr = a.wlr[k] ?? 0;
      // The artifact's corrWin: lr / sqrt(ll·rr), 1 for a silent window.
      corr[k] = ll + rr < 1e-9 ? 1 : lr / Math.sqrt(ll * rr + 1e-18);
    }
  }
  return { ll: a.ll / n, rr: a.rr / n, lr: a.lr / n, peak: a.pk, energy: a.e / n, corr };
}

/** One bounce's figures: its loudness, peak and Match gain, the timeline's waveform and fold row,
 *  and how its two sides relate. */
export interface BounceFigures {
  /** Integrated loudness before Match, LUFS (−70 when nothing passes the gate). */
  readonly lufs: number;
  /** The highest sample before Match, linear. */
  readonly peak: number;
  /** The Match gain the format plays at, dB (0 for Stereo or with Match off). */
  readonly gainDb: number;
  /** max(|l|, |r|) per 1/1200 of the song, before Match. */
  readonly peaks: Float32Array<ArrayBuffer>;
  /** 2·Σlr / (Σl² + Σr²) per fold window (the artifact's foldFlags; 1 where silent): how far the
   *  two sides agree, so their mono sum keeps (1 + ρ)/2 of their power. Null for the Mono bounce,
   *  which has nothing left to fold. */
  readonly flags: Float32Array<ArrayBuffer> | null;
  /** The same over the whole bounce. */
  readonly rho: number;
  /** Side against mid and left against right, dB. */
  readonly side: number;
  readonly bal: number;
  /** Binaural only: each ear's K-weighted level (LUFS, ungated) and the ears' correlation. */
  readonly earL?: number;
  readonly earR?: number;
  readonly iacc?: number;
}

/** A bounce's figures over the song's first `song` samples (the timeline's span). `lufs` is its
 *  loudness when already measured (gated at −70, as measured here). */
export function bounceFigures(engine: Engine, l: Float32Array, r: Float32Array, song: number, rate: number, gainDb: number, folds: boolean, ears: boolean, lufs?: number): BounceFigures {
  const n = l.length < r.length ? l.length : r.length;
  const peaks = new Float32Array(PEAK_BINS);
  const span = song > 0 ? song : n;
  for (let b = 0; b < PEAK_BINS; b++) {
    const j0 = Math.floor((b * span) / PEAK_BINS);
    const j1 = Math.min(n, Math.floor(((b + 1) * span) / PEAK_BINS));
    let m = 0;
    for (let j = j0; j < j1; j++) {
      const v = Math.max(Math.abs(l[j]!), Math.abs(r[j]!));
      if (v > m) m = v;
    }
    peaks[b] = m;
  }
  let ll = 0;
  let rr = 0;
  let lr = 0;
  let peak = 0;
  for (let j = 0; j < n; j++) {
    const a = l[j]!;
    const b = r[j]!;
    ll += a * a;
    rr += b * b;
    lr += a * b;
    const m = Math.max(Math.abs(a), Math.abs(b));
    if (m > peak) peak = m;
  }
  let flags: Float32Array<ArrayBuffer> | null = null;
  if (folds) {
    const win = foldWindow(rate);
    flags = new Float32Array(Math.max(1, Math.ceil(span / win)));
    for (let k = 0; k < flags.length; k++) {
      let wl = 0;
      let wr = 0;
      let wx = 0;
      for (let j = k * win, e = Math.min(n, (k + 1) * win); j < e; j++) {
        wl += l[j]! * l[j]!;
        wr += r[j]! * r[j]!;
        wx += l[j]! * r[j]!;
      }
      flags[k] = wl + wr < 1e-8 ? 1 : (2 * wx) / (wl + wr);
    }
  }
  // Mid and side power; rounding can leave either a hair below zero.
  const M = Math.max(0, 0.25 * (ll + rr + 2 * lr));
  const S = Math.max(0, 0.25 * (ll + rr - 2 * lr));
  const bl = engine.load(l.subarray(0, n));
  const br = engine.load(r.subarray(0, n));
  try {
    const lu = lufs ?? engine.integratedLoudness(bl, br, rate);
    const out: BounceFigures = {
      lufs: lu > -70 ? lu : -70,
      peak,
      gainDb,
      peaks,
      flags,
      rho: (2 * lr) / (ll + rr + 1e-12),
      side: 10 * Math.log10((S + 1e-12) / (M + 1e-12)),
      bal: 10 * Math.log10((ll + 1e-12) / (rr + 1e-12)),
    };
    if (!ears) return out;
    // The artifact's earLevel: −0.691 + 10·log10 of the K-weighted mean square, ungated.
    const ear = (b: typeof bl) => -0.691 + 10 * Math.log10(engine.kEnergy(b, null, rate) / (n > 0 ? n : 1) + 1e-12);
    return { ...out, earL: ear(bl), earR: ear(br), iacc: engine.iacc(bl, br, rate) };
  } finally {
    engine.free(bl);
    engine.free(br);
  }
}

/** The mono sum against the power sum, dB (the artifact's lossDb). */
export const lossDb = (rho: number) => 10 * Math.log10(Math.max(1 + rho, 1e-3));
