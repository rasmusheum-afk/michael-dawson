// PAN+'s mix per format makes what the owner's PAN+ artifact makes (owner's notes, 2026-12-10:
// "All FX should closely match their corresponding artifacts both in processing and interface").
// The artifact's pan maths and buses (its `panGains`, `stereoCoef`, `foldW`, `foldCoef`,
// `addStereo`, `addFold`, `binWeights`, `addBin`, the Stereo bus's width and its loudness match)
// are written out below exactly as its page has them, with its globals passed in, and run beside
// the mix: a mono channel and a stereo channel at settings away from the defaults, in Mono, Stereo
// and Binaural. Its loudness reading uses the demo's own biquad (the same DSP as the artifact's).
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addSource, addTrack, createProject, placeClip, setFormat, setPan, setPanPlus, setPanPlusMix, setPanPlusPosition, setPanPlusWidth, type Edit, type PanPlus, type Project, type Track } from "@md/project";
import { LiveChains } from "./chains.ts";
import { NO_FORMAT_GAINS } from "./formatgains.ts";
import { MATCH_MAX_DB, measureFormats, measurePanPlus } from "./formats.ts";
import { freeTrack, renderChannel, renderMix, renderTrack, type SourceAudio } from "./mix.ts";
import { renderBinaural, type BinauralAudio } from "./binaural.ts";

const FS = 48_000;
const NS = 2 * FS;
let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

// ---- The artifact's code ("pan maths" and "buses and analysis"), its globals passed in. ----
type Ch = { pan: number; law: number; fold: number; keep: number; gl: number; gr: number; ms: number; t: number; bl: { m: number; s: number; b: number } };
type Src = { x?: Float32Array; L?: Float32Array; R?: Float32Array };
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
function panGains(pan: number, law: number) {
  const a = ((pan + 1) * Math.PI) / 4, e = [Math.cos(a), Math.sin(a)], l = [(1 - pan) / 2, (1 + pan) / 2];
  if (law === 3) return e;
  if (law === 6) return l;
  return [Math.sqrt(e[0]! * l[0]!), Math.sqrt(e[1]! * l[1]!)];
}
const foldW = (c: Ch) => {
  const a = ((c.fold + 1) * Math.PI) / 4;
  return [Math.cos(a), Math.sin(a)];
};
function stereoCoef(c: Ch, kind: "m" | "s") {
  if (kind === "m") {
    const [pl, pr] = panGains(c.pan, c.law);
    return { mono: 1, pl: pl!, pr: pr!, a: 0, b: 0, gl: 0, gr: 0 };
  }
  const a = Math.PI / 4 + (c.ms * Math.PI) / 4, gM = Math.SQRT2 * Math.cos(a), gS = Math.SQRT2 * Math.sin(a);
  return { mono: 0, pl: 0, pr: 0, a: (gM + gS) / 2, b: (gM - gS) / 2, gl: Math.pow(10, c.gl / 20), gr: Math.pow(10, c.gr / 20) };
}
function foldCoef(c: Ch, kind: "m" | "s", s: Src) {
  if (kind === "m") return null;
  const [wl, wr] = foldW(c) as [number, number];
  let kg = 1;
  if (c.keep) {
    let eT = 0, eA = 0;
    for (let j = 0; j < NS; j++) {
      const l = s.L![j]!, r = s.R![j]!, m = wl * l + wr * r;
      eT += wl * wl * l * l + wr * wr * r * r;
      eA += m * m;
    }
    kg = clamp(Math.sqrt(eT / (eA + 1e-12)), 1, 2);
  }
  return { wl: wl * kg, wr: wr * kg, kg };
}
function addStereo(c: Ch, kind: "m" | "s", s: Src, g: number, oL: Float32Array, oR: Float32Array, w: number) {
  const k = stereoCoef(c, kind);
  g *= w;
  if (g < 1e-6) return;
  if (k.mono) {
    const x = s.x!, l = k.pl * g, r = k.pr * g;
    for (let j = 0; j < NS; j++) {
      const v = x[j]!;
      oL[j] = oL[j]! + (v * l);
      oR[j] = oR[j]! + (v * r);
    }
  } else {
    const L = s.L!, R = s.R!, a = k.a, b = k.b, gl = k.gl * g, gr = k.gr * g;
    for (let j = 0; j < NS; j++) {
      const l = L[j]!, r = R[j]!;
      oL[j] = oL[j]! + (gl * (a * l + b * r));
      oR[j] = oR[j]! + (gr * (b * l + a * r));
    }
  }
}
function addFold(c: Ch, kind: "m" | "s", s: Src, g: number, o1: Float32Array, o2: Float32Array | null, w: number) {
  const f = foldCoef(c, kind, s);
  g *= w;
  if (g < 1e-6) return;
  if (!f) {
    const x = s.x!;
    for (let j = 0; j < NS; j++) {
      const v = x[j]! * g;
      o1[j] = o1[j]! + v;
      if (o2) o2[j] = o2[j]! + v;
    }
  } else {
    const L = s.L!, R = s.R!, a = f.wl * g, b = f.wr * g;
    for (let j = 0; j < NS; j++) {
      const v = a * L[j]! + b * R[j]!;
      o1[j] = o1[j]! + v;
      if (o2) o2[j] = o2[j]! + v;
    }
  }
}
function binWeights(c: Ch, kind: "m" | "s") {
  if (kind === "m") return { p: Math.sqrt(1 - c.t), b: Math.sqrt(c.t), m: 0 };
  const t = c.bl.m + c.bl.s + c.bl.b || 1;
  return { m: Math.sqrt(c.bl.m / t), p: Math.sqrt(c.bl.s / t), b: Math.sqrt(c.bl.b / t) };
}
function addBin(c: Ch, kind: "m" | "s", s: Src, st: { L: Float32Array; R: Float32Array }, g: number, oL: Float32Array, oR: Float32Array) {
  const w = binWeights(c, kind);
  if (w.m > 1e-4) addFold(c, kind, s, g, oL, oR, w.m * Math.SQRT1_2);
  if (w.p > 1e-4) addStereo(c, kind, s, g, oL, oR, w.p);
  if (w.b > 1e-4 && st) {
    const L = st.L, R = st.R, k = g * w.b;
    for (let j = 0; j < NS; j++) {
      oL[j] = oL[j]! + (L[j]! * k);
      oR[j] = oR[j]! + (R[j]! * k);
    }
  }
}
function widthOf(L: Float32Array, R: Float32Array, width: number) {
  if (Math.abs(width - 1) > 0.01)
    for (let j = 0; j < NS; j++) {
      const m = 0.5 * (L[j]! + R[j]!), s = 0.5 * (L[j]! - R[j]!) * width;
      L[j] = m + s;
      R[j] = m - s;
    }
}
// Its loudness reading, with the demo's biquad (the artifact's DSP is the demo's).
const html = readFileSync(new URL("../../../reference/demos/pan-channel-panner.html", import.meta.url), "utf8");
const lines = html.split("\n");
const D = new Function(`${lines.slice(lines.findIndex((l) => l.startsWith("function DSP(){")), lines.findIndex((l) => l.startsWith("// Runner wraps"))).join("\n")}\nreturn DSP();`)() as { biquadRun(x: Float32Array, c: number[]): void };
const KW1 = [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585], KW2 = [1, -2, 1, -1.99004745483398, 0.99007225036621];
function kwf(x: Float32Array) {
  const y = Float32Array.from(x);
  D.biquadRun(y, KW1);
  D.biquadRun(y, KW2);
  return y;
}
function loudness(L: Float32Array, R: Float32Array) {
  const a = kwf(L), b = R === L ? a : kwf(R), seg = 4800, ns = Math.floor(L.length / seg), e = new Float64Array(ns);
  for (let s = 0; s < ns; s++) {
    let t = 0;
    for (let i = s * seg, n = i + seg; i < n; i++) t += a[i]! * a[i]! + b[i]! * b[i]!;
    e[s] = t / seg;
  }
  const z: number[] = [];
  for (let s = 0; s + 3 < ns; s++) z.push((e[s]! + e[s + 1]! + e[s + 2]! + e[s + 3]!) / 4);
  if (!z.length) return -70;
  const lk = (v: number) => -0.691 + 10 * Math.log10(v + 1e-12);
  let n = 0, sum = 0;
  for (const v of z) if (lk(v) > -70) (sum += v), n++;
  if (!n) return -70;
  const thr = lk(sum / n) - 10;
  let n2 = 0, s2 = 0;
  for (const v of z) if (lk(v) > thr) (s2 += v), n2++;
  return n2 ? lk(s2 / n2) : -70;
}

// ---- The session: a mono channel and a stereo channel at settings away from the defaults. ----
function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

/** Seeded noise through a one-pole, plus a tone, at about −12 dBFS. */
function noise(seed: number, hz: number): Float32Array {
  const x = new Float32Array(NS);
  let s = seed, y = 0;
  for (let i = 0; i < NS; i++) {
    s = (s * 1_664_525 + 1_013_904_223) >>> 0;
    y = 0.8 * y + 0.2 * ((s >>> 8) / 16_777_216 - 0.5) * 4;
    x[i] = 0.25 * y + 0.1 * Math.sin((2 * Math.PI * hz * i) / FS);
  }
  return x;
}

const mono = noise(3, 220);
const n1 = noise(7, 330);
const n2 = noise(11, 550);
// The right side partly the left upside down, so the fold cancels and Keep level lifts it.
const left = n1;
const right = Float32Array.from(n1, (v, i) => -0.55 * v + 0.45 * n2[i]!);

function session(): { p: Project; sources: Map<string, SourceAudio>; ids: [string, string] } {
  let p = createProject(FS);
  const sm = addSource(p, { name: "voice.wav", fingerprint: "v", length: NS as never, channels: 1 });
  p = ok(sm);
  const ss = addSource(p, { name: "keys.wav", fingerprint: "k", length: NS as never, channels: 2 });
  p = ok(ss);
  const a = addTrack(p, "Voice");
  p = ok(a);
  const b = addTrack(p, "Keys");
  p = ok(b);
  const ids: [string, string] = [a.ok ? a.id! : "", b.ok ? b.id! : ""];
  p = ok(placeClip(p, ids[0], sm.ok ? sm.id! : "", 0));
  p = ok(placeClip(p, ids[1], ss.ok ? ss.id! : "", 0));
  p = { ...p, tracks: p.tracks.map((t, i) => ({ ...t, gain: i === 0 ? 0.8 : 0.6 })) };
  // Voice: pan −0.4 on the 4.5 dB law, 60 % binaural.
  p = ok(setPan(p, ids[0], -0.4));
  p = ok(setPanPlus(p, ids[0], { law: 4.5, t: 0.6 }));
  // Keys: −3 and −1 dB a side, Mid / Side 0.3, fold −0.2 on its own, Keep level, a blend of all three.
  p = ok(setPanPlusPosition(p, ids[1], "gl", -3));
  p = ok(setPanPlusPosition(p, ids[1], "gr", -1));
  p = ok(setPanPlusWidth(p, ids[1], "ms", 0.3));
  p = ok(setPanPlusPosition(p, ids[1], "fold", -0.2, true));
  p = ok(setPanPlus(p, ids[1], { keep: true, blend: { m: 0.2, s: 0.3, b: 0.5 } }));
  p = ok(setPanPlusMix(p, { width: 1.3 }));
  const sources = new Map<string, SourceAudio>([
    [sm.ok ? sm.id! : "", { channels: [engine.load(mono)] }],
    [ss.ok ? ss.id! : "", { channels: [engine.load(left), engine.load(right)] }],
  ]);
  return { p, sources, ids };
}

/** What reaches a channel's panner (its clips, their 10 ms edge fades included): the artifact's
 *  source for it. */
function heard(p: Project, t: Track, sources: ReadonlyMap<string, SourceAudio>): Src {
  const r = renderTrack(engine, p, t, sources, 0, NS);
  try {
    return r.stereo ? { L: engine.read(r.l), R: engine.read(r.r) } : { x: engine.read(r.l) };
  } finally {
    freeTrack(engine, r);
  }
}

const chOf = (t: Track): Ch => {
  const pp: PanPlus = t.panPlus!;
  return { pan: t.pan, law: pp.law, fold: pp.fold, keep: pp.keep ? 1 : 0, gl: pp.gl, gr: pp.gr, ms: pp.ms, t: pp.t, bl: pp.blend };
};

function worst(a: Float32Array, b: Float32Array): number {
  let d = 0, pk = 0;
  for (let i = 0; i < a.length; i++) {
    d = Math.max(d, Math.abs(a[i]! - b[i]!));
    pk = Math.max(pk, Math.abs(b[i]!));
  }
  return 20 * Math.log10(d / pk + 1e-30);
}

describe("PAN+'s mix per format against the artifact's own code", () => {
  it("makes the artifact's Stereo, Mono and Binaural buses, Keep level and the Binaural amount included", () => {
    const { p, sources, ids } = session();
    const [voice, keys] = [p.tracks[0]!, p.tracks[1]!];
    const sv = heard(p, voice, sources), sk = heard(p, keys, sources);
    // Keep level: the artifact's lift, from the measure.
    const kg = foldCoef(chOf(keys), "s", sk)!.kg;
    expect(kg).toBeGreaterThan(1.2);
    const [et, ea] = engine.foldEnergy(engine.load(sk.L!), engine.load(sk.R!), keys.panPlus!.fold);
    expect(engine.keepGain(et, ea)).toBeCloseTo(kg, 6);
    const keep = new Map([[ids[1], engine.keepGain(et, ea)]]);
    const mix = (q: Project, binaural?: ReadonlyMap<string, BinauralAudio>) => {
      const chains = new LiveChains(engine, FS);
      chains.useFormats({ ...NO_FORMAT_GAINS, keep, format: q.outFormat ?? "stereo" });
      try {
        return renderMix(engine, q, sources, 0, NS, { chains, premaster: true, ...(binaural ? { binaural } : {}) });
      } finally {
        chains.dispose();
      }
    };
    // Stereo, its width included.
    const SL = new Float32Array(NS), SR = new Float32Array(NS);
    addStereo(chOf(voice), "m", sv, 0.8, SL, SR, 1);
    addStereo(chOf(keys), "s", sk, 0.6, SL, SR, 1);
    widthOf(SL, SR, 1.3);
    const st = mix(p);
    expect(worst(st.l, SL)).toBeLessThan(-120);
    expect(worst(st.r, SR)).toBeLessThan(-120);
    // Mono: one bus, the same on both sides.
    const M = new Float32Array(NS);
    addFold(chOf(voice), "m", sv, 0.8, M, null, 1);
    addFold(chOf(keys), "s", sk, 0.6, M, null, 1);
    const mo = mix(ok(setFormat(p, "mono")));
    expect(worst(mo.l, M)).toBeLessThan(-120);
    expect(worst(mo.r, M)).toBeLessThan(-120);
    // Binaural: each channel's render (the engine's, which matches the artifact's to −130 dB) and
    // what stays in the head.
    const pb = ok(setFormat(p, "binaural"));
    const renders = new Map(pb.tracks.map((t) => [t.id, renderBinaural(engine, pb, t, sources)] as const));
    const BL = new Float32Array(NS), BR = new Float32Array(NS);
    const at = (id: string) => ({ L: renders.get(id)!.l, R: renders.get(id)!.r });
    addBin(chOf(voice), "m", sv, at(ids[0]), 0.8, BL, BR);
    addBin(chOf(keys), "s", sk, at(ids[1]), 0.6, BL, BR);
    const bi = mix(pb, renders);
    expect(worst(bi.l, BL)).toBeLessThan(-120);
    expect(worst(bi.r, BR)).toBeLessThan(-120);
  });

  it("matches Mono and Binaural to Stereo's loudness as the artifact does, and Keep level is measured over the song", async () => {
    const { p, sources, ids } = session();
    const keys = p.tracks[1]!;
    const kg = foldCoef(chOf(keys), "s", heard(p, keys, sources))!.kg;
    for (const f of ["mono", "binaural"] as const) {
      const q = ok(setFormat(p, f));
      const binaural = f === "binaural" ? new Map(q.tracks.map((t) => [t.id, renderBinaural(engine, q, t, sources)] as const)) : undefined;
      const g = await measureFormats(engine, q, sources, { auxes: new Map(), ...(binaural ? { binaural } : {}) });
      expect(g.format).toBe(f);
      expect(g.keep.get(ids[1])).toBeCloseTo(kg, 6);
      // The readings are the artifact's loudness to within a hundredth of a LU (it filters at
      // 48 kHz with its own coefficients).
      // Each bounce over its own length, as exported: Binaural's runs on by the room's tail.
      const len = binaural ? Math.max(...[...binaural.values()].map((b) => b.l.length)) : NS;
      const chains = new LiveChains(engine, FS);
      chains.useFormats({ ...NO_FORMAT_GAINS, keep: g.keep, format: f });
      const own = renderMix(engine, q, sources, 0, len, { chains, premaster: true, ...(binaural ? { binaural } : {}) });
      chains.dispose();
      const st = renderMix(engine, p, sources, 0, NS, { premaster: true });
      expect(g.stereoLufs).toBeCloseTo(loudness(st.l, st.r), 1);
      expect(Math.abs(g.formatLufs - loudness(own.l, own.r))).toBeLessThan(0.01);
      expect(Math.abs(g.stereoLufs - loudness(st.l, st.r))).toBeLessThan(0.01);
      // The artifact's gain, within its ¼ to 4.
      const want = clamp(Math.pow(10, (loudness(st.l, st.r) - loudness(own.l, own.r)) / 20), 0.25, 4);
      expect(Math.abs(g.matchDb - 20 * Math.log10(want))).toBeLessThan(0.02);
      expect(Math.abs(g.matchDb)).toBeLessThanOrEqual(MATCH_MAX_DB);
      // Played with it, the format is as loud as Stereo.
      const played = new LiveChains(engine, FS);
      played.useFormats(g);
      const m = renderMix(engine, q, sources, 0, len, { chains: played, premaster: true, ...(binaural ? { binaural } : {}) });
      played.dispose();
      expect(Math.abs(loudness(m.l, m.r) - loudness(st.l, st.r))).toBeLessThan(0.02);
    }
    // Match off: no match; Stereo: nothing to measure.
    const off = await measureFormats(engine, ok(setPanPlusMix(ok(setFormat(p, "mono")), { match: false })), sources, { auxes: new Map() });
    expect(off.matchDb).toBe(0);
    expect(off.keep.get(ids[1])).toBeCloseTo(kg, 6);
    expect((await measureFormats(engine, p, sources, { auxes: new Map() })).matchDb).toBe(0);
  });

  it("reads the window's figures as the artifact's remix does, and the format's gains do not change with them", async () => {
    const { p, sources, ids } = session();
    const q = ok(setFormat(p, "binaural"));
    const binaural = new Map(q.tracks.map((t) => [t.id, renderBinaural(engine, q, t, sources)] as const));
    const input = { auxes: new Map(), binaural };
    const plain = await measureFormats(engine, q, sources, input);
    const m = await measurePanPlus(engine, q, sources, input, true);
    expect(m.gains).toEqual(plain);
    // Hold for mono plays the Mono bounce at its own Match gain.
    const monoGains = await measureFormats(engine, ok(setFormat(p, "mono")), sources, { auxes: new Map() });
    expect(m.mono).toEqual(monoGains);
    const o = m.overview!;
    expect(o.length).toBe(NS);
    // The artifact's peaksOf, foldFlags and sums on the same bounces.
    const W = 24_000;
    const peaksOf = (L: Float32Array, R: Float32Array) => Float32Array.from({ length: 1200 }, (_, i) => {
      let mx = 0;
      for (let j = Math.floor((i * NS) / 1200), e = Math.floor(((i + 1) * NS) / 1200); j < e; j++) mx = Math.max(mx, Math.abs(L[j]!), Math.abs(R[j]!));
      return mx;
    });
    const foldFlags = (L: Float32Array, R: Float32Array) => Float32Array.from({ length: Math.ceil(NS / W) }, (_, w) => {
      let ll = 0, rr = 0, lr = 0;
      for (let j = w * W, e = Math.min(NS, j + W); j < e; j++) (ll += L[j]! * L[j]!), (rr += R[j]! * R[j]!), (lr += L[j]! * R[j]!);
      return ll + rr < 1e-8 ? 1 : (2 * lr) / (ll + rr);
    });
    const chains = new LiveChains(engine, FS);
    chains.useFormats({ ...NO_FORMAT_GAINS, keep: m.gains.keep, format: "mono" });
    const mo = renderMix(engine, ok(setFormat(p, "mono")), sources, 0, NS, { chains, premaster: true });
    chains.dispose();
    const st = renderMix(engine, p, sources, 0, NS, { premaster: true });
    const bc = new LiveChains(engine, FS);
    bc.useFormats({ ...NO_FORMAT_GAINS, keep: m.gains.keep, format: "binaural" });
    const len = Math.max(...[...binaural.values()].map((b) => b.l.length));
    const bi = renderMix(engine, q, sources, 0, len, { chains: bc, premaster: true, binaural });
    bc.dispose();
    for (const [f, got, L, R] of [["stereo", o.stereo, st.l, st.r], ["mono", o.mono, mo.l, mo.r], ["binaural", o.binaural!, bi.l, bi.r]] as const) {
      expect(got.peaks, f).toEqual(peaksOf(L, R));
      if (f !== "mono") expect(got.flags, f).toEqual(foldFlags(L, R));
      else expect(got.flags).toBeNull();
      expect(Math.abs(got.lufs - loudness(L, R)), f).toBeLessThan(0.01);
    }
    // Stereo's correlation, side and balance; Binaural's ears and their correlation.
    let ll = 0, rr = 0, lr = 0;
    for (let j = 0; j < NS; j++) (ll += st.l[j]! * st.l[j]!), (rr += st.r[j]! * st.r[j]!), (lr += st.l[j]! * st.r[j]!);
    expect(o.stereo.rho).toBeCloseTo((2 * lr) / (ll + rr + 1e-12), 4);
    expect(o.stereo.side).toBeCloseTo(10 * Math.log10((0.25 * (ll + rr - 2 * lr) + 1e-12) / (0.25 * (ll + rr + 2 * lr) + 1e-12)), 3);
    expect(o.stereo.bal).toBeCloseTo(10 * Math.log10((ll + 1e-12) / (rr + 1e-12)), 3);
    const earLevel = (x: Float32Array) => {
      const a = kwf(x);
      let t = 0;
      for (let i = 0; i < a.length; i++) t += a[i]! * a[i]!;
      return -0.691 + 10 * Math.log10(t / a.length + 1e-12);
    };
    expect(Math.abs(o.binaural!.earL! - earLevel(bi.l))).toBeLessThan(0.01);
    expect(Math.abs(o.binaural!.earR! - earLevel(bi.r))).toBeLessThan(0.01);
    expect(o.binaural!.iacc).toBeGreaterThan(-1);
    expect(o.binaural!.iacc).toBeLessThanOrEqual(1);
    expect(o.stereo.gainDb).toBe(0);
    expect(o.binaural!.gainDb).toBe(m.gains.matchDb);
    expect(o.mono.gainDb).toBe(m.mono.matchDb);
    // Each channel: its Stereo panner's output (the artifact's chanSums, every sample here) and
    // the stereo channel's own correlation per half second (its corrWin).
    for (const [i, t] of p.tracks.entries()) {
      const src = heard(p, t, sources);
      const c = chOf(t);
      const k = stereoCoef(c, i === 0 ? "m" : "s");
      let a = 0, b = 0, x = 0, e = 0;
      for (let j = 0; j < NS; j++) {
        const [l, r] = k.mono ? [src.x![j]! * k.pl!, src.x![j]! * k.pr!] : [k.gl! * (k.a! * src.L![j]! + k.b! * src.R![j]!), k.gr! * (k.b! * src.L![j]! + k.a! * src.R![j]!)];
        (a += l * l), (b += r * r), (x += l * r);
        e += src.x ? src.x[j]! * src.x[j]! : 0.5 * (src.L![j]! * src.L![j]! + src.R![j]! * src.R![j]!);
      }
      const got = o.channels.get(ids[i]!)!;
      expect(got.ll).toBeCloseTo(a / NS, 6);
      expect(got.rr).toBeCloseTo(b / NS, 6);
      expect(got.lr).toBeCloseTo(x / NS, 6);
      expect(got.energy).toBeCloseTo(e / NS, 6);
      if (i === 0) expect(got.corr).toBeNull();
      else {
        const want = Float32Array.from({ length: Math.ceil(NS / W) }, (_, w) => {
          let l2 = 0, r2 = 0, lr2 = 0;
          for (let j = w * W, n = Math.min(NS, j + W); j < n; j++) (l2 += src.L![j]! * src.L![j]!), (r2 += src.R![j]! * src.R![j]!), (lr2 += src.L![j]! * src.R![j]!);
          return l2 + r2 < 1e-9 ? 1 : lr2 / Math.sqrt(l2 * r2 + 1e-18);
        });
        for (let w = 0; w < want.length; w++) expect(got.corr![w]).toBeCloseTo(want[w]!, 4);
      }
      // A binaural render's power (both ears, its tail too) per sample of the song, as the
      // channel's own energy is.
      const br = binaural.get(ids[i]!)!;
      let be = 0;
      for (let j = 0; j < br.l.length; j++) be += br.l[j]! * br.l[j]! + br.r[j]! * br.r[j]!;
      expect(o.binEnergy.get(ids[i]!)).toBeCloseTo(be / o.length, 6);
    }
    // In Stereo the window still reads Stereo and Mono; Binaural waits for its renders.
    const s2 = await measurePanPlus(engine, p, sources, { auxes: new Map() }, true);
    expect(s2.gains).toEqual({ ...NO_FORMAT_GAINS, format: "stereo" });
    expect(s2.overview!.binaural).toBeNull();
    expect(s2.overview!.stereo.peaks).toEqual(o.stereo.peaks);
  });

  it("leaves an older channel's panner as it was in every format", () => {
    const { p, sources } = session();
    const older = (t: Track): Track => {
      const { panPlus: _pp, ...rest } = t;
      return { ...rest, pan: 0.5 };
    };
    const q: Project = { ...p, tracks: p.tracks.map(older) };
    const { panPlus: _mix, ...old } = q;
    const st = renderMix(engine, old, sources, 0, NS, { premaster: true });
    // A mono channel on the equal-power law; a stereo channel's far side down a quarter cosine.
    const pl = Math.cos((1.5 * Math.PI) / 4), pr = Math.sin((1.5 * Math.PI) / 4), down = Math.cos(Math.PI / 4);
    for (const i of [1_000, 40_000, 90_000]) {
      expect(st.l[i]).toBeCloseTo(0.8 * mono[i]! * pl + 0.6 * left[i]! * down, 6);
      expect(st.r[i]).toBeCloseTo(0.8 * mono[i]! * pr + 0.6 * right[i]!, 6);
    }
    const mo = renderMix(engine, { ...old, outFormat: "mono" }, sources, 0, NS, { premaster: true });
    for (const i of [1_000, 40_000]) expect(mo.l[i]).toBeCloseTo((st.l[i]! + st.r[i]!) / 2, 6);
    // Exactly the older panner, sample for sample: each channel through the engine's own pan law
    // and balance, then Mono's mean of the sides, as the mix made them before PAN+'s artifact.
    const exact = (q: Project) => {
      const chains = new LiveChains(engine, q.rate);
      chains.sync(q);
      const ml = engine.alloc(NS), mr = engine.alloc(NS);
      try {
        for (const t of q.tracks) {
          const tr = renderChannel(engine, q, t, sources, chains, 0, NS);
          engine.addChannel(ml, mr, tr.l, tr.r, t.gain, t.pan, tr.stereo);
          freeTrack(engine, tr);
        }
        if (q.outFormat === "mono") engine.monoFold(ml, mr);
        return { l: engine.read(ml), r: engine.read(mr) };
      } finally {
        engine.free(ml);
        engine.free(mr);
        chains.dispose();
      }
    };
    const xs = exact(old), xm = exact({ ...old, outFormat: "mono" });
    expect(st.l).toEqual(xs.l);
    expect(st.r).toEqual(xs.r);
    expect(mo.l).toEqual(xm.l);
    expect(mo.r).toEqual(xm.r);
  });
});
