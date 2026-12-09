// Saturation on a clip matched to the clip's own loudness (design chat pp. 24–25, owner: any
// setting gives the same short-term LUFS; Output stays a trim after the match; a whole-clip
// option keeps the original's dynamics).
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addEffect, addSource, addTrack, createProject, parseProject, placeClip, setSat, type Edit, type Project, type SatModule } from "@md/project";
import { renderClipFx } from "./clipfx.ts";
import type { SourceAudio } from "./mix.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

const RATE = 48_000;
const LEN = RATE * 8;

/** A 220 Hz guitar-like tone that steps up 12 dB after 4 s, on a clip with Saturation. */
function setup(patch: Partial<SatModule>) {
  let p = createProject(RATE);
  const s = addSource(p, { name: "Gtr", fingerprint: "g", length: LEN as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Gtr");
  p = ok(t);
  const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0, 0, LEN);
  p = ok(c);
  const clip = c.ok ? c.id! : "";
  const a = addEffect(p, clip, "sat");
  const id = a.ok ? a.id! : "";
  p = ok(setSat(ok(a), clip, id, patch));
  const x = new Float32Array(LEN);
  for (let i = 0; i < LEN; i++) x[i] = (i < LEN / 2 ? 0.05 : 0.2) * engine.sine(i, 220, RATE);
  const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(x)] }]]);
  const track = p.tracks[0]!;
  const out = renderClipFx(engine, p, track, track.clips[0]!, sources)![0]!;
  return { p, x, out };
}

/** Short-term loudness at a block (100 ms), and the integrated loudness. */
function loud(x: Float32Array) {
  const b = engine.load(x);
  try {
    return engine.integratedLoudness(b, null, RATE);
  } finally {
    engine.free(b);
  }
}
function loud384(x: Float32Array) {
  const b = engine.load(x);
  try {
    return engine.integratedLoudness(b, null, 384_000);
  } finally {
    engine.free(b);
  }
}
const window3s = (x: Float32Array, atS: number) => loud(x.slice(Math.round((atS - 1.5) * RATE), Math.round((atS + 1.5) * RATE)));

describe("Saturation matched to the clip's loudness", () => {
  it("a new Saturation matches each 3 s window, whatever Amount, Color, Balance and Mix", () => {
    for (const patch of [{ amount: 80 }, { amount: 100, color: 80, balance: 1 }, { amount: 60, mix: 0.5, hardness: 1 }]) {
      const { p, x, out } = setup(patch);
      expect((p.tracks[0]!.clips[0]!.effects[0] as SatModule).match).toBe("short-term");
      for (const at of [1.8, 6.2]) expect(Math.abs(window3s(out, at) - window3s(x, at))).toBeLessThan(0.3);
    }
  });

  it("Output is a trim after the match: +3 dB is 3 LU louder than matched", () => {
    const a = setup({ amount: 80 }).out;
    const b = setup({ amount: 80, outDb: 3 }).out;
    expect(loud(b) - loud(a)).toBeCloseTo(3, 1);
  });

  it("the whole clip as one gain matches the integrated loudness and keeps the step", () => {
    const { x, out } = setup({ amount: 80, match: "whole" });
    expect(Math.abs(loud(out) - loud(x))).toBeLessThan(0.1);
    // The shaper squashes the 12 dB step; one gain keeps what the shaper left of it, unlike the
    // short-term match, which restores the step.
    const short = setup({ amount: 80 }).out;
    const step = (y: Float32Array) => window3s(y, 6.2) - window3s(y, 1.8);
    expect(step(x)).toBeGreaterThan(11);
    expect(step(out)).toBeLessThan(step(short) - 2);
  });

  it("auto-gain off, or a Saturation from an older project, is not matched", () => {
    const off = setup({ amount: 80, autoGain: false });
    expect(loud(off.out) - loud(off.x)).toBeGreaterThan(3);
    const { p } = setup({ amount: 80 });
    const old = JSON.parse(JSON.stringify(p));
    old.format = 17;
    delete old.tracks[0].clips[0].effects[0].match;
    const back = parseProject(old);
    expect(back.ok && (back.value.tracks[0]!.clips[0]!.effects[0] as SatModule).match).toBeUndefined();
    const bad = JSON.parse(JSON.stringify(p));
    bad.tracks[0].clips[0].effects[0].match = "momentary";
    expect(parseProject(bad).ok).toBe(false);
  });

  it("refuses the same buffer as input and output, and works at 384 kHz", () => {
    const x = engine.load(new Float32Array(48_000).map((_, i) => 0.1 * engine.sine(i, 300, 384_000)));
    const y = engine.load(new Float32Array(48_000).map((_, i) => 0.3 * engine.sine(i, 300, 384_000)));
    expect(() => engine.loudMatch(x, null, x, null, 384_000, "short-term")).toThrow();
    engine.loudMatch(x, null, y, null, 384_000, "whole");
    expect(Math.abs(loud384(engine.read(y)) - loud384(engine.read(x)))).toBeLessThan(0.1);
    engine.free(x);
    engine.free(y);
  });

  it("renders the same bits twice", () => {
    const a = setup({ amount: 70, color: -40 }).out;
    const b = setup({ amount: 70, color: -40 }).out;
    expect(engine.hash(a)).toBe(engine.hash(b));
  });
});
