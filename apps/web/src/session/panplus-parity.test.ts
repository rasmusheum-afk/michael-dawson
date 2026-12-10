// PAN+'s binaural render makes what the owner's PAN+ artifact makes (owner's notes, 2026-12-10:
// "All FX should closely match their corresponding artifacts both in processing and interface").
// The artifact's sound engine (its DSP() and its KEMAR data) is the PAN+ demo's, byte for byte, so
// it is read unchanged from reference/demos/pan-channel-panner.html and run here beside the
// engine's render: the same ears, room, tail, spread and bass anchor to within -120 dB of the peak,
// at the artifact's defaults and at the ends of its dials, mono and stereo, on both heads. The
// artifact renders a loop (its convolution is circular); the signal leaves silence at both ends, so
// nothing wraps. With distance cues on, distance keeps the level here (owner's notes, 2026-12-10:
// "Distance corresponds to unwanted gain-changes"): away from 1.2 m the render is the artifact's
// times one gain, which the test finds and reports. The window's readouts (the ear curves, the
// interaural delay, the front/back difference) and the interaural correlation are the artifact's
// too.
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { BINAURAL_DEFAULTS, compileEngine, Engine, type BinauralParams } from "@md/engine-wasm";

interface ArtifactDsp {
  genBinaural(m: { fs: number; p: Record<string, number>; src: { x?: Float32Array; L?: Float32Array; R?: Float32Array }; set: string; setData: unknown }): { L: Float32Array; R: Float32Array; iacc: number };
  getSet(name: string, data: unknown): unknown;
  shapeMeta(S: unknown, p: Record<string, number>, az: number, el: number): { itd: number; ild: Float32Array; col: Float32Array; fbc: number };
  iacc(L: Float32Array, R: Float32Array, fs: number): number;
}

const html = readFileSync(new URL("../../../../reference/demos/pan-channel-panner.html", import.meta.url), "utf8");
const lines = html.split("\n");
const from = lines.findIndex((l) => l.startsWith("function DSP(){"));
const to = lines.findIndex((l) => l.startsWith("// Runner wraps"));
const kemarLine = lines.find((l) => l.startsWith("const HRTF_KEMAR="));
if (from < 0 || to < from || !kemarLine) throw new Error("The PAN+ demo's DSP or KEMAR data was not found.");
const D = new Function(`${lines.slice(from, to).join("\n")}\nreturn DSP();`)() as ArtifactDsp;
const KEMAR_DATA = JSON.parse(kemarLine.slice("const HRTF_KEMAR=".length).replace(/;\s*$/, "")) as unknown;

const FS = 48_000;
/** The artifact's base delay at 48 kHz. */
const BASE = 40;
let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

/** Seeded noise, two tones and a few clicks over 0.4 s, with `lead` samples of silence before and
 *  `trail` after. */
function signal(seed: number, lead: number, trail: number): Float32Array {
  const body = Math.round(0.4 * FS);
  const x = new Float32Array(lead + body + trail);
  let s = seed;
  let pink = 0;
  for (let i = 0; i < body; i++) {
    s = (s * 1_664_525 + 1_013_904_223) >>> 0;
    const w = (s >>> 8) / 16_777_216 - 0.5;
    pink = 0.97 * pink + 0.03 * w * 8;
    const t = i / FS;
    let v = 0.2 * pink + 0.1 * w + 0.15 * Math.sin(2 * Math.PI * 330 * t) + 0.1 * Math.sin(2 * Math.PI * 2_750 * t);
    if (i % 4_800 === 100) v += 0.6;
    x[lead + i] = v * Math.min(1, i / 480, (body - i) / 480);
  }
  return x;
}

/** The artifact's per-channel settings (its `binP`) for a place and the engine's settings. */
function artifactP(q: BinauralParams, az: number, el: number, dist: number, stereo: boolean): Record<string, number> {
  return { az, el: Math.max(-40, Math.min(90, el)), dist, spread: stereo ? q.spread : 0, itd: q.itd, ild: q.ild, head: q.head, pinna: q.pinna, fb: q.fb, colour: q.colour, room: q.room, roomSize: q.roomSize, anchor: q.anchor, dcue: q.cues ? 1 : 0, air: q.cues ? 1 : 0, near: q.cues ? 1 : 0, seed: q.seed };
}

function render(inputs: Float32Array[], q: BinauralParams, az: number, el: number, dist: number): { l: Float32Array; r: Float32Array } {
  const n = inputs[0]!.length;
  const reach = engine.binauralReach(FS, q);
  const bufs = inputs.map((x) => {
    const b = engine.alloc(n);
    engine.write(b, x);
    return b;
  });
  const ol = engine.alloc(n + reach);
  const or = engine.alloc(n + reach);
  try {
    engine.binauralRender(bufs, FS, q, [{ at: 0, az, el, dist }], ol, or);
    return { l: engine.read(ol), r: engine.read(or) };
  } finally {
    for (const b of bufs) engine.free(b);
    engine.free(ol);
    engine.free(or);
  }
}

type Case = [name: string, q: BinauralParams, az: number, el: number, dist: number, stereo: boolean];

const CASES: Case[] = [
  ["the artifact's defaults, a mono channel 30° right", BINAURAL_DEFAULTS, 30, 0, 1.2, false],
  ["no room, every ear and head dial off its default, behind and up", { ...BINAURAL_DEFAULTS, room: 0, itd: 0.7, ild: 1.3, head: 1.1, pinna: 0.9, fb: 1.6, colour: 0.8 }, -110, 20, 1.2, false],
  ["a stereo channel 90° wide in a large live room, with the bass anchored", { ...BINAURAL_DEFAULTS, room: 0.5, roomSize: 0.8, spread: 90, anchor: 120, seed: 14 }, 60, -10, 1.2, true],
  ["the sphere head, front/back at zero, the frontal colour", { ...BINAURAL_DEFAULTS, sphere: true, room: 0.3, fb: 0, colour: 0 }, 150, 0, 1.2, false],
  ["the dials at their tops: time and level cues 1.5, the widest head, the largest pinna, front/back 2, diffuse", { ...BINAURAL_DEFAULTS, itd: 1.5, ild: 1.5, head: 1.25, pinna: 1.25, fb: 2, colour: 1, room: 1, roomSize: 0 }, -45, 45, 1.2, false],
  ["distance cues off, 3 m away (the artifact changes nothing with distance then, but the room)", { ...BINAURAL_DEFAULTS, cues: false }, 75, 5, 3, false],
];

describe("PAN+ renders what the owner's artifact renders", () => {
  for (const [name, q, az, el, dist, stereo] of CASES) {
    it(name, () => {
      const lead = 64;
      const trail = engine.binauralReach(FS, q) + 64 + 64;
      const xs = stereo ? [signal(7, lead, trail), signal(8, lead, trail)] : [signal(7, lead, trail)];
      const art = D.genBinaural({ fs: FS, p: artifactP(q, az, el, dist, stereo), src: stereo ? { L: xs[0]!, R: xs[1]! } : { x: xs[0]! }, set: q.sphere ? "sphere" : "kemar", setData: KEMAR_DATA });
      const ours = render(xs, q, az, el, dist);
      const n = xs[0]!.length;
      let peak = 0;
      let worst = 0;
      // The artifact's last 40 samples (its base delay) hold what its loop wraps round from
      // before the start: with the bass anchor, the zero-phase low-pass rings a little ahead of the
      // first sound, and the nearer ear's first samples come round to the loop's end. The song is
      // not a loop, so the render leaves them out.
      for (let i = 0; i < n - BASE; i++) {
        peak = Math.max(peak, Math.abs(art.L[i]!), Math.abs(art.R[i]!));
        worst = Math.max(worst, Math.abs(art.L[i]! - ours.l[i]!), Math.abs(art.R[i]! - ours.r[i]!));
      }
      // Past the input, only the ring-out the artifact's loop leaves out (here it is silence).
      let past = 0;
      for (let i = n; i < ours.l.length; i++) past = Math.max(past, Math.abs(ours.l[i]!), Math.abs(ours.r[i]!));
      console.log(`REPORT PAN+ parity, ${name}: peak ${peak.toFixed(3)}, largest difference ${(20 * Math.log10(worst / peak + 1e-30)).toFixed(1)} dB of the peak`);
      expect(peak).toBeGreaterThan(0.01);
      expect(worst).toBeLessThan(peak * 1e-6);
      expect(past).toBeLessThan(peak * 1e-6);
      // The interaural correlation the artifact reports for its render.
      const bl = engine.alloc(n);
      const br = engine.alloc(n);
      try {
        engine.write(bl, ours.l.subarray(0, n));
        engine.write(br, ours.r.subarray(0, n));
        expect(Math.abs(engine.iacc(bl, br, FS) - art.iacc)).toBeLessThan(1e-3);
      } finally {
        engine.free(bl);
        engine.free(br);
      }
    });
  }

  it("is the artifact's render times one gain away from 1.2 m, so distance keeps the level", () => {
    const q = BINAURAL_DEFAULTS;
    const lead = 64;
    const trail = engine.binauralReach(FS, q) + 128;
    const x = signal(9, lead, trail);
    for (const dist of [0.5, 3, 6]) {
      const art = D.genBinaural({ fs: FS, p: artifactP(q, 20, 0, dist, false), src: { x }, set: "kemar", setData: KEMAR_DATA });
      const near = D.genBinaural({ fs: FS, p: artifactP(q, 20, 0, 1.2, false), src: { x }, set: "kemar", setData: KEMAR_DATA });
      const ours = render([x], q, 20, 0, dist);
      // The one gain that best maps the artifact onto the render, and what is left.
      let num = 0;
      let den = 0;
      let eArt = 0;
      let eNear = 0;
      let eOurs = 0;
      for (let i = 0; i < x.length; i++) {
        num += art.L[i]! * ours.l[i]! + art.R[i]! * ours.r[i]!;
        den += art.L[i]! * art.L[i]! + art.R[i]! * art.R[i]!;
        eNear += near.L[i]! * near.L[i]! + near.R[i]! * near.R[i]!;
        eOurs += ours.l[i]! * ours.l[i]! + ours.r[i]! * ours.r[i]!;
      }
      eArt = den;
      const k = num / den;
      let peak = 0;
      let worst = 0;
      for (let i = 0; i < x.length; i++) {
        peak = Math.max(peak, Math.abs(ours.l[i]!), Math.abs(ours.r[i]!));
        worst = Math.max(worst, Math.abs(k * art.L[i]! - ours.l[i]!), Math.abs(k * art.R[i]! - ours.r[i]!));
      }
      const db = (e: number) => (10 * Math.log10(e / eNear)).toFixed(1);
      console.log(`REPORT PAN+ at ${dist} m: the artifact ${db(eArt)} dB against 1.2 m, the render ${db(eOurs)} dB (one gain of ${(20 * Math.log10(k)).toFixed(1)} dB; what is left ${(20 * Math.log10(worst / peak + 1e-30)).toFixed(1)} dB of the peak)`);
      expect(worst).toBeLessThan(peak * 1e-6);
      expect(Math.abs(10 * Math.log10(eOurs / eNear))).toBeLessThan(1.5);
    }
  });

  it("reads the artifact's ear curves, interaural delay and front/back difference for the window", () => {
    const freqs = engine.binauralMetaFreqs();
    const places: [BinauralParams, number, number, number][] = [
      [BINAURAL_DEFAULTS, 30, 0, 1.2],
      [{ ...BINAURAL_DEFAULTS, fb: 1.7, pinna: 1.1, ild: 0.6, colour: 0.9 }, -130, 25, 0.5],
      [{ ...BINAURAL_DEFAULTS, sphere: true }, 80, -20, 2],
    ];
    for (const [q, az, el, dist] of places) {
      const m = engine.binauralMeta(FS, q, { az, el, dist });
      const a = D.shapeMeta(D.getSet(q.sphere ? "sphere" : "kemar", KEMAR_DATA), artifactP(q, az, el, dist, false), az, el);
      expect(freqs[0]).toBeCloseTo(100, 3);
      expect(freqs[47]).toBeCloseTo(16_000, 0);
      expect(Math.abs(m.itdUs - a.itd)).toBeLessThan(0.01);
      expect(Math.abs(m.fbc - a.fbc)).toBeLessThan(1e-4);
      for (let i = 0; i < 48; i++) {
        expect(Math.abs(m.ild[i]! - a.ild[i]!)).toBeLessThan(1e-3);
        expect(Math.abs(m.col[i]! - a.col[i]!)).toBeLessThan(1e-3);
      }
    }
  });
});
