// Master Metrics reads what the owner's Master Metrics artifact reads (owner's notes, 2026-12-10:
// "All FX should closely match their corresponding artifacts both in processing and interface").
// The artifact's own engine (its DSP, MAXDSP and METDSP) and page code are read unchanged from
// reference/demos/master-metrics.html and run beside the engine's reading (metricsSong) and the
// window's statistics (@md/ui's metrics.ts), on a 19.2 s loop at the artifact's 48 kHz with its
// vocal as a separate feed. The loop starts and ends in silence, so the artifact's wrap and the
// engine's start from rest read the same samples: the per-segment powers and peaks, the overs,
// the bands, the third-octave energies and the spectrum agree to rounding, and every number the
// window shows (the table, the tiles, the stereo panel, the dynamics, the tonal balance and the
// resonances) for the whole loop, a selection and Live, in all three profiles.
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine, type MetricsSong } from "@md/engine-wasm";
import {
  metAOf, metDerive, metDistOf, metFmt, metFramesOf, metHz, metKde, metLanesOf, metNoteOf, metResonancesOf, metScopes, metSel, metSgn, metStereoOf, metTableOf, metTilesOf, metTonalOf, metTypicalCurve,
  MET_PROFILE_IDS, MET_PROFILES, MET_WS, type MetA, type MetDMode, type MetScope,
} from "@md/ui";

const html = readFileSync(new URL("../../../../reference/demos/master-metrics.html", import.meta.url), "utf8");
const lines = html.split("\n");
/** One of the page script's lines, by how it starts, and the `more` lines after it. */
const fn = (head: string, more = 0): string => {
  const i = lines.findIndex((l) => l.startsWith(head));
  if (i < 0) throw new Error(`The Metrics artifact's ${head} was not found.`);
  return lines.slice(i, i + 1 + more).join("\n");
};

/** The artifact's reading (its `analyse`) and statistics, as its code returns them. */
interface ArtA {
  nseg: number;
  [k: string]: unknown;
  spec: { N: number; hop: number; nfr: number; nb: number; P: Float32Array; bandE: Float32Array };
  bands: { pk: Float32Array[]; pw: Float64Array[]; LL: Float64Array[]; RR: Float64Array[]; LR: Float64Array[] };
  clips: number;
  dc: [number, number];
}
interface ArtM {
  PROFILES: Record<string, Record<string, unknown>>;
  analyse(L: Float32Array, R: Float32Array, VL: Float32Array, VR: Float32Array): ArtA;
  derive(A: ArtA): { W: Record<number, Record<string, Float64Array>>; corr: Float64Array };
  tableOf(A: ArtA, sc: MetScope): Record<string, number[]>;
  tilesOf(A: ArtA, sc: MetScope): Record<string, number | null>;
  stereoOf(A: ArtA, sc: MetScope): unknown;
  distOf(A: ArtA, W: number, mode: MetDMode, sc: MetScope): { v: number[]; q: number[]; spread: number }[];
  framesOf(A: ArtA, t0: number, t1: number): [number, number];
  tonalOf(A: ArtA, f0: number, f1: number): Float64Array;
  resonancesOf(A: ArtA, f0: number, f1: number, sens: number): { exc: Float32Array; df: number; list: { i: number; f: number; exc: number; wo: number; q: number; pers: number; note: string }[] };
  typicalCurve(p: unknown): Float64Array;
  noteOf(f: number): string;
}
const engineCode = html.slice(html.indexOf("function DSP(){"), html.indexOf("// ================= core:"));
const M = new Function(`${engineCode}\nconst D=DSP(),X=MAXDSP(D);return METDSP(D,X);`)() as ArtM;

interface ArtPage {
  set(o: { S?: Record<string, unknown>; pos?: number }): void;
  scopes(): { live: boolean; sc: MetScope; sw: MetScope; t0: number; t1: number; label: string };
  setSel(k0: number, k1: number): void;
  sel(): { k0: number; k1: number };
  fmt(v: number, d?: number): string;
  sgn(v: number, d?: number): string;
  hz(f: number): string;
  kde(v: number[]): { lo: number; step: number; d: Float32Array } | null;
}
const page = new Function(
  [
    "const clamp=(v,a,b)=>v<a?a:v>b?b:v;",
    "const FS=48000,NS=921600,DUR=NS/FS,NSEG=192,SEGT=.1;",
    "let S={scope:'whole',sel:null},T=0;const Play={pos:()=>T};const setScope=()=>{},refresh=()=>{};",
    fn("function scopes(){", 3),
    fn("function setSel(k0,k1,go){"),
    fn("const MINUS="),
    fn("const rnd="),
    fn("const fmt="),
    fn("const sgn="),
    fn("const hz="),
    fn("function kde(v){", 2),
    "return{set(o){if(o.S)S=Object.assign(S,o.S);if(o.pos!=null)T=o.pos},scopes,setSel(a,b){setSel(a,b,false)},sel:()=>S.sel,fmt,sgn,hz,kde};",
  ].join("\n"),
)() as ArtPage;

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

const FS = 48_000;
const NS = 921_600;

/** A seeded generator (the artifacts' `rng`). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A small song in 19.2 s, silent for its first and last 0.6 s: a bass partly out of phase, a
 *  chord, hats, a ringing 3.9 kHz line, a vocal panned a little left that is louder in the second
 *  half, a breakdown, and a few hits over −1 dBTP. The vocal is also returned on its own. */
function song(seed: number): { L: Float32Array; R: Float32Array; VL: Float32Array; VR: Float32Array } {
  const L = new Float32Array(NS), R = new Float32Array(NS), VL = new Float32Array(NS), VR = new Float32Array(NS);
  const r = rng(seed);
  const edge = Math.round(0.6 * FS);
  for (let i = edge; i < NS - edge; i++) {
    const t = i / FS;
    const fade = Math.min(1, (i - edge) / 2400, (NS - edge - i) / 2400);
    const beat = (t * 2) % 1;
    const bar = Math.floor(t / 2.4);
    const lvl = bar === 4 ? 0.12 : 1;
    const bass = 0.3 * Math.sin(2 * Math.PI * 55 * t) * Math.exp(-beat * 3) * lvl;
    const chord = 0.06 * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 277.2 * t) + Math.sin(2 * Math.PI * 329.6 * t)) * lvl;
    const hat = (r() * 2 - 1) * 0.08 * Math.exp(-((t * 4) % 1) * 30) * lvl;
    const ring = 0.02 * Math.sin(2 * Math.PI * 3_900 * t);
    const f0 = 196 * Math.pow(2, Math.floor((t * 1.25) % 5) / 12);
    const vox = (t > 9.6 ? 0.16 : 0.07) * (Math.sin(2 * Math.PI * f0 * t) + 0.5 * Math.sin(4 * Math.PI * f0 * t) + 0.25 * Math.sin(6 * Math.PI * f0 * t)) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 0.7 * t));
    const hit = (i % 96_000) < 300 ? 0.97 * Math.sin(2 * Math.PI * 1_000 * t) : 0;
    const v = vox * fade;
    VL[i] = 0.62 * v;
    VR[i] = 0.48 * v;
    L[i] = (bass + chord + 0.8 * hat + ring + hit) * fade + VL[i]!;
    R[i] = (-0.4 * bass + chord + 0.5 * hat + 0.7 * ring + hit) * fade + VR[i]!;
  }
  return { L, R, VL, VR };
}

/** Close within `tol` everywhere (NaN matches NaN), through arrays and objects. */
function near(a: unknown, b: unknown, tol: number, path = ""): void {
  if (typeof a === "number" && typeof b === "number") {
    if (a !== a || b !== b) {
      expect(a !== a && b !== b, `${path}: ${a} against ${b}`).toBe(true);
      return;
    }
    if (!Number.isFinite(a) || !Number.isFinite(b)) {
      expect(a, path).toBe(b);
      return;
    }
    expect(Math.abs(a - b), `${path}: ${a} against ${b}`).toBeLessThanOrEqual(tol);
    return;
  }
  if (ArrayBuffer.isView(a) || Array.isArray(a)) {
    const x = Array.from(a as ArrayLike<unknown>), y = Array.from(b as ArrayLike<unknown>);
    expect(x.length, `${path} length`).toBe(y.length);
    for (let i = 0; i < x.length; i++) near(x[i], y[i], tol, `${path}[${i}]`);
    return;
  }
  if (a && typeof a === "object" && b && typeof b === "object") {
    for (const k of Object.keys(b)) near((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], tol, `${path}.${k}`);
    return;
  }
  expect(a, path).toEqual(b);
}

/** The largest difference in dB between two power series, above a floor. */
function dbGap(a: ArrayLike<number>, b: ArrayLike<number>, floor: number): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i]! < floor && b[i]! < floor) continue;
    const d = Math.abs(10 * Math.log10((a[i]! + 1e-30) / (b[i]! + 1e-30)));
    if (d > m) m = d;
  }
  return m;
}

describe("Master Metrics against the owner's Master Metrics artifact", () => {
  const s = song(11);
  let art: ArtA;
  let ours: MetricsSong;
  let A: MetA;
  beforeAll(() => {
    art = M.analyse(s.L, s.R, s.VL, s.VR);
    ours = engine.metricsSong(s.L, s.R, { l: s.VL, r: s.VR }, FS);
    A = metAOf(ours, true);
  });

  it("reads the same segments, bands, overs, clips and DC", () => {
    expect(ours.nseg).toBe(art.nseg);
    expect(ours.estimate).toBe(false);
    const names = ["pKL", "pKR", "pKM", "pKS", "pUL", "pUR", "cLR", "pV", "pRest", "pVb", "pRb"] as const;
    for (const k of names) expect(dbGap(A[k], art[k] as Float64Array, 1e-12), k).toBeLessThan(1e-4);
    // cLR has a sign: compare it plainly too.
    near(A.cLR, art.cLR as Float64Array, 1e-9, "cLR");
    near(A.spk, art.spk as Float32Array, 0, "spk");
    near(A.tpSeg, art.tpSeg as Float32Array, 0, "tpSeg");
    expect(Array.from(A.ovr1)).toEqual(Array.from(art.ovr1 as Int16Array));
    expect(A.ovr1.reduce((x, y) => x + y, 0)).toBeGreaterThan(0);
    expect(A.clips).toBe(art.clips);
    near(A.dc, art.dc, 1e-12, "dc");
    for (let b = 0; b < 8; b++) {
      near(A.bands.pk[b]!, art.bands.pk[b]!, 1e-5, `band ${b} pk`);
      for (const k of ["pw", "LL", "RR"] as const) expect(dbGap(A.bands[k][b]!, art.bands[k][b]!, 1e-12), `band ${b} ${k}`).toBeLessThan(1e-3);
      near(A.bands.LR[b]!, art.bands.LR[b]!, 1e-9, `band ${b} LR`);
    }
  });

  it("reads the same spectrum frames and third-octave energies", () => {
    expect([A.spec.N, A.spec.hop, A.spec.nfr, A.spec.nb, A.spec.group, A.spec.nblk]).toEqual([art.spec.N, art.spec.hop, art.spec.nfr, art.spec.nb, 1, art.spec.nfr]);
    expect(dbGap(A.spec.bandE, art.spec.bandE, 1e-6)).toBeLessThan(1e-3);
    // Bins within 100 dB of each frame's loudest: rounding apart, the same powers.
    let worst = 0;
    for (let f = 0; f < art.spec.nfr; f++) {
      const o = f * art.spec.nb;
      let top = 0;
      for (let k = 0; k < art.spec.nb; k++) top = Math.max(top, art.spec.P[o + k]!);
      worst = Math.max(worst, dbGap(A.spec.P.subarray(o, o + art.spec.nb), art.spec.P.subarray(o, o + art.spec.nb), top * 1e-10));
    }
    expect(worst).toBeLessThan(0.01);
  });

  it("works out every number of the window as the artifact does, for any scope", () => {
    const scopes: [string, MetScope, number, number][] = [
      ["the whole loop", { live: false, circ: true, k0: 0, k1: 192 }, 0, 19.2],
      ["a selection", { live: false, circ: false, k0: 40, k1: 120 }, 4, 12],
      ["a short selection", { live: false, circ: false, k0: 100, k1: 105 }, 10, 10.5],
      ["Live", { live: true, circ: false, k0: 0, k1: 101 }, 4.1, 10.1],
    ];
    for (const [name, sc, t0, t1] of scopes) {
      near(metTableOf(A, sc), M.tableOf(art, sc), 1e-3, `${name} table`);
      near(metTilesOf(A, sc), M.tilesOf(art, sc), 1e-3, `${name} tiles`);
      near(metStereoOf(A, sc), M.stereoOf(art, sc), 1e-4, `${name} stereo`);
      const sw = sc.live ? { live: false, circ: false, k0: 41, k1: 101 } : sc;
      for (const W of MET_WS) for (const mode of ["pk", "rms"] as const) near(metDistOf(A, W, mode, sw), M.distOf(art, W, mode, sw), 1e-3, `${name} dist ${W} ${mode}`);
      const fr = M.framesOf(art, t0, t1);
      expect(metFramesOf(A, t0, t1), `${name} frames`).toEqual(fr);
      near(metTonalOf(A, fr[0], fr[1]), M.tonalOf(art, fr[0], fr[1]), 1e-3, `${name} tonal`);
      for (const sens of [3, 5, 8]) {
        const ra = M.resonancesOf(art, fr[0], fr[1], sens);
        const ro = metResonancesOf(A, fr[0], fr[1], sens);
        expect(ro.df).toBe(ra.df);
        expect(ro.list.map((x) => [x.i, x.note, Math.round(x.q), Math.round(x.pers * 100)]), `${name} resonances ${sens} dB`).toEqual(ra.list.map((x) => [x.i, x.note, Math.round(x.q), Math.round(x.pers * 100)]));
        near(ro.list.map((x) => x.exc), ra.list.map((x) => x.exc), 1e-3, `${name} excess`);
        let gap = 0;
        for (let i = 1; i < ro.exc.length; i++) gap = Math.max(gap, Math.abs(ro.exc[i]! - ra.exc[i]!));
        expect(gap, `${name} excess trace`).toBeLessThan(0.01);
      }
    }
    // The ringing line is found and held as steady over the whole loop: a steady tone fills its
    // sixth of an octave, so its pin sits within a twelfth of an octave of it (as the artifact's).
    const fr = M.framesOf(art, 0, 19.2);
    const top = metResonancesOf(A, fr[0], fr[1], 5).list[0]!;
    expect(Math.abs(Math.log2(top.f / 3_900))).toBeLessThan(1 / 12);
    expect(top.pers).toBeGreaterThanOrEqual(0.6);
  });

  it("draws the same timeline lanes, profiles, typical curves, notes, numbers and violins", () => {
    const d = M.derive(art);
    const lanes = metLanesOf(A);
    near(lanes.lufs, d.W[30]!.lufs!, 1e-3, "short-term");
    near(lanes.vr, d.W[30]!.vr!, 1e-3, "vocal − rest");
    near(lanes.corr, d.corr, 1e-4, "correlation");
    near(metDerive(A).W[4].vbr, d.W[4]!.vbr!, 1e-3, "vocal − rest, 1–4 kHz");
    // The artifact's profiles match exactly; version 8 added more (owner's list), which the
    // artifact does not have.
    for (const id of MET_PROFILE_IDS.filter((x) => x in M.PROFILES)) {
      near(MET_PROFILES[id], M.PROFILES[id], 0, id);
      near(metTypicalCurve(MET_PROFILES[id]), M.typicalCurve(M.PROFILES[id]), 0, `${id} curve`);
    }
    for (const f of [27.5, 48, 440, 451, 3_900, 15_000]) expect(metNoteOf(f)).toBe(M.noteOf(f));
    for (const v of [-0.04, -0.06, 0, 0.05, 12.349, -14.25, NaN]) {
      expect(metFmt(v)).toBe(page.fmt(v));
      expect(metFmt(v, 0)).toBe(page.fmt(v, 0));
      expect(metSgn(v, 2)).toBe(page.sgn(v, 2));
    }
    for (const f of [20, 451.4, 999.6, 3_900, 12_345]) expect(metHz(f)).toBe(page.hz(f));
    const dist = M.distOf(art, 4, "pk", { live: false, circ: true, k0: 0, k1: 192 });
    for (const b of dist) near(metKde(b.v), page.kde(b.v), 0, "kde");
  });

  it("scopes and selections are the page's", () => {
    for (const [scope, sel, pos] of [["whole", null, 3], ["live", null, 7.33], ["live", null, 0], ["sel", { k0: 30, k1: 90 }, 1]] as const) {
      page.set({ S: { scope, sel }, pos });
      const want = page.scopes();
      near(metScopes(A, scope, sel, pos), want, 1e-9, `${scope} at ${pos}`);
    }
    for (const [a, b] of [[10.4, 3], [190, 191], [-4, 50], [60, 61.2]] as const) {
      page.setSel(a, b);
      expect(metSel(a, b, 192)).toEqual(page.sel());
    }
  });

  it("a song reads without wrapping: the start reads silence before it, the whole scope stays inside", () => {
    const S = metAOf(ours, false);
    const whole = metScopes(S, "whole", null, 0);
    expect(whole.label).toBe("Whole song");
    expect(whole.sc.circ).toBe(false);
    // The first 3 s window holds the start of the song and silence before it, not its end.
    const d = metDerive(S);
    let sum = 0;
    for (let k = 0; k < 5; k++) sum += S.pKL[k]! + S.pKR[k]!;
    expect(d.W[30].lufs[4]).toBeCloseTo(-0.691 + 10 * Math.log10(sum / 30 + 1e-12), 9);
    // Whole-song numbers: the loudest windows, the median balance and the gated total.
    const t = metTableOf(S, whole.sc);
    expect(t.lufs[3]).toBeCloseTo(M.tableOf(art, { live: false, circ: true, k0: 0, k1: 192 }).lufs![3]!, 1);
    expect(metTilesOf(S, whole.sc).lra).not.toBeNull();
  });

  it("the vocal rows read the estimate without a feed, and a mono bounce reads no side", () => {
    const est = metAOf(engine.metricsSong(s.L, s.R, null, FS));
    expect(est.estimate).toBe(true);
    const sc = metScopes(est, "whole", null, 0).sc;
    expect(Number.isFinite(metTableOf(est, sc).vr[3])).toBe(true);
    const mono = new Float32Array(NS);
    for (let i = 0; i < NS; i++) mono[i] = (s.L[i]! + s.R[i]!) / 2;
    const m = metAOf(engine.metricsSong(mono, mono, null, FS));
    const ms = metScopes(m, "whole", null, 0).sc;
    expect(metStereoOf(m, ms).corr.v).toBeCloseTo(1, 9);
    expect(metTableOf(m, ms).sm[3]).toBeLessThan(-100);
    expect(metTilesOf(m, ms).fold).toBeCloseTo(0, 6);
  });
});
