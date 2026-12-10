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

/** A held chord with four partials per note, detuned by `cents`, starting at phase `ph`. */
function take(seconds: number, hz: readonly number[], cents: number, ph: number): Float32Array {
  const n = Math.round(seconds * FS);
  const x = new Float32Array(n);
  const k = 2 ** (cents / 1200);
  for (let i = 0; i < n; i++) {
    let v = 0;
    hz.forEach((f, j) => {
      for (let h = 1; h <= 4; h++) v += Math.sin((2 * Math.PI * f * h * k * i) / FS + j + ph * h) / ((j + 1) * h * h);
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
    const got = engine.mxfRender([ba], rd.aAt, [bb], rd.bAt, { detune: r.cents, cap: rd.cap, steps, join: rd.join, gainA: 1, gainB: 1 }, [out]);
    return { theirs, M, ours: engine.read(out), r, got };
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

describe("Magic crossfade against the Clip Desk artifact (owner's notes, 2026-12-10)", () => {
  for (const [label, hz, cents] of [
    ["an A chord 16 cents sharp", A_CHORD, 16],
    ["an A chord 9 cents flat", A_CHORD, -9],
    ["a low E 25 cents sharp", [82.41], 25],
  ] as const) {
    it(`renders ${label} as the artifact does: the same detune, slide and samples`, () => {
      const { theirs, M, ours, r, got } = both(hz, cents, ALL, 5);
      expect(r.note).toBe(M.note);
      expect(Math.abs(r.cents - M.delta)).toBeLessThan(0.01);
      expect(got.shift).toBe(Math.round(theirs.delta * FS));
      expect(Math.abs(got.coherence - theirs.coherence)).toBeLessThan(1e-4);
      expect(differenceDb(theirs.x, ours)).toBeLessThan(-120);
    });
  }

  it("matches the artifact with each step switched off, and where the phase slide hits a small cap", () => {
    for (const steps of [{ ...ALL, pitch: false }, { ...ALL, phase: false }, { ...ALL, blend: false }]) {
      const { theirs, ours, got } = both(A_CHORD, 16, steps, 5);
      expect(got.shift).toBe(Math.round(theirs.delta * FS));
      expect(differenceDb(theirs.x, ours)).toBeLessThan(-120);
    }
    const capped = both(A_CHORD, 16, ALL, 0.5);
    expect(capped.theirs.capped).toBe(true);
    expect(Math.abs(capped.got.shift)).toBe(Math.round(0.0005 * FS));
    expect(differenceDb(capped.theirs.x, capped.ours)).toBeLessThan(-120);
  });

  it("is not a plain crossfade: on detuned takes the pitch step changes the sound by far more than rounding", () => {
    const on = both(A_CHORD, 16, ALL, 5);
    const off = both(A_CHORD, 16, { ...ALL, pitch: false }, 5);
    // About −9 dB here: the glide reshapes the overlap's whole waveform.
    expect(differenceDb(on.ours, off.ours)).toBeGreaterThan(-20);
  });
});
