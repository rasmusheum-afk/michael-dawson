// The Maximizer's window reads, draws and says what the owner's Maximizer artifact reads, draws and
// says (owner's notes, 2026-12-10: "All FX should closely match their corresponding artifacts both
// in processing and interface"). The artifact's own page code is read unchanged from
// reference/demos/maximizer.html and run beside the window's, on the artifact's own analysis and
// renders (its MAXDSP, unchanged in max-artifact.mjs): the estimate while a change waits for its
// render (predOf), what the graphs draw (viewOf), the tiles (uiTiles), the line under the Limit
// panel (syncPush), both readouts under the pointer, at the playhead and at rest (readout1,
// readout2), the handles and where they sit (handles1, handles2, px1, px2, geo1, geo2), the
// density strips (histOf), the input's level at a quantile (levQ), the presets (PRESETS,
// applyPresetTo) and the ranges (fixSet). The engine's reading of the input and its renders are
// proved against the same MAXDSP in max-parity.test.ts.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fixLoudness, maxPreset, type MaxLoudness, type MaxPresetName, type MaxStage } from "@md/project";
import {
  MAX_COLOURS, maxG1lx, maxG2lx, maxGeo1, maxGeo2, maxHandles1, maxHandles2, maxHistOf, maxLevQ, maxPredict, maxPushNote, maxPx1, maxPx2, maxReadout1, maxReadout2, maxShown, maxTiles,
  type MaxReadout, type MaxRich, type MaxShown,
} from "@md/ui";
import { artifactMax as X, type ArtifactMaxResult, type ArtifactMaxSet } from "./max-artifact.mjs";

type Fk = "mono" | "stereo" | "bin";
type Src = { x: Float32Array } | { L: Float32Array; R: Float32Array };
interface ArtAn { pw: Float64Array; seg: Float64Array; pk: Float32Array; integ: number; lra: number; tp: number | null; pkMax: number }
interface ArtPred { lev: Float32Array; gl: Float32Array; gs: Float32Array; tot: Float32Array; segPre: Float64Array; pkPre: Float32Array; integPre: number; push: number }
interface ArtView { p: ArtPred; res: ArtifactMaxResult | null; push: number; outLev: Float32Array; pkIn: Float32Array; pkOut: Float32Array | null; glim: Float32Array | null }
interface ArtHandle { id: string; x: number; y: number; k: string; c: number; name: string; lab?: string }
interface ArtState { fmt: Fk; link: boolean; match: boolean; sets: Record<"all" | Fk, ArtifactMaxSet> }
interface ArtPage {
  set(o: { S?: ArtState; NS?: number; HOV1?: { x: number; y: number; in: boolean }; HOV2?: { x: number; y: number; in: boolean }; Play?: { playing: boolean; pos(): number } }): void;
  ORIG: Record<Fk, Src | null>;
  AN: Record<Fk, ArtAn | null>;
  R: Record<Fk, { res: ArtifactMaxResult; key: string } | null>;
  matchDb: Record<Fk, number>;
  dom: { "#tiles": { innerHTML: string }; "#pushnote": { textContent: string } };
  G1: { L: number; R: number; T: number; B: number; u: number; size: number };
  G2: { L: number; R: number; T: number; B: number; u: number };
  newSet(): ArtifactMaxSet;
  fixSet(s: ArtifactMaxSet, who: string): void;
  analyseFmt(f: Fk): void;
  levOf(f: Fk, feel: ArtifactMaxSet["feel"]): Float32Array;
  levQ(f: Fk, feel: ArtifactMaxSet["feel"], p: number): number;
  predOf(f: Fk): ArtPred;
  viewOf(f: Fk): ArtView;
  keyOf(f: Fk): string;
  histOf(arr: ArrayLike<number>, lo: number, hi: number, res: number, sg: number): { H: Float32Array; lo: number; res: number };
  geo1(w: number, h: number): void;
  geo2(w: number, h: number): void;
  g1lx(x: number): number;
  g2lx(x: number): number;
  g1x(l: number): number;
  g2x(p: number): number;
  handles1(): ArtHandle[];
  handles2(): ArtHandle[];
  px1(h: ArtHandle): [number, number];
  px2(h: ArtHandle): [number, number];
  readout1(): string;
  readout2(): string;
  uiTiles(): void;
  syncPush(): void;
  applyPresetTo(set: ArtifactMaxSet, k: string, f: Fk): void;
}

const html = readFileSync(new URL("../../../../reference/demos/maximizer.html", import.meta.url), "utf8");
const lines = html.split("\n");
/** One of the page script's lines, by how it starts, and the `more` lines after it. */
const fn = (head: string, more = 0): string => {
  const i = lines.findIndex((l) => l.startsWith(head));
  if (i < 0) throw new Error(`The Maximizer artifact's ${head} was not found.`);
  return lines.slice(i, i + 1 + more).join("\n");
};
const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);

// The page's state and the code that reads it, as its script has them; `$` finds the two
// elements the tiles and the push line write into, and `set` stands in for its start-up.
const P = new Function(
  "X", "clamp",
  [
    "const FS=48000;",
    "let S=null,NS=0,NSEG=0,NF=0,DUR=0,HOV1={x:-1,y:-1,in:false},HOV2={x:-1,y:-1,in:false},Play={playing:false,pos:()=>0};",
    "const ORIG={mono:null,stereo:null,bin:null},LUo={},AN={mono:null,stereo:null,bin:null},R={mono:null,stereo:null,bin:null},matchDb={mono:0,stereo:0,bin:0};",
    "const dom={'#tiles':{innerHTML:''},'#pushnote':{textContent:''}},$=q=>dom[q];",
    fn("const dbOfLin="),
    fn("const newSet="),
    fn("const setOf="),
    fn("const curSet="),
    fn("const LIMITS="),
    fn("function fixSet(s,who){", 4),
    fn("function analyseFmt(f){", 2),
    fn("function levOf(f,feel){"),
    fn("function levQ(f,feel,p){"),
    fn("const PRED={};"),
    fn("function predOf(f){", 5),
    fn("function viewOf(f){", 3),
    fn("const keyOf="),
    fn("const anyOn="),
    fn("const sgn="),
    fn("const num="),
    fn("const CL="),
    fn("const LV_MIN="),
    fn("const G1="),
    fn("const g1x="),
    fn("const g2x="),
    fn("function geo1(w,h){"),
    fn("function geo2(w,h){"),
    fn("function histOf(arr,lo,hi,res,sg){", 4),
    fn("const fracBetween="),
    fn("const outOf="),
    fn("const curveY="),
    fn("function handles1(){", 5),
    fn("function handles2(){", 1),
    fn("const px1="),
    fn("function readout1(){", 6),
    fn("function readout2(){", 2),
    fn("function uiTiles(){", 12),
    fn("function syncPush(){", 1),
    fn("const PRESETS={", 4),
    fn("function applyPresetTo(set,k,f){"),
    "return{set(o){if(o.S)S=o.S;if(o.NS){NS=o.NS;NSEG=NS/X.SEG;NF=NS/X.HOP;DUR=NS/FS}if(o.HOV1)HOV1=o.HOV1;if(o.HOV2)HOV2=o.HOV2;if(o.Play)Play=o.Play},",
    "ORIG,AN,R,matchDb,dom,G1,G2,newSet,fixSet,analyseFmt,levOf,levQ,predOf,viewOf,keyOf,histOf,geo1,geo2,g1lx,g2lx,g1x,g2x,handles1,handles2,px1,px2,readout1,readout2,uiTiles,syncPush,applyPresetTo};",
  ].join("\n"),
)(X, clamp) as ArtPage;

const FS = 48_000;
const NS = FS * 6;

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

/** A small mix: a bass on the beat and a chord, hats, a pad, a breakdown 18 dB down and a few hits
 *  that jump out, so Lift, Squeeze and the limiter all have work. */
function mix(gain: number, seed: number): { L: Float32Array; R: Float32Array } {
  const L = new Float32Array(NS), R = new Float32Array(NS);
  const r = rng(seed);
  for (let i = 0; i < NS; i++) {
    const t = i / FS;
    const beat = (t * 2) % 1;
    const quiet = t % 2.4 > 1.6 ? 0.125 : 1;
    const bass = 0.3 * Math.sin(2 * Math.PI * 55 * t) * Math.exp(-beat * 3);
    const chord = 0.07 * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 277.2 * t) + Math.sin(2 * Math.PI * 329.6 * t));
    const hat = (r() * 2 - 1) * 0.06 * Math.exp(-((t * 4) % 1) * 30);
    const pad = 0.04 * Math.sin(2 * Math.PI * 660 * t + 0.4 * Math.sin(2 * Math.PI * 0.5 * t));
    const hit = (t * 1.25) % 1 < 0.004 ? 0.5 * Math.sin(2 * Math.PI * 1_800 * t) : 0;
    L[i] = gain * (quiet * (bass + chord + 0.8 * hat + pad) + hit);
    R[i] = gain * (quiet * (bass + 0.9 * chord + 0.5 * hat - pad) + 0.7 * hit);
  }
  return { L, R };
}

// The three bounces the page analyses: a stereo mix, its mono fold, and (in the binaural slot) the
// same mix 30 dB down, which no target within reach can lift far enough.
const st = mix(1, 7);
const mono = new Float32Array(NS);
for (let i = 0; i < NS; i++) mono[i] = 0.5 * (st.L[i]! + st.R[i]!);
const quiet = mix(0.03, 7);
P.set({ NS });
P.ORIG.stereo = st;
P.ORIG.mono = { x: mono };
P.ORIG.bin = quiet;
for (const f of ["mono", "stereo", "bin"] as const) {
  P.analyseFmt(f);
  // Its late analysis: the true peak of the original.
  const o = P.ORIG[f]!;
  const t = "x" in o ? X.tpSeries(o.x, null) : X.tpSeries(o.L, o.R);
  let m = 0;
  for (let k = 0; k < t.length; k++) if (t[k]! > m) m = t[k]!;
  P.AN[f]!.tp = 20 * Math.log10(m + 1e-9);
}

const toArt = (s: MaxLoudness): ArtifactMaxSet => ({ feel: s.feel, lift: { ...s.lift }, sq: { ...s.squeeze }, lim: { ...s.limit } });
const fromArt = (a: ArtifactMaxSet): MaxLoudness => ({ feel: a.feel, lift: { ...a.lift }, squeeze: { ...a.sq }, limit: { ...a.lim } });
const copy = (a: ArtifactMaxSet): ArtifactMaxSet => JSON.parse(JSON.stringify(a)) as ArtifactMaxSet;
const html1 = (r: MaxRich): string => r.map(([t, b]) => (b ? `<b>${t}</b>` : t)).join("");

/** How many values of two arrays differ (bit for bit), −1 when their lengths differ. */
function differ(a: ArrayLike<number> | null, b: ArrayLike<number> | null): number {
  if (!a || !b) return a === b ? 0 : -1;
  if (a.length !== b.length) return -1;
  let n = 0;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) n++;
  return n;
}

/** The window's reading of a render (the engine's MaxReport), here made from the page's own
 *  analysis of the input and the artifact's render. */
function readout(f: Fk, r: ArtifactMaxResult): MaxReadout {
  const a = P.AN[f]!;
  return {
    loudness: true,
    push: r.push,
    reached: r.reached,
    inLufs: a.integ,
    outLufs: r.integOut,
    inTp: a.tp!,
    outTp: r.tpOut,
    inLra: a.lra,
    outLra: X.lra(Float64Array.from(r.seg)),
    inPeakMax: a.pkMax,
    limitMaxDb: r.limMax,
    limitAvgDb: r.limAvg,
    hop: X.HOP,
    seg: X.SEG,
    levIn: [P.levOf(f, "tight"), P.levOf(f, "natural"), P.levOf(f, "slow")],
    segIn: a.seg,
    pkIn: a.pk,
    outLev: r.outLev,
    segOut: r.seg,
    glim: r.glim,
    pkLimit: r.pkIn,
    pkOut: r.pkOut,
  };
}

/** The page on a format with these settings, Link on, and the render it holds for `made` (the
 *  settings shown when `made` is left out). */
function show(f: Fk, set: ArtifactMaxSet, match: boolean, made?: ArtifactMaxSet): { r: ArtifactMaxResult; a: MaxReadout } {
  const of = made ?? set;
  P.set({ S: { fmt: f, link: true, match, sets: { all: copy(of), mono: P.newSet(), stereo: P.newSet(), bin: P.newSet() } } });
  const r = X.render({ src: P.ORIG[f]!, p: copy(of), quality: "final" });
  P.R[f] = { res: r, key: P.keyOf(f) };
  P.matchDb[f] = clamp(P.AN[f]!.integ - r.integOut, -18, 18);
  P.set({ S: { fmt: f, link: true, match, sets: { all: copy(set), mono: P.newSet(), stereo: P.newSet(), bin: P.newSet() } } });
  return { r, a: readout(f, r) };
}

/** The window's view and the page's agree: estimate, curves and peaks. */
function sameView(v: MaxShown, w: ArtView): void {
  expect(differ(v.p.lev, w.p.lev)).toBe(0);
  expect(differ(v.p.gl, w.p.gl)).toBe(0);
  expect(differ(v.p.gs, w.p.gs)).toBe(0);
  expect(differ(v.p.tot, w.p.tot)).toBe(0);
  expect(differ(v.p.segPre, w.p.segPre)).toBe(0);
  expect(differ(v.p.pkPre, w.p.pkPre)).toBe(0);
  expect(v.p.integPre).toBe(w.p.integPre);
  expect(v.p.push).toBe(w.p.push);
  expect(v.push).toBe(w.push);
  expect(!!v.res).toBe(!!w.res);
  expect(differ(v.outLev, w.outLev)).toBe(0);
  expect(differ(v.pkIn, w.pkIn)).toBe(0);
  expect(differ(v.pkOut, w.pkOut)).toBe(0);
  expect(differ(v.glim, w.glim)).toBe(0);
}

/** The tiles as the page writes them. */
const tilesHtml = (T: readonly (readonly [string, string, string, boolean])[]): string =>
  T.map(([x, y, z, k]) => `<div class="tile"><span class="tl">${x}</span><span class="tv">${y}</span><span class="ts${k ? " warn" : ""}">${z}</span></div>`).join("");

const COLOUR: Record<number, string> = { 2: MAX_COLOURS.lift, 0: MAX_COLOURS.sq, 3: MAX_COLOURS.lim };

/** Everything the window shows for these settings against the page, fresh and waiting. */
function check(f: Fk, set: ArtifactMaxSet, match: boolean, made?: ArtifactMaxSet): void {
  const { a } = show(f, set, match, made);
  const ours = fromArt(set);
  const fresh = !made;
  const v = maxShown(a, ours, fresh);
  const w = P.viewOf(f);
  sameView(v, w);
  expect(differ(maxPredict(a, ours).segPre, P.predOf(f).segPre)).toBe(0);
  // The tiles and the push line.
  P.uiTiles();
  expect(tilesHtml(maxTiles(a, ours, v, match))).toBe(P.dom["#tiles"].innerHTML);
  P.syncPush();
  expect(maxPushNote(ours, v)).toBe(P.dom["#pushnote"].textContent);
  // The loudness graph's readout: under the pointer at a few levels, at the playhead, at rest.
  for (const [wd, ht] of [[440, 440], [300, 380]] as const) {
    P.geo1(wd, ht);
    P.geo2(wd, ht - 120);
    const G1 = maxGeo1(wd, ht), G2 = maxGeo2(wd, ht - 120);
    expect([G1.u, G1.size]).toEqual([P.G1.u, P.G1.size]);
    expect(G2.u).toBe(P.G2.u);
    for (const lv of [-57.3, -41, -33.8, -24.2, -17, -9.6, -2.5]) {
      const px = P.g1x(lv);
      expect(maxG1lx(G1, px)).toBe(P.g1lx(px));
      P.set({ HOV1: { x: px, y: 0, in: true } });
      expect(html1(maxReadout1(ours, v, clamp(maxG1lx(G1, px), -60, 0), null, false, "loop"))).toBe(P.readout1());
    }
    for (const pk of [-27.5, -12, -3.3, -1.2, 0.4, 6.1, 15]) {
      const px = P.g2x(pk);
      expect(maxG2lx(G2, px)).toBe(P.g2lx(px));
      P.set({ HOV2: { x: px, y: 0, in: true } });
      expect(html1(maxReadout2(ours, clamp(maxG2lx(G2, px), -30, 18)))).toBe(P.readout2());
    }
    // The handles, their names and where they are drawn.
    const h1 = maxHandles1(ours, v), a1 = P.handles1();
    expect(h1.map((h) => [h.id, h.x, h.y, h.k, h.lab, h.name, h.c])).toEqual(a1.map((h) => [h.id, h.x, h.y, h.k, h.lab, h.name, COLOUR[h.c]]));
    expect(h1.map((h) => maxPx1(G1, h))).toEqual(a1.map((h) => P.px1(h)));
    const h2 = maxHandles2(ours), a2 = P.handles2();
    expect(h2.map((h) => [h.id, h.x, h.y, h.k, h.lab, h.name, h.c])).toEqual(a2.map((h) => [h.id, h.x, h.y, h.k, h.lab, h.name, COLOUR[h.c]]));
    expect(h2.map((h) => maxPx2(G2, h))).toEqual(a2.map((h) => P.px2(h)));
  }
  P.set({ HOV1: { x: -1, y: -1, in: false }, HOV2: { x: -1, y: -1, in: false } });
  for (const t of [0, 1.234, 3.5, 5.99]) {
    P.set({ Play: { playing: true, pos: () => t } });
    const k = Math.min(NS / X.HOP - 1, Math.floor((t / (NS / FS)) * (NS / X.HOP)));
    expect(html1(maxReadout1(ours, v, null, k, true, "loop"))).toBe(P.readout1());
  }
  P.set({ Play: { playing: false, pos: () => 0 } });
  expect(html1(maxReadout1(ours, v, null, null, false, "loop"))).toBe(P.readout1());
  expect(html1(maxReadout2(ours, null))).toBe(P.readout2());
  // The density strips beside the axes.
  for (const [arr, lo, hi, res, sg] of [[v.p.lev, -60, 0, 0.5, 1.2], [v.outLev, -60, 0, 0.5, 1.2], [v.pkIn, -30, 18, 0.5, 0.9]] as const) {
    const m = maxHistOf(arr, lo, hi, res, sg), t = P.histOf(arr, lo, hi, res, sg);
    expect(differ(m.H, t.H)).toBe(0);
    expect([m.lo, m.res]).toEqual([t.lo, t.res]);
  }
}

const base = (): ArtifactMaxSet => P.newSet();
const SETS: readonly (readonly [string, () => ArtifactMaxSet])[] = [
  ["the artifact's starting settings", base],
  ["Tight, a harder Lift and a gentler Squeeze, by Push, a firm knee", () => ({ ...base(), feel: "tight", lift: { on: true, amt: 0.8, thr: -30, floor: -48 }, sq: { on: true, amt: 0.3, thr: -16 }, lim: { ...base().lim, mode: "push", push: 9, soft: 0.2 } })],
  ["Slow, Lift off, Target −9, no knee", () => ({ ...base(), feel: "slow", lift: { ...base().lift, on: false }, lim: { ...base().lim, target: -9, soft: 0 } })],
  ["Squeeze and the limiter off", () => ({ ...base(), sq: { ...base().sq, on: false }, lim: { ...base().lim, on: false } })],
  ["every stage off", () => ({ ...base(), lift: { ...base().lift, on: false }, sq: { ...base().sq, on: false }, lim: { ...base().lim, on: false } })],
];

describe("the Maximizer's window reads, draws and says what the artifact's page does", () => {
  for (const [name, mk] of SETS) {
    it(`${name}: on the render of the settings shown, stereo and mono, Match on and off`, () => {
      check("stereo", mk(), true);
      check("mono", mk(), false);
    });
  }

  it("while a change waits for its render: the estimate, from the last render's reading", () => {
    const made = base();
    check("stereo", { ...base(), lift: { ...base().lift, amt: 0.9 }, lim: { ...base().lim, target: -11 } }, true, made);
    check("stereo", { ...base(), lim: { ...base().lim, mode: "push", push: 3 } }, false, made);
    check("mono", { ...base(), lim: { ...base().lim, on: false } }, true, made);
  });

  it("a target out of the push's reach: the warning tile and the push line say so", () => {
    const set = { ...base(), lim: { ...base().lim, target: -6 } };
    const { r } = show("bin", set, true);
    expect(r.reached).toBe(false);
    check("bin", set, true);
    expect(P.dom["#tiles"].innerHTML).toContain("Target not reachable");
    expect(P.dom["#pushnote"].textContent).toContain("(target not reachable)");
  });

  it("the input's level at a quantile and the presets, which set the thresholds from it", () => {
    for (const f of ["stereo", "mono", "bin"] as const) {
      const lev = P.levOf(f, "natural");
      for (const p of [0, 0.03, 0.3, 0.4, 0.5, 0.62, 0.7, 0.8, 1]) expect(maxLevQ(lev, p)).toBe(P.levQ(f, "natural", p));
      for (const k of ["off", "clean", "glue", "loud"] as const satisfies readonly MaxPresetName[]) {
        const from = { ...base(), feel: "slow" as const, lim: { ...base().lim, mode: "push" as const, push: 4 } };
        const theirs = copy(from);
        P.applyPresetTo(theirs, k, f);
        expect(maxPreset(k, fromArt(from), (p) => maxLevQ(lev, p))).toEqual(fromArt(theirs));
      }
    }
  });

  it("the ranges and the gaps between the thresholds hold as the artifact holds them", () => {
    const r = rng(20261211);
    const whos: readonly (readonly [string, MaxStage])[] = [["lift", "lift"], ["sq", "squeeze"], ["lim", "limit"]];
    for (let n = 0; n < 400; n++) {
      const s: ArtifactMaxSet = {
        feel: "natural",
        lift: { on: r() > 0.2, amt: r() * 1.4 - 0.2, thr: -75 + r() * 70, floor: -85 + r() * 70 },
        sq: { on: r() > 0.2, amt: r() * 1.4 - 0.2, thr: -50 + r() * 50 },
        lim: { on: r() > 0.2, mode: r() > 0.5 ? "push" : "target", push: -16 + r() * 44, target: -34 + r() * 34, ceil: -8 + r() * 9, soft: r() * 1.4 - 0.2 },
      };
      for (const [aw, ow] of whos) {
        const theirs = copy(s);
        P.fixSet(theirs, aw);
        expect(fixLoudness(fromArt(s), ow)).toEqual(fromArt(theirs));
      }
    }
    expect(toArt(fixLoudness(fromArt(base()), "lift"))).toEqual(base());
  });
});
