// Version 8: A arms every control that shapes the sound. A module parameter's lane moves the live
// module at each step of PARAM_STEP samples on the time line, the same in a whole render and in
// playback blocks.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addLane, addModule, addSource, addTrack, createProject, paramRef, parseProjectFile, placeClip, projectFile, setEqBands, setLanePoints, setModuleAutoGain, type Edit, type Project } from "@md/project";
import { LiveChains } from "./chains.ts";
import { renderMix, type SourceAudio } from "./mix.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});
const RATE = 48_000;
const N = RATE;
function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

function setup(): { p: Project; sources: Map<string, SourceAudio> } {
  let p = createProject(RATE);
  const s = addSource(p, { name: "Tone", fingerprint: "t", length: N as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Tone");
  p = ok(t);
  const track = t.ok ? t.id! : "";
  p = ok(placeClip(p, track, s.ok ? s.id! : "", 0));
  const e = addModule(p, track, "eq");
  p = ok(e);
  const eq = e.ok ? e.id! : "";
  p = ok(setEqBands(p, track, eq, [{ kind: "peaking", freq: 1_000, q: 1, gainDb: 0, on: true }]));
  const ag = setModuleAutoGain(p, track, eq, false);
  if (ag.ok) p = ag.project;
  // The gain of point 1 rides from 0 dB to +12 dB halfway.
  const a = addLane(p, track, paramRef(eq, "band.0.gainDb"));
  p = ok(a);
  p = ok(setLanePoints(p, track, a.ok ? a.id! : "", [{ at: 0 as never, db: 0 }, { at: (N / 2 - 1) as never, db: 0 }, { at: (N / 2) as never, db: 12 }]));
  const x = new Float32Array(N);
  for (let i = 0; i < N; i++) x[i] = 0.1 * engine.sine(i, 1_000, RATE);
  return { p, sources: new Map([[s.ok ? s.id! : "", { channels: [engine.load(x)] }]]) };
}
const rms = (x: Float32Array, a: number, b: number) => {
  let e = 0;
  for (let i = a; i < b; i++) e += x[i]! * x[i]!;
  return Math.sqrt(e / (b - a));
};

describe("module parameter lanes", () => {
  it("an EQ point's gain rides: +12 dB after the lane's step", () => {
    const { p, sources } = setup();
    const m = renderMix(engine, p, sources, 0, N);
    const before = rms(m.l, N / 8, N / 2 - 4096);
    const after = rms(m.l, N / 2 + 9600, N - 4096);
    expect(20 * Math.log10(after / before)).toBeGreaterThan(11);
    expect(20 * Math.log10(after / before)).toBeLessThan(13);
  });
  it("a whole render and playback in 128-sample blocks hear the same", () => {
    const { p, sources } = setup();
    const whole = renderMix(engine, p, sources, 0, N);
    const chains = new LiveChains(engine, RATE);
    const l = new Float32Array(N);
    for (let at = 0; at < N; at += 128) l.set(renderMix(engine, p, sources, at, Math.min(128, N - at), { chains }).l, at);
    chains.dispose();
    let worst = 0;
    for (let i = 0; i < N; i++) worst = Math.max(worst, Math.abs(l[i]! - whole.l[i]!));
    expect(worst).toBe(0);
  });
  it("a parameter lane saves and loads, and a rendered module refuses in words", () => {
    const { p } = setup();
    const back = parseProjectFile(JSON.stringify(projectFile("T", 1, "", 0, p)));
    if (!back.ok) throw new Error(back.reason);
    expect(back.value.project.tracks[0]!.lanes[0]).toMatchObject({ target: "param", param: "band.0.gainDb" });
    const r = addModule(p, p.tracks[0]!.id, "rider");
    if (r.ok) {
      const refused = addLane(r.project, p.tracks[0]!.id, paramRef(r.id!, "on"));
      expect(refused.ok).toBe(false);
      expect(refused.ok ? "" : refused.reason).toMatch(/renders in the background/);
    }
  });
});
