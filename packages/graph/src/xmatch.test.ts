// Version 8, the owner's list: "Loudness-matched X everywhere. X compares at equal short-term
// loudness … and shows the offset it applied." The original side is brought to the processed
// sound's loudness over the 3 s from where X is pressed; the master chain's over the whole song.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addMasterModule, addModule, addSource, addTrack, createProject, placeClip, setEqBands, setModuleAutoGain, setMasterEq, type Edit, type Project } from "@md/project";
import { renderXPair, xMatchDb } from "./compview.ts";
import { applyMasterChain } from "./master.ts";
import type { SourceAudio } from "./mix.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});
const RATE = 48_000;
const N = 4 * RATE;
function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

describe("loudness-matched X", () => {
  it("a module's original is matched to its processed sound, +6 dB for an EQ point at +6 dB", () => {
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
    p = ok(setEqBands(p, track, eq, [{ kind: "peaking", freq: 1_000, q: 1, gainDb: 6, on: true }]));
    const ag = setModuleAutoGain(p, track, eq, false);
    if (ag.ok) p = ag.project;
    const x = new Float32Array(N);
    for (let i = 0; i < N; i++) x[i] = 0.1 * engine.sine(i, 1_000, RATE);
    const sources: Map<string, SourceAudio> = new Map([[s.ok ? s.id! : "", { channels: [engine.load(x)] }]]);
    const pair = renderXPair(engine, p, p.tracks[0]!, [eq], sources)!;
    const db = xMatchDb(engine, pair, RATE, RATE / 2)!;
    expect(db).toBeGreaterThan(5.5);
    expect(db).toBeLessThan(6.5);
    // Silence after the song: the whole song is read instead.
    expect(xMatchDb(engine, pair, RATE, 10 * RATE)).toBeCloseTo(db, 0);
  });

  it("the master chain's original is matched to the master render", () => {
    let p = createProject(RATE);
    const a = addMasterModule(p, "meq");
    p = ok(a);
    const id = a.ok ? a.id! : "";
    const meq = setMasterEq(p, id, { linear: { match: false }, bands: [{ kind: "peaking", freq: 1_000, q: 1, gainDb: 4, on: true, acts: "both", dynamic: null }] });
    if (meq.ok) p = meq.project;
    const l = new Float32Array(N);
    for (let i = 0; i < N; i++) l[i] = 0.1 * engine.sine(i, 1_000, RATE);
    const out = applyMasterChain(engine, p, l, l.slice());
    expect(out.matchDb).toBeDefined();
    expect(meq.ok).toBe(true);
    expect(out.matchDb!).toBeGreaterThan(2);
    expect(out.matchDb!).toBeLessThan(6);
    expect(out.matchK).toBeCloseTo(engine.dbToGain(out.matchDb!), 6);
  });
});
