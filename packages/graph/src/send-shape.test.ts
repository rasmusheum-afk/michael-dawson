// Version 8, the owner's list: "The send … allow[s] the user to send pre- or post-fader … to
// different Aux-channels. It opens up a window … including high-passing, low-passing, gain, and
// it will send … either as mono, or as stereo; if sent as stereo, the user will be able to select
// mid-side balance, and left-right balance."
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addAux, addSource, addTrack, createProject, parseProjectFile, placeClip, projectFile, setSend, setSendShape, type Edit, type Project } from "@md/project";
import { renderAux } from "./aux.ts";
import type { SourceAudio } from "./mix.ts";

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
const rms = (x: Float32Array, a = N / 4, b = (3 * N) / 4) => {
  let e = 0;
  for (let i = a; i < b; i++) e += x[i]! * x[i]!;
  return Math.sqrt(e / (b - a));
};

function setup(hz: number, stereo = false): { p: Project; track: string; aux: string; sources: Map<string, SourceAudio> } {
  let p = createProject(RATE);
  const s = addSource(p, { name: "Tone", fingerprint: "t", length: N as never, channels: stereo ? 2 : 1 });
  p = ok(s);
  const t = addTrack(p, "Tone");
  p = ok(t);
  const track = t.ok ? t.id! : "";
  p = ok(placeClip(p, track, s.ok ? s.id! : "", 0));
  const a = addAux(p);
  p = ok(a);
  const aux = p.auxes[0]!.id;
  p = ok(setSend(p, track, aux, 0));
  const l = new Float32Array(N);
  const r = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    l[i] = 0.2 * engine.sine(i, hz, RATE);
    r[i] = 0.1 * engine.sine(i, hz * 1.5, RATE);
  }
  return { p, track, aux, sources: new Map([[s.ok ? s.id! : "", { channels: stereo ? [engine.load(l), engine.load(r)] : [engine.load(l)] }]]) };
}

describe("a send's own settings", () => {
  it("a high-pass at 1 kHz takes a 100 Hz tone out of the aux; a low-pass at 1 kHz leaves it", () => {
    const { p, track, aux, sources } = setup(100);
    const plain = rms(renderAux(engine, p, aux, sources).l);
    const hp = rms(renderAux(engine, ok(setSendShape(p, track, aux, { hpHz: 1000 })), aux, sources).l);
    const lp = rms(renderAux(engine, ok(setSendShape(p, track, aux, { lpHz: 1000 })), aux, sources).l);
    expect(20 * Math.log10(hp / plain)).toBeLessThan(-30);
    expect(Math.abs(20 * Math.log10(lp / plain))).toBeLessThan(0.5);
  });

  it("pre-fader ignores the fader, post-fader follows it", () => {
    const { p, track, aux, sources } = setup(440);
    const down = { ...p, tracks: p.tracks.map((t) => ({ ...t, gain: 0.5 })) };
    const pre = rms(renderAux(engine, down, aux, sources).l);
    const plain = rms(renderAux(engine, p, aux, sources).l);
    const post = rms(renderAux(engine, ok(setSendShape(down, track, aux, { post: true })), aux, sources).l);
    expect(pre).toBeCloseTo(plain, 6);
    expect(20 * Math.log10(post / plain)).toBeCloseTo(20 * Math.log10(0.5), 1);
  });

  it("mono sends both sides' mean to both; only the side and only the left do what they say", () => {
    const { p, track, aux, sources } = setup(440, true);
    const mono = renderAux(engine, ok(setSendShape(p, track, aux, { mono: true })), aux, sources);
    for (let i = 1000; i < 1100; i++) expect(mono.l[i]).toBe(mono.r[i]);
    const side = renderAux(engine, ok(setSendShape(p, track, aux, { ms: 1 })), aux, sources);
    for (let i = 1000; i < 1100; i++) expect(side.l[i]! + side.r[i]!).toBeCloseTo(0, 6);
    const left = renderAux(engine, ok(setSendShape(p, track, aux, { lr: -1 })), aux, sources);
    expect(rms(left.r)).toBe(0);
    expect(rms(left.l)).toBeGreaterThan(0.01);
  });

  it("is saved and read back, refused in words out of range, and changes nothing when refused", () => {
    const { p, track, aux } = setup(440);
    const q = ok(setSendShape(p, track, aux, { post: true, hpHz: 120, lpHz: 9000, ms: -0.4, lr: 0.25 }));
    const back = parseProjectFile(JSON.stringify(projectFile("t", 1, "", 0, q)));
    if (!back.ok) throw new Error(back.reason);
    expect(back.value.project.tracks[0]!.sends[0]).toEqual({ aux, db: 0, post: true, hpHz: 120, lpHz: 9000, ms: -0.4, lr: 0.25 });
    const bad = setSendShape(q, track, aux, { hpHz: 10_000 });
    expect(bad.ok ? "" : bad.reason).toBe("A send's high-pass goes from 20 Hz to 2 kHz.");
    const cross = setSendShape(q, track, aux, { hpHz: 1500, lpHz: 1000 });
    expect(cross.ok ? "" : cross.reason).toBe("A send's high-pass sits below its low-pass.");
  });
});
