// The channel EQ makes what the owner's Graph EQ artifact makes (owner's notes, 2026-12-10: "All
// FX should closely match their corresponding artifacts both in processing and interface"). The
// artifact's EQ engine (its EQE()) is read unchanged from reference/demos/graph-eq.html and run
// here beside the engine's EQ: bells, shelves and cuts at 12, 24 and 48 dB per octave, alone and
// as Mid/Side and Left/Right pairs, to within −120 dB of the peak; its dynamic points settle where
// the artifact's do (its gains are quantised to 0.1 dB and worked out a block ahead, offline); and
// the level its detector reads for the automatic threshold is the artifact's. The artifact renders
// a loop with a second of pre-roll from the end, so every signal ends in a second of silence and
// both start from rest.
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine, type EqBandDynamic, type FilterKind } from "@md/engine-wasm";
import { autoThreshold, EQ_PRESETS } from "@md/project";

interface ArtNode {
  id: number; type: "bell" | "ls" | "hs" | "lc" | "hc"; f: number; g: number; w: number; q: number; shape: number; slope: number;
  layer: "st" | "m" | "s" | "l" | "r"; ref: string | null; dyn: boolean; range: number; when: "loud" | "quiet"; thr: number;
  att: number; rel: number; ratio: number; knee: number; det: "peak" | "rms"; sc: "band" | "freq"; scf: number; look: number;
}
interface ArtEqe {
  FS: number;
  BLK: number;
  PRE: number;
  qOfW(w: number): number;
  corrSeries(L: Float32Array, R: Float32Array): { rho: Float32Array; low: Float32Array; side: Float32Array; hop: number };
  renderIIR(L: Float32Array, R: Float32Array, nodes: readonly ArtNode[], ext: null): { yL: Float32Array; yR: Float32Array; dyn: Record<number, { lev: Float32Array; g: Float32Array }> };
}

const html = readFileSync(new URL("../../../../reference/demos/graph-eq.html", import.meta.url), "utf8");
const lines = html.split("\n");
const from = lines.findIndex((l) => l.startsWith("function EQE(){"));
const to = lines.findIndex((l) => l.startsWith("function RunnerEQ("));
if (from < 0 || to < from) throw new Error("The Graph EQ demo's EQE() was not found.");
const E = new Function(`${lines.slice(from, to).join("\n")}\nreturn EQE();`)() as ArtEqe;

const FS = 48_000;
let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

const DEF: Omit<ArtNode, "id" | "type" | "f"> = { g: 0, w: 1, q: 0.71, shape: 0, slope: 24, layer: "st", ref: null, dyn: false, range: -4, when: "loud", thr: -40, att: 10, rel: 120, ratio: 3, knee: 6, det: "peak", sc: "band", scf: 1000, look: 0 };
let nid = 1;
const node = (o: Partial<ArtNode> & Pick<ArtNode, "type" | "f">): ArtNode => ({ id: nid++, ...DEF, ...o });

/** Seeded noise and two tones over `seconds`, then a second of silence. */
function signal(seed: number, seconds: number, stereo: boolean): [Float32Array, Float32Array] {
  const n = Math.round(seconds * FS);
  const L = new Float32Array(n + FS), R = new Float32Array(n + FS);
  let s = seed;
  for (let i = 0; i < n; i++) {
    s = (s * 1_664_525 + 1_013_904_223) >>> 0;
    const w = (s >>> 8) / 16_777_216 - 0.5;
    s = (s * 1_664_525 + 1_013_904_223) >>> 0;
    const v = (s >>> 8) / 16_777_216 - 0.5;
    const fade = Math.min(1, i / 480, (n - i) / 480);
    L[i] = fade * (0.3 * w + 0.2 * Math.sin((2 * Math.PI * 220 * i) / FS) + 0.1 * Math.sin((2 * Math.PI * 3_100 * i) / FS));
    R[i] = stereo ? fade * (0.25 * v + 0.15 * Math.sin((2 * Math.PI * 330 * i) / FS) + 0.1 * Math.sin((2 * Math.PI * 3_100 * i) / FS) + 0.1 * w) : L[i]!;
  }
  return [L, R];
}

/** The artifact's node as the engine's band: kind, frequency, Q, gain, place, dynamics, slope. */
function band(n: ArtNode): { kind: FilterKind; freq: number; q: number; gain: number; place: "stereo" | "mid" | "side" | "left" | "right"; dyn: EqBandDynamic | null; slope?: 12 | 24 | 48 } {
  const kind: FilterKind = n.type === "bell" ? "peaking" : n.type === "ls" ? "lowshelf" : n.type === "hs" ? "highshelf" : n.type === "lc" ? "highpass" : "lowpass";
  const q = n.type === "bell" ? E.qOfW(n.w) : n.type === "ls" || n.type === "hs" ? n.q : 0.71;
  const place = ({ st: "stereo", m: "mid", s: "side", l: "left", r: "right" } as const)[n.layer];
  const dyn: EqBandDynamic | null = n.dyn ? { dir: n.when === "loud" ? "louder" : "quieter", thresholdDb: n.thr, rangeDb: n.range, ratio: n.ratio, kneeDb: n.knee, attackMs: n.att, releaseMs: n.rel, detect: n.det, ...(n.sc === "freq" ? { listenHz: n.scf } : {}) } : null;
  return { kind, freq: n.f, q, gain: n.g, place, dyn, ...(n.type === "lc" || n.type === "hc" ? { slope: n.slope as 12 | 24 | 48 } : {}) };
}

/** Run the engine's EQ with `bands` (the artifact's nodes, a pair given as its lead node) over
 *  the signal, in 128-sample blocks. */
function ours(L: Float32Array, R: Float32Array, nodes: readonly ArtNode[], watch?: number): { l: Float32Array; r: Float32Array; moved: number[] } {
  const c = engine.chainNew(FS);
  engine.chainEq(c, 0, false);
  nodes.forEach((n, k) => {
    const b = band(n);
    engine.chainEqBand(c, 0, k, nodes.length, b.kind, b.freq, b.q, b.gain, true);
    engine.chainEqBandMore(c, 0, k, b.place, b.dyn, b.slope);
  });
  const l = new Float32Array(L.length), r = new Float32Array(R.length);
  const moved: number[] = [];
  for (let at = 0; at < L.length; at += 128) {
    const n = Math.min(128, L.length - at);
    const bl = engine.load(L.subarray(at, at + n)), br = engine.load(R.subarray(at, at + n));
    engine.chainProcess(c, bl, br);
    l.set(engine.read(bl), at);
    r.set(engine.read(br), at);
    engine.free(bl);
    engine.free(br);
    if (watch !== undefined) moved.push(engine.chainEqMoved(c, 0, watch));
  }
  engine.chainFree(c);
  return { l, r, moved };
}

const peakOf = (...xs: Float32Array[]) => xs.reduce((m, x) => x.reduce((a, v) => Math.max(a, Math.abs(v)), m), 0);
const worstDb = (a: [Float32Array, Float32Array], b: [Float32Array, Float32Array]) => {
  let worst = 0;
  for (let k = 0; k < 2; k++) for (let i = 0; i < a[k]!.length; i++) worst = Math.max(worst, Math.abs(a[k]![i]! - b[k]![i]!));
  return 20 * Math.log10(worst / peakOf(...b) + 1e-300);
};

describe("the EQ against the Graph EQ artifact's own engine", () => {
  const cases: [string, () => ArtNode[]][] = [
    ["a bell, a low shelf and a high shelf", () => [node({ type: "bell", f: 1_200, g: 6, w: 1.2 }), node({ type: "ls", f: 120, g: -4, q: 0.71 }), node({ type: "hs", f: 8_000, g: 3, q: 0.9 })]],
    ["a narrow cut and a wide lift", () => [node({ type: "bell", f: 3_100, g: -12, w: 0.15 }), node({ type: "bell", f: 400, g: 4, w: 2.5 })]],
    ...([12, 24, 48] as const).map((slope): [string, () => ArtNode[]] => [`a low cut and a high cut at ${slope} dB per octave`, () => [node({ type: "lc", f: 90, slope }), node({ type: "hc", f: 9_000, slope })]]),
    ["a Mid/Side pair with a stereo bell", () => [node({ type: "bell", f: 700, g: 3, w: 1 }), node({ type: "bell", f: 2_500, g: 5, w: 0.8, layer: "m" }), node({ type: "bell", f: 2_500, g: -5, w: 0.8, layer: "s" })]],
    ["a Left/Right pair of shelves", () => [node({ type: "ls", f: 200, g: 4, q: 0.71, layer: "l" }), node({ type: "ls", f: 200, g: -4, q: 0.71, layer: "r" })]],
    ["a Side low cut (the artifact's Tighten the low end)", () => [node({ type: "lc", f: 100, slope: 24, layer: "s" })]],
  ];
  for (const [what, make] of cases) {
    it(`matches ${what} to −120 dB`, () => {
      const nodes = make();
      const [L, R] = signal(7, 0.5, true);
      const art = E.renderIIR(L, R, nodes, null);
      // The engine takes a pair as one band (its lead) whose partner mirrors the gain.
      const lead = nodes.filter((n, i) => !(n.layer === "s" && nodes[i - 1]?.layer === "m" && n.type !== "lc" && n.type !== "hc") && !(n.layer === "r" && nodes[i - 1]?.layer === "l"));
      const got = ours(L, R, lead);
      expect(worstDb([got.l, got.r], [art.yL, art.yR])).toBeLessThan(-120);
    });
  }

  it("settles a dynamic point where the artifact's does, loud and quiet, peak and RMS", () => {
    for (const o of [{ when: "loud", det: "peak", thr: -30, range: -6 }, { when: "loud", det: "rms", thr: -30, range: -6 }, { when: "quiet", det: "peak", thr: -10, range: 4 }] as const) {
      const n = node({ type: "bell", f: 1_000, g: 2, w: 1, dyn: true, ...o });
      // A steady tone at the band's frequency, −14 dBFS.
      const len = 2 * FS;
      const L = new Float32Array(len + FS), R = new Float32Array(len + FS);
      for (let i = 0; i < len; i++) L[i] = R[i] = 0.2 * Math.min(1, i / 480, (len - i) / 480) * Math.sin((2 * Math.PI * 1_000 * i) / FS);
      const art = E.renderIIR(L, R, [n], null);
      const g = art.dyn[n.id]!.g;
      const pre = E.PRE / E.BLK;
      // The artifact's gain over the last half second of the tone, against the engine's.
      const a0 = pre + Math.floor((1.5 * FS) / E.BLK), a1 = pre + Math.floor((1.95 * FS) / E.BLK);
      let sum = 0;
      for (let k = a0; k < a1; k++) sum += g[k]!;
      const artGain = sum / (a1 - a0);
      const got = ours(L, R, [n], 0);
      const b0 = Math.floor((1.5 * FS) / 128), b1 = Math.floor((1.95 * FS) / 128);
      let ours_ = 0;
      for (let k = b0; k < b1; k++) ours_ += n.g + got.moved[k]!;
      expect(Math.abs(ours_ / (b1 - b0) - artGain)).toBeLessThan(0.15);
      // And it did move (not a test of nothing).
      expect(Math.abs(artGain - n.g)).toBeGreaterThan(1);
    }
  });

  it("reads the level the artifact's detector reads, so the automatic threshold is the artifact's", () => {
    const [L, R] = signal(11, 1, true);
    for (const o of [{ type: "bell", f: 3_100, w: 0.6 }, { type: "ls", f: 150 }, { type: "hs", f: 6_000 }, { type: "bell", f: 220, w: 1, layer: "m" }, { type: "bell", f: 330, w: 1, layer: "s", det: "rms" }] as const) {
      const n = node({ g: 1, dyn: true, ...o } as Partial<ArtNode> & Pick<ArtNode, "type" | "f">);
      const art = E.renderIIR(L, R, [n], null).dyn[n.id]!.lev.subarray(E.PRE / E.BLK);
      const b = band(n);
      const got = engine.eqBandLevels(L, R, FS, { place: b.place, kind: b.kind, freq: b.freq, q: b.q, dynamic: b.dyn });
      const k = Math.min(art.length, got.length);
      expect(k).toBeGreaterThan(1_000);
      let worst = 0;
      for (let i = 0; i < k; i++) if (art[i]! > -150) worst = Math.max(worst, Math.abs(art[i]! - got[i]!));
      expect(worst).toBeLessThan(1e-3);
      // Its automatic threshold: the 75th percentile, to 0.5 dB.
      const sorted = Float32Array.from(art).sort();
      expect(autoThreshold(got)).toBe(Math.round(sorted[Math.floor(0.75 * sorted.length)]! * 2) / 2);
    }
  });

  it("reads the stereo readouts the artifact reads: correlation, low end and width", () => {
    const [L, R] = signal(5, 3, true);
    const art = E.corrSeries(L, R);
    const got = engine.corrSeries(L, R, FS);
    expect(got.rho.length).toBe(art.rho.length);
    expect(got.hop).toBe(art.hop);
    for (const k of ["rho", "low", "side"] as const) for (let i = 0; i < art.rho.length; i++) expect(Math.abs(got[k][i]! - art[k][i]!)).toBeLessThan(1e-5);
  });

  it("keeps the artifact's seven presets, in its order, with its words and its points", () => {
    const at = html.indexOf("const PRESETS=[");
    const end = html.indexOf("];", at);
    const PRESETS = new Function(`return ${html.slice(at + "const PRESETS=".length, end + 1)};`)() as { id: string; name: string; tip: string; nodes: (Partial<ArtNode> & { thr?: number | "auto" })[] }[];
    const KIND = { bell: "peaking", ls: "lowshelf", hs: "highshelf", lc: "highpass", hc: "lowpass" } as const;
    const PLACE = { st: undefined, ms: "mid", lr: "left", m: "mid", s: "side", l: "left", r: "right" } as const;
    expect(EQ_PRESETS.map((x) => [x.id, x.name, x.tip])).toEqual(PRESETS.map((x) => [x.id, x.name, x.tip]));
    PRESETS.forEach((pr, i) => {
      const ours = EQ_PRESETS[i]!.points;
      expect(ours.length).toBe(pr.nodes.length);
      pr.nodes.forEach((o, k) => {
        const n = { ...DEF, ...o } as ArtNode & { thr: number | "auto" };
        const b = ours[k]!;
        const cut = n.type === "lc" || n.type === "hc";
        expect([b.kind, b.freq, b.gainDb, b.place]).toEqual([KIND[n.type], n.f, cut ? 0 : n.g, PLACE[n.layer as keyof typeof PLACE]]);
        if (n.type === "bell") expect(b.q).toBeCloseTo(E.qOfW(n.w), 12);
        else if (!cut) expect(b.q).toBe(n.q);
        else expect(b.slope).toBe(n.slope);
        if (n.dyn) expect(b.dynamic).toEqual({ dir: n.when === "loud" ? "louder" : "quieter", thresholdDb: n.thr, rangeDb: n.range, ratio: n.ratio, kneeDb: n.knee, attackMs: n.att, releaseMs: n.rel, detect: n.det });
        else expect(b.dynamic).toBeUndefined();
      });
    });
  });
});
