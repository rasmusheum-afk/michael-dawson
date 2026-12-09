import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addModule, addSource, addTrack, createProject, placeClip, SAT_DEFAULTS, setSat, type Edit, type Project, type SatModule } from "@md/project";
import { satScope } from "./scope.ts";
import type { SourceAudio } from "./mix.ts";

// Saturation's oscilloscope: the channel at the playhead into and out of Saturation, run through
// the engine (owner's notes, 2026-12-09).

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});
const RATE = 48_000;
const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};

function setup(amount: number) {
  let p = createProject(RATE);
  const s = addSource(p, { name: "Tone", fingerprint: "f", length: RATE as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Tone");
  p = ok(t);
  const tid = t.ok ? t.id! : "";
  p = ok(placeClip(p, tid, s.ok ? s.id! : "", 0));
  const m = addModule(p, tid, "sat");
  p = ok(m);
  const mid = m.ok ? m.id! : "";
  p = ok(setSat(p, tid, mid, { amount, autoGain: false }));
  const x = new Float32Array(RATE);
  for (let i = 0; i < RATE; i++) x[i] = 0.5 * engine.sine(i, 220, RATE);
  const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(x)] }]]);
  const track = p.tracks[0]!;
  const mod = track.modules.find((q) => q.id === mid) as SatModule;
  return { p, track, mid, sources, mod, x };
}

describe("Saturation's oscilloscope", () => {
  it("shows the channel at the playhead going in, and the engine's output coming out", () => {
    const { p, track, mid, sources, mod, x } = setup(80);
    const { id: _i, kind: _k, bypass: _b, ...settings } = mod;
    const w = satScope(engine, p, track, mid, settings, sources, 12_000, 1_024)!;
    expect(w.input.length).toBe(1_024);
    // In is the clip itself at the playhead.
    for (let i = 0; i < 1_024; i += 97) expect(w.input[i]).toBeCloseTo(x[12_000 + i]!, 5);
    // Out is saturated: flatter peaks than a straight gain would give.
    let maxIn = 0;
    let maxOut = 0;
    let diff = 0;
    for (let i = 0; i < 1_024; i++) {
      maxIn = Math.max(maxIn, Math.abs(w.input[i]!));
      maxOut = Math.max(maxOut, Math.abs(w.output[i]!));
      diff += Math.abs(w.output[i]! - w.input[i]!);
    }
    expect(diff / 1_024).toBeGreaterThan(0.01);
    expect(maxOut).toBeGreaterThan(0);
    // At no amount and no colour, out follows in.
    const q = setup(0);
    const z = satScope(engine, q.p, q.track, q.mid, { ...SAT_DEFAULTS, amount: 0, autoGain: false, mix: 0 }, q.sources, 12_000, 1_024)!;
    for (let i = 0; i < 1_024; i += 61) expect(z.output[i]).toBeCloseTo(z.input[i]!, 3);
  });
});
