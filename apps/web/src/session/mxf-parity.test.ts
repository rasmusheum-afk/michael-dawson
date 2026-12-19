// The magic crossfade renders what the Clip Desk artifact renders (owner's notes, 2026-12-10:
// "MXF sounds like a regular cross-fade … I've added a file demonstrating the code for it"). The
// artifact's own analysis and render, unchanged in clip-desk-mxf.mjs, against the engine's, on the
// same two takes at 44.1 kHz (the artifact's only rate): the same detune, the same phase slide
// and the same samples, with every step on and with each one switched off.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { magicRead, planMagic, type MxfEar } from "@md/features";
import { addSource, addTrack, createProject, placeClip, type Edit, type MagicSteps, type Project } from "@md/project";
import * as clipDesk from "./clip-desk-mxf.mjs";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

const FS = clipDesk.FS;
const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};
const id = (e: Edit): string => {
  if (!e.ok || !e.id) throw new Error(e.ok ? "No id." : e.reason);
  return e.id;
};

/** A held chord with four partials per note, detuned by `cents`, started `ph` radians of 110 Hz
 *  late: one time offset for every partial, as a second take of the same chord has. */
function take(seconds: number, hz: readonly number[], cents: number, ph: number): Float32Array {
  const n = Math.round(seconds * FS);
  const x = new Float32Array(n);
  const k = 2 ** (cents / 1200);
  for (let i = 0; i < n; i++) {
    let v = 0;
    hz.forEach((f, j) => {
      for (let h = 1; h <= 4; h++) v += Math.sin((2 * Math.PI * f * h * k * i) / FS + j + (ph * f * h) / 110) / ((j + 1) * h * h);
    });
    x[i] = 0.25 * v;
  }
  return x;
}

/** Both renders of one join: takes A and B meet at 1.5 s; the area is 1.15 to 1.85 s. */
function both(hz: readonly number[], cents: number, steps: MagicSteps, capMs: number) {
  const xa = take(3, hz, 0, 0.3);
  const xb = take(3, hz, cents, 1.7);
  // The artifact: its own sources, clips in seconds, analysis, recipe and render.
  clipDesk.addSrc("a", "Take 1", xa);
  clipDesk.addSrc("b", "Take 2", xb);
  const tr = { clips: [{ id: 1, src: "a", s0: 0, len: 1.5, t: 0, gain: 1 }, { id: 2, src: "b", s0: 1.5, len: 1.5, t: 1.5, gain: 1 }] };
  const an = clipDesk.magicAnalyze(tr, 1.15, 1.85);
  if (!an.ok) throw new Error(an.why);
  const M = clipDesk.magicPrepare(an, { cap: capMs / 1000 });
  M.steps = { pitch: steps.pitch, phase: steps.phase, fade: steps.blend };
  const theirs = clipDesk.magicRender(M);
  // The app: a project with the same two clips, the plan from the engine's ear, the engine's render.
  let p = createProject(FS);
  const sa = addSource(p, { name: "Take 1", fingerprint: "a", length: xa.length as never, channels: 1 });
  p = ok(sa);
  const sb = addSource(p, { name: "Take 2", fingerprint: "b", length: xb.length as never, channels: 1 });
  p = ok(sb);
  const t = addTrack(p, "Keys");
  p = ok(t);
  const S = (s: number) => Math.round(s * FS);
  p = ok(placeClip(p, id(t), id(sa), 0, 0, S(1.5)));
  p = ok(placeClip(p, id(t), id(sb), S(1.5), S(1.5), S(1.5)));
  const ba = engine.load(xa);
  const bb = engine.load(xb);
  const ear: MxfEar = { analyze: (a, b) => engine.mxfAnalyze([ba], a.centre, [bb], b.centre, FS) };
  const plan = planMagic(p, { first: 0, last: 0, from: S(1.15), to: S(1.85) }, ear);
  if (!plan.ok) throw new Error(plan.reason);
  const r = { ...plan.recipe, steps, capMs };
  const rd = magicRead(FS, r);
  const out = engine.alloc(rd.n);
  try {
    const got = engine.mxfRender([ba], rd.aAt, [bb], rd.bAt, { detune: r.cents, cap: rd.cap, steps, join: rd.join, reference: r.reference, rate: FS, gainA: 1, gainB: 1 }, [out]);
    return { theirs, M, ours: engine.read(out), r, got, xa, xb, rd };
  } finally {
    for (const b of [out, ba, bb]) engine.free(b);
  }
}

/** The difference between the two renders against the artifact's own energy, in dB. */
function differenceDb(a: Float32Array, b: Float32Array): number {
  expect(a.length).toBe(b.length);
  let e = 0;
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    e += a[i]! * a[i]!;
    d += (a[i]! - b[i]!) ** 2;
  }
  return 10 * Math.log10(d / e + 1e-30);
}

const A_CHORD = [110, 165, 220, 277.18];
const ALL: MagicSteps = { pitch: true, phase: true, blend: true };

// The owner's MXF notes of 2026-12-18 replace the artifact's render: a lock region inside the
// area, half the offset on each take, the slide solved on the lead partial, the fade only in the
// lock region and a re-measure. The analysis still agrees with the artifact's; the render is held
// to the notes' acceptance tests instead of to the artifact's samples.
describe("Magic crossfade after the owner's MXF notes (2026-12-18)", () => {
  for (const [label, hz, cents] of [
    ["an A chord 16 cents sharp", A_CHORD, 16],
    ["an A chord 9 cents flat", A_CHORD, -9],
    ["a low E 25 cents sharp", [82.41], 25],
  ] as const) {
    it(`joins ${label}: offset recovered, edges kept, one pitch and phase in the lock region, a steady level`, () => {
      const { M, ours, r, got, xa, xb, rd } = both(hz, cents, ALL, 5);
      expect(r.note).toBe(M.note);
      // Offset recovery: within 0.5 cent.
      expect(Math.abs(r.cents - cents)).toBeLessThan(0.5);
      expect(got.locked).toBe(true);
      // Edges: the first sample is the former's own, the last the latter's own after the slide.
      expect(Math.abs(ours[0]! - xa[rd.aAt]!)).toBeLessThan(1e-4);
      expect(Math.abs(ours[rd.n - 1]! - xb[rd.bAt - 1 + got.shift]!)).toBeLessThan(3e-3);
      // Pitch and phase in the lock region.
      expect(Math.abs(got.residualCents)).toBeLessThanOrEqual(0.5);
      if (!got.hitCap) expect(Math.abs(got.phaseDeg)).toBeLessThanOrEqual(10);
      expect(Math.abs(got.shift)).toBeLessThanOrEqual(Math.round(0.005 * FS));
      // The lock region: 8 periods of the lead partial, at least 60 ms, inside the area.
      const len = got.l1 - got.l0;
      expect(len).toBeGreaterThanOrEqual(Math.round(0.06 * FS) - 1);
      expect(got.l0).toBeGreaterThan(0);
      expect(got.l1).toBeLessThan(rd.n);
      // Level: lowest to highest RMS through the fade, in windows of two periods.
      const w = Math.round((2 * FS) / r.reference);
      let lo = Infinity;
      let hi = 0;
      for (let i = Math.max(0, got.l0 - w); i + w <= Math.min(rd.n, got.l1 + w); i += Math.round(w / 8)) {
        let e = 0;
        for (let k = i; k < i + w; k++) e += ours[k]! ** 2;
        const v = Math.sqrt(e / w);
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
      // The notes' level target holds where the waves match; where a chord's notes would need a
      // slide past the cap, the lead stays in phase, the others partly cancel, and the card shows
      // the low match (docs/spec/gaps.md).
      if (got.coherence >= 0.9) expect(lo / hi).toBeGreaterThanOrEqual(0.85);
      else expect(lo / hi).toBeGreaterThanOrEqual(0.75);
      let pin = 0;
      for (const v of [...xa, ...xb]) pin = Math.max(pin, Math.abs(v));
      let pout = 0;
      for (const v of ours) pout = Math.max(pout, Math.abs(v));
      expect(pout).toBeLessThanOrEqual(pin * 1.001);
    });
  }

  it("with a small cap the slide stays within it and says it hit the cap; each step off still renders", () => {
    const capped = both(A_CHORD, 16, ALL, 0.5);
    expect(Math.abs(capped.got.shift)).toBeLessThanOrEqual(Math.round(0.0005 * FS));
    for (const steps of [{ ...ALL, pitch: false }, { ...ALL, phase: false }, { ...ALL, blend: false }]) {
      const { got } = both(A_CHORD, 16, steps, 5);
      expect(got.locked).toBe(true);
      if (!steps.phase) expect(got.shift).toBe(0);
    }
  });

  it("is not a plain crossfade: on detuned takes the pitch step changes the sound by far more than rounding", () => {
    const on = both(A_CHORD, 16, ALL, 5);
    const off = both(A_CHORD, 16, { ...ALL, pitch: false }, 5);
    expect(differenceDb(on.ours, off.ours)).toBeGreaterThan(-20);
  });
});
