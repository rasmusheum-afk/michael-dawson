// The Master EQ's window reads and draws what the owner's Master EQ artifact reads and draws
// (owner's notes, 2026-12-10: "All FX should closely match their corresponding artifacts both in
// processing and interface"). The artifact's own code is read unchanged from
// reference/demos/master-eq.html and made as its page makes it (its DSP, its EQDSP, its KEMAR data
// and its demo-material script), then run beside the window's: the genre averages for each
// format, the head's colour the binaural average carries, a reference track read for each format
// (its anaJob, as "+ Add a track" reads one), what a Left/Right EQ sees (withTot), a cloud's whole
// power (totalPow, which places references at the mix's loudness), a dynamic band's share of the
// song and the threshold read from the mix (activity, autoThr), and the curve of the bands
// (curveOn).
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { BINAURAL_DEFAULTS, compileEngine, Engine } from "@md/engine-wasm";
import { meqRefAnalyse } from "@md/graph";
import type { MasterEqBand } from "@md/project";
import { meqActivity, meqAutoThr, meqBinColour, meqCurveOn, meqGenreCloud, meqTotal, meqTotalPow, MEQ_GENRE_KEYS, type MeqLevels } from "@md/ui";

interface ArtAnalysis {
  nF: number;
  nB: number;
  m: Float32Array;
  s: Float32Array | null;
  hop: number;
  t?: Float32Array;
}
interface ArtNode {
  type: "bell" | "ls" | "hs" | "lc" | "hc";
  f: number;
  g: number;
  q: number;
  slope: 12 | 24 | 48;
  p: "b" | "m" | "s";
  on: boolean;
  dyn: boolean;
  mode: "louder" | "quieter";
  thr: number;
  range: number;
}
interface ArtEq {
  NB: number;
  analyse(L: Float32Array, R: Float32Array | null, o?: { circ?: boolean; maxFrames?: number }): ArtAnalysis;
  anaJob(m: { src: { L: Float32Array; R: Float32Array } | { x: Float32Array }; fmt: "mono" | "stereo" | "bin"; loop: boolean; maxFrames: number; setData: unknown }): ArtAnalysis;
  curveOn(nodes: ArtNode[], gains: number[] | null): Float32Array;
}
interface ArtMat {
  genreCloud(key: string, fmt: "mono" | "stereo" | "bin"): ArtAnalysis;
  binColour(): Float32Array;
}
interface ArtPage {
  withTot(a: ArtAnalysis): ArtAnalysis;
  totalPow(c: ArtAnalysis): number;
  activity(f: string, node: ArtNode): number;
  autoThr(f: string, node: ArtNode, pc: number): number;
}

const html = readFileSync(new URL("../../../../reference/demos/master-eq.html", import.meta.url), "utf8");
const lines = html.split("\n");
const at = (test: (l: string) => boolean, after = -1): number => {
  const i = lines.findIndex((l, j) => j > after && test(l));
  if (i < 0) throw new Error("The Master EQ artifact's code was not found where expected.");
  return i;
};
const dspFrom = at((l) => l.startsWith("function DSP(){"));
const dspTo = at((l) => l.startsWith("// Runner wraps"), dspFrom);
const eqFrom = at((l) => l.startsWith("function EQDSP(D){"));
const eqTo = at((l) => l.startsWith("return{FS,NB"), eqFrom);
const kemar = lines[at((l) => l.startsWith("const HRTF_KEMAR="))]!;
const matFrom = at((l) => l.startsWith('<script type="text/plain" id="matsrc">'));
const matTo = at((l) => l.startsWith("</script>"), matFrom);
/** One of the page script's functions, its first line and the `more` lines after it. */
const fn = (head: string, more = 0): string => {
  const i = at((l) => l.startsWith(head));
  return lines.slice(i, i + 1 + more).join("\n");
};
const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);

// As the page makes them (its lines 621 and 624–626), its material script returning the two
// functions the window reads besides `genreCloud`.
const D = new Function(`${lines.slice(dspFrom, dspTo).join("\n")}\nreturn DSP();`)() as unknown;
const E = new Function("D", `${lines.slice(eqFrom, eqTo + 1).join("\n")}\nreturn EQDSP(D);`)(D) as ArtEq;
const HRTF_KEMAR = new Function(`${kemar}\nreturn HRTF_KEMAR;`)() as unknown;
const MAT = new Function("D", "E", "HRTF_KEMAR", "clamp", `${lines.slice(matFrom + 1, matTo).join("\n")};return{genreCloud,binColour}`)(D, E, HRTF_KEMAR, clamp) as ArtMat;
// The page's analysis store and settings, which its readouts read.
const A: { orig: Record<string, ArtAnalysis> } = { orig: {} };
let proc: "lr" | "ms" = "lr";
const setOf = (): { proc: "lr" | "ms" } => ({ proc });
const P = new Function(
  "E", "NB", "A", "setOf", "clamp",
  `${[fn("function withTot(a){"), fn("function totalPow(c){"), fn("function levSeries(f,node,path){"), fn("function activity(f,node){", 1), fn("function autoThr(f,node,pc){")].join("\n")}\nreturn{withTot,totalPow,activity,autoThr};`,
)(E, E.NB, A, setOf, clamp) as ArtPage;

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

const FS = 48_000;

/** A seeded generator (the artifact's `rng`). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A track of `n` samples: a bass and a chord in the middle, hats and a pad wide, a swell in the
 *  upper mids every other bar, and a quiet stretch, so its level moves around. */
function track(n: number, seed: number): { L: Float32Array; R: Float32Array } {
  const L = new Float32Array(n), R = new Float32Array(n);
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const t = i / FS;
    const beat = (t * 2) % 1;
    const quiet = t % 9 > 7.5 ? 0.15 : 1;
    const bass = 0.25 * Math.sin(2 * Math.PI * 55 * t) * Math.exp(-beat * 3);
    const chord = 0.08 * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 277.2 * t) + Math.sin(2 * Math.PI * 329.6 * t));
    const swell = (t % 2.4 > 1.2 ? 1 : 0.1) * 0.12 * Math.sin(2 * Math.PI * 3_150 * t + Math.sin(2 * Math.PI * 5 * t));
    const hat = (r() * 2 - 1) * 0.05 * Math.exp(-((t * 4) % 1) * 30);
    const pad = 0.04 * Math.sin(2 * Math.PI * 660 * t + 0.4 * Math.sin(2 * Math.PI * 0.5 * t));
    L[i] = quiet * (bass + chord + swell + 0.8 * hat + pad);
    R[i] = quiet * (bass + chord + 0.9 * swell + 0.5 * hat - pad);
  }
  return { L, R };
}

/** How many values differ and by how much at most; values both under `floor` are not compared. */
function differ(a: Float32Array | null, b: Float32Array | null, floor = -Infinity): { n: number; worst: number } {
  if (!a || !b) return a === b ? { n: 0, worst: 0 } : { n: -1, worst: Infinity };
  if (a.length !== b.length) return { n: -1, worst: Infinity };
  let n = 0, worst = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i]! < floor && b[i]! < floor) continue;
    const d = Math.abs(a[i]! - b[i]!);
    if (d !== 0) n++;
    if (d > worst) worst = d;
  }
  return { n, worst };
}

const asLevels = (a: ArtAnalysis): MeqLevels => ({ frames: a.nF, m: a.m, s: a.s });

const KIND = { bell: "peaking", ls: "lowshelf", hs: "highshelf", lc: "highpass", hc: "lowpass" } as const;
const PATH = { b: "both", m: "mid", s: "side" } as const;
/** The artifact's `mkNode`. */
const mk = (type: ArtNode["type"], f: number, g: number, o: Partial<ArtNode> = {}): ArtNode => ({ type, f, g, q: type === "bell" ? 1 : 0.71, slope: 24, p: "b", on: true, dyn: false, mode: "louder", thr: -30, range: -6, ...o });
/** The same band as the project holds it. */
const asBand = (n: ArtNode): MasterEqBand => ({
  kind: KIND[n.type], freq: n.f, gainDb: n.g, q: n.q, on: n.on, acts: PATH[n.p],
  dynamic: n.dyn ? { dir: n.mode, thresholdDb: n.thr, rangeDb: n.range } : null,
  ...(n.type === "lc" || n.type === "hc" ? { slope: n.slope } : {}),
});

const headColour = (): Float32Array =>
  meqBinColour(engine.binauralMeta(FS, BINAURAL_DEFAULTS, { az: -30, el: 0, dist: 1.2 }).col, engine.binauralMeta(FS, BINAURAL_DEFAULTS, { az: 30, el: 0, dist: 1.2 }).col);

describe("the genre averages", () => {
  it("draws the artifact's genre averages in Mono and Stereo, bit for bit", () => {
    for (const key of MEQ_GENRE_KEYS) {
      for (const fmt of ["mono", "stereo"] as const) {
        const a = MAT.genreCloud(key, fmt);
        const o = meqGenreCloud(key, fmt, null);
        expect(o.frames, `${key} ${fmt}`).toBe(a.nF);
        expect(differ(o.m, a.m), `${key} ${fmt} Mid`).toEqual({ n: 0, worst: 0 });
        expect(differ(o.s, a.s), `${key} ${fmt} Side`).toEqual({ n: 0, worst: 0 });
      }
    }
  });

  it("gives the Binaural average the head's colour from PAN+'s ears, as the artifact does from its own", () => {
    const col = headColour();
    const art = MAT.binColour();
    expect(differ(col, art).worst).toBeLessThan(1e-3);
    for (const key of MEQ_GENRE_KEYS) {
      const a = MAT.genreCloud(key, "bin");
      const o = meqGenreCloud(key, "binaural", col);
      expect(o.frames).toBe(a.nF);
      expect(differ(o.m, a.m).worst, `${key} Mid`).toBeLessThan(1e-3);
      expect(differ(o.s, a.s).worst, `${key} Side`).toBeLessThan(1e-3);
    }
  });
});

describe("a reference track", () => {
  // 26 s: a track longer than the binaural excerpt, so the excerpt comes from its middle.
  const n = 26 * FS;
  const song = track(n, 7);
  const formats = [["mono", "mono"], ["stereo", "stereo"], ["binaural", "bin"]] as const;

  it("is read for each bounce as the artifact's anaJob reads an uploaded track: Mono and Stereo bit for bit", () => {
    for (const stereo of [true, false]) {
      const ch = stereo ? [song.L, song.R] : [song.L];
      for (const [f, af] of formats.slice(0, 2)) {
        const a = E.anaJob({ src: stereo ? { L: song.L, R: song.R } : { x: song.L }, fmt: af, loop: false, maxFrames: 240, setData: HRTF_KEMAR });
        const o = meqRefAnalyse(engine, ch, FS, f);
        const what = `${stereo ? "a stereo" : "a mono"} track in ${f}`;
        expect(o.frames, what).toBe(a.nF);
        expect(o.frames, what).toBeLessThanOrEqual(240);
        expect(differ(o.m, a.m), `${what}, Mid`).toEqual({ n: 0, worst: 0 });
        expect(differ(o.s, a.s), `${what}, Side`).toEqual({ n: 0, worst: 0 });
      }
    }
  });

  it("is read in Binaural from a 20 s excerpt rendered through the head as a loop, as the artifact renders it", () => {
    for (const stereo of [true, false]) {
      const a = E.anaJob({ src: stereo ? { L: song.L, R: song.R } : { x: song.L }, fmt: "bin", loop: false, maxFrames: 240, setData: HRTF_KEMAR });
      const o = meqRefAnalyse(engine, stereo ? [song.L, song.R] : [song.L], FS, "binaural");
      const what = `${stereo ? "a stereo" : "a mono"} track in binaural`;
      // 20 s read every 100 ms as a loop.
      expect(o.frames, what).toBe(200);
      expect(o.frames, what).toBe(a.nF);
      // PAN+'s render is the artifact's to within -120 dB of the peak, so the levels agree to a
      // few thousandths of a decibel wherever there is something to read, the loop's seam too.
      expect(differ(o.m, a.m, -100).worst, `${what}, Mid`).toBeLessThan(0.005);
      expect(differ(o.s, a.s, -100).worst, `${what}, Side`).toBeLessThan(0.005);
    }
  }, 60_000);
});

describe("a short reference track, and 44.1 kHz", () => {
  it("reads a track of a second or less, shorter than the room's tail, in every bounce", () => {
    for (const rate of [48_000, 44_100]) {
      const n = Math.round((20_000 * rate) / 48_000) + 50;
      const L = new Float32Array(n), R = new Float32Array(n);
      for (let i = 0; i < n; i++) (L[i] = 0.3 * Math.sin((2 * Math.PI * 440 * i) / rate)), (R[i] = 0.2 * Math.sin((2 * Math.PI * 660 * i) / rate));
      for (const f of ["mono", "stereo", "binaural"] as const) {
        const a = meqRefAnalyse(engine, [L, R], rate, f);
        expect(a.frames, `${f} at ${rate}`).toBeGreaterThan(0);
        expect(Array.from(a.m).every(Number.isFinite), `${f} at ${rate}`).toBe(true);
        expect(a.s === null, `${f} at ${rate}`).toBe(f === "mono");
      }
    }
  });

  it("reads a track at 44.1 kHz as at 48 kHz, its windows rescaled: the same levels for the same tone", () => {
    const at = (rate: number) => {
      const n = rate * 4;
      const L = new Float32Array(n);
      for (let i = 0; i < n; i++) L[i] = 0.3 * Math.sin((2 * Math.PI * 1_000 * i) / rate);
      return meqRefAnalyse(engine, [L, L], rate, "stereo");
    };
    const a = at(48_000), b = at(44_100);
    // The band holding 1 kHz (6 · log2(1000 / 25) ≈ 32), in the middle frame of each.
    const band = 32;
    const ma = a.m[Math.floor(a.frames / 2) * 58 + band]!, mb = b.m[Math.floor(b.frames / 2) * 58 + band]!;
    expect(Math.abs(ma - mb)).toBeLessThan(0.5);
  });
});

describe("the readouts", () => {
  const song = track(12 * FS, 11);
  const a = E.analyse(song.L, song.R, { circ: false, maxFrames: 240 });
  const lv = asLevels(a);

  it("sees each band as a Left/Right EQ sees it (withTot), and weighs a cloud's whole power (totalPow) as the artifact does", () => {
    const t = P.withTot({ ...a }).t!;
    expect(differ(meqTotal(lv), t)).toEqual({ n: 0, worst: 0 });
    expect(differ(meqTotal({ frames: lv.frames, m: lv.m, s: null }), lv.m)).toEqual({ n: 0, worst: 0 });
    expect(meqTotalPow(lv, FS)).toBe(P.totalPow(a));
    const mono = E.analyse(song.L, null, { circ: false, maxFrames: 240 });
    expect(meqTotalPow(asLevels(mono), FS)).toBe(P.totalPow(mono));
  });

  it("says how much of the song a dynamic band is active, and reads a threshold from the mix, as the artifact does", () => {
    A.orig.stereo = a;
    const nodes = [
      mk("bell", 3_150, 0, { dyn: true, thr: -40, range: -6 }),
      mk("bell", 3_150, 0, { dyn: true, mode: "quieter", thr: -40, range: 4 }),
      mk("bell", 220, -2, { dyn: true, thr: -25, range: -3, p: "m" }),
      mk("hs", 9_000, 1, { dyn: true, thr: -60, range: 3, p: "s" }),
      mk("ls", 60, 2, { dyn: true, mode: "quieter", thr: -20, range: 2, p: "s" }),
      mk("bell", 1_000, 2),
    ];
    for (const pr of ["lr", "ms"] as const) {
      proc = pr;
      for (const nd of nodes) {
        const b = asBand(nd);
        expect(meqActivity(lv, b, pr === "ms"), `${pr} ${nd.type} ${nd.f} ${nd.p} ${nd.mode}`).toBe(P.activity("stereo", nd));
      }
    }
    for (const f of [40, 220, 1_000, 3_150, 9_000, 16_000]) {
      for (const pc of [0, 0.3, 0.55, 1]) expect(meqAutoThr(lv, f, pc), `${f} Hz at ${pc}`).toBe(P.autoThr("stereo", mk("bell", f, 0, { dyn: true }), pc));
    }
  });

  it("draws the curve of the bands as the artifact's curveOn, bit for bit", () => {
    const nodes = [mk("lc", 35, 0, { slope: 48 }), mk("ls", 120, 3), mk("bell", 250, -3.5, { q: 1.1 }), mk("bell", 3_300, 2, { q: 2.2, dyn: true, range: -7 }), mk("hs", 11_000, 1.5), mk("hc", 18_000, 0, { slope: 12 })];
    const bands = nodes.map(asBand);
    expect(differ(meqCurveOn(bands, null), E.curveOn(nodes, null))).toEqual({ n: 0, worst: 0 });
    const gains = [0, 3, -3.5, -5, 1.5, 0];
    expect(differ(meqCurveOn(bands, gains), E.curveOn(nodes, gains))).toEqual({ n: 0, worst: 0 });
  });
});
