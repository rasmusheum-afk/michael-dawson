// Version 8, the owner's list: "Sidechain in one gesture" (a Compressor keyed from another
// channel, p. 50) and the Volume shaper: a channel's level taken down each time another rises
// above a threshold, along an envelope, 10 ms early.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addModule, addSource, addTrack, createProject, parseProjectFile, placeClip, projectFile, setCompKey, setShaper, shaperShape, SHAPER_DEFAULTS, type Edit, type Project } from "@md/project";
import { keyedGains, keyedKey, shaperTriggers, shapeAt, SHAPER_LOOKAHEAD_MS } from "./keyed.ts";
import { renderMix, type SourceAudio } from "./mix.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});
const RATE = 48_000;
const N = 2 * RATE;
function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

/** A pad (a steady tone) and a kick (a 30 ms burst every half second). */
function setup(): { p: Project; pad: string; kick: string; sources: Map<string, SourceAudio> } {
  let p = createProject(RATE);
  const a = addSource(p, { name: "Pad", fingerprint: "pad", length: N as never, channels: 1 });
  p = ok(a);
  const b = addSource(p, { name: "Kick", fingerprint: "kick", length: N as never, channels: 1 });
  p = ok(b);
  const t1 = addTrack(p, "Pad");
  p = ok(t1);
  const t2 = addTrack(p, "Kick");
  p = ok(t2);
  const pad = t1.ok ? t1.id! : "";
  const kick = t2.ok ? t2.id! : "";
  p = ok(placeClip(p, pad, a.ok ? a.id! : "", 0));
  p = ok(placeClip(p, kick, b.ok ? b.id! : "", 0));
  const x = new Float32Array(N);
  const k = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    x[i] = 0.2 * engine.sine(i, 300, RATE);
    k[i] = i % (RATE / 2) < 0.03 * RATE ? 0.8 * engine.sine(i, 60, RATE) : 0;
  }
  return { p, pad, kick, sources: new Map([[a.ok ? a.id! : "", { channels: [engine.load(x)] }], [b.ok ? b.id! : "", { channels: [engine.load(k)] }]]) };
}

const rmsAt = (x: Float32Array, a: number, b: number) => {
  let e = 0;
  for (let i = a; i < b; i++) e += x[i]! * x[i]!;
  return Math.sqrt(e / (b - a));
};

describe("the Volume shaper", () => {
  it("its ADSR shape: down in Attack, back over Release", () => {
    const pts = shaperShape({ ...SHAPER_DEFAULTS, sources: [] });
    expect(shapeAt(pts, 0)).toBe(0);
    expect(shapeAt(pts, 5)).toBe(1);
    expect(shapeAt(pts, 105)).toBeCloseTo(0.5, 6);
    expect(shapeAt(pts, 205)).toBe(0);
  });

  it("triggers on each kick and takes the pad down 12 dB, 10 ms early, back by the next", () => {
    const { p: base, pad, kick, sources } = setup();
    const r = addModule(base, pad, "shaper");
    let p = ok(r);
    const id = r.ok ? r.id! : "";
    p = ok(setShaper(p, pad, id, { sources: [kick] }));
    const trig = shaperTriggers(engine, { from: 0, l: (() => { const z = new Float32Array(N); for (let i = 0; i < N; i++) z[i] = i % (RATE / 2) < 0.03 * RATE ? 0.8 * engine.sine(i, 60, RATE) : 0; return z; })(), r: null }, RATE, -24);
    expect(trig.length).toBe(4);
    expect(trig[1]).toBeGreaterThanOrEqual(500);
    expect(trig[1]).toBeLessThan(505);
    const g = keyedGains(engine, p, p.tracks.find((t) => t.id === pad)!, sources)!;
    expect(g.length).toBeGreaterThan(4);
    const deepest = Math.min(...g.map((q) => q.db));
    expect(deepest).toBeCloseTo(-12, 6);
    // Heard in the mix: the pad 5 ms after a kick is about 12 dB down, 400 ms after it is back.
    const solo = { ...p, tracks: p.tracks.map((t) => ({ ...t, mute: t.id === kick })) };
    const m = renderMix(engine, solo, sources, 0, N, { rides: new Map([[pad, g]]) });
    const hit = RATE / 2 + Math.round(0.005 * RATE);
    const down = rmsAt(m.l, hit, hit + 96);
    const back = rmsAt(m.l, RATE / 2 + Math.round(0.4 * RATE), RATE / 2 + Math.round(0.4 * RATE) + 960);
    expect(20 * Math.log10(down / back)).toBeLessThan(-10);
    // 10 ms of look-ahead: already on the way down before the kick.
    const early = g.find((q) => q.at >= RATE / 2 - Math.round((SHAPER_LOOKAHEAD_MS * RATE) / 1000) + 96 && q.at < RATE / 2);
    expect(early!.db).toBeLessThan(0);
  });

  it("a keyed Compressor ducks the pad under the kick; it and the shaper are saved and refused in words", () => {
    const { p: base, pad, kick, sources } = setup();
    const r = addModule(base, pad, "comp");
    let p = ok(r);
    const id = r.ok ? r.id! : "";
    expect(keyedKey(p, p.tracks.find((t) => t.id === pad)!, 1)).toBeNull();
    p = ok(setCompKey(p, pad, id, kick));
    const g = keyedGains(engine, p, p.tracks.find((t) => t.id === pad)!, sources)!;
    expect(Math.min(...g.map((q) => q.db))).toBeLessThan(-3);
    const self = setCompKey(p, pad, id, pad);
    expect(self.ok ? "" : self.reason).toBe("A channel cannot key its own Compressor: drag another channel onto it.");
    const s = addModule(p, pad, "shaper");
    p = ok(s);
    p = ok(setShaper(p, pad, s.ok ? s.id! : "", { sources: [kick], curve: [{ t: 0, v: 0 }, { t: 3, v: 1 }, { t: 150, v: 0 }] }));
    const back = parseProjectFile(JSON.stringify(projectFile("t", 1, "", 0, p)));
    if (!back.ok) throw new Error(back.reason);
    const mods = back.value.project.tracks.find((t) => t.id === pad)!.modules;
    expect(mods.find((m) => m.kind === "comp")).toMatchObject({ key: kick });
    expect(mods.find((m) => m.kind === "shaper")).toMatchObject({ sources: [kick], curve: [{ t: 0, v: 0 }, { t: 3, v: 1 }, { t: 150, v: 0 }] });
    const bad = setShaper(p, pad, s.ok ? s.id! : "", { depthDb: 60 });
    expect(bad.ok ? "" : bad.reason).toBe("Depth goes from 0 to 48 dB.");
  });
});
