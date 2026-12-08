// Normalize (draft p. 34): L reaches −23 LUFS, ⇧L −3 dBFS peak, by clip gain only, one step.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addSource, addTrack, applyNormalize, createProject, makeSet, normalizeChange, normalizeUnits, placeClip, type Edit, type Project } from "@md/project";
import { measureUnit } from "./normalize.ts";
import type { SourceAudio } from "./mix.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});
const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};

function tone(rate: number, amp: number): Float32Array {
  const a = new Float32Array(rate * 3);
  for (let i = 0; i < a.length; i++) a[i] = amp * engine.sine(i, 440, rate);
  return a;
}

function setup(rate: number) {
  let p = createProject(rate);
  const sources = new Map<string, SourceAudio>();
  const ids: string[] = [];
  [0.05, 0.4].forEach((amp, k) => {
    const s = addSource(p, { name: `T${k}`, fingerprint: `f${k}`, length: (rate * 3) as never, channels: 1 });
    p = ok(s);
    sources.set(s.ok ? s.id! : "", { channels: [engine.load(tone(rate, amp))] });
    const t = addTrack(p, `T${k}`);
    p = ok(t);
    const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0);
    p = ok(c);
    ids.push(c.ok ? c.id! : "");
  });
  return { p, sources, ids };
}

describe.each([44_100, 48_000])("Normalize at %i Hz", (rate) => {
  it("L brings each selected clip to −23 LUFS within 0.05 dB, by gain only", () => {
    const { p, sources, ids } = setup(rate);
    const units = normalizeUnits(p, { selectedClips: ids, selectedTrack: null, area: null, tier: 1 }, false);
    if (typeof units === "string") throw new Error(units);
    expect(units).toHaveLength(2);
    const changes = units.map((u) => ({ ids: u.ids, changeDb: normalizeChange(measureUnit(engine, p, sources, u, "loudness"), -23)! }));
    const q = ok(applyNormalize(p, changes));
    for (const u of units) expect(measureUnit(engine, q, sources, u, "loudness")).toBeCloseTo(-23, 1);
    // Only gain changed.
    expect(q.tracks.map((t) => t.clips.map((c) => ({ ...c, gain: 1 })))).toEqual(p.tracks.map((t) => t.clips.map((c) => ({ ...c, gain: 1 }))));
    // Again: Already there, no step.
    const again = units.map((u) => ({ ids: u.ids, changeDb: normalizeChange(measureUnit(engine, q, sources, u, "loudness"), -23)! }));
    expect(applyNormalize(q, again)).toEqual({ ok: false, reason: "Already there." });
  });
  it("⇧L brings the peak to −3 dBFS; a set is one unit and keeps its balance", () => {
    const { p: p0, sources, ids } = setup(rate);
    const m = makeSet(p0, ids, 2);
    const p = ok(m);
    const units = normalizeUnits(p, { selectedClips: ids, selectedTrack: null, area: null, tier: 2 }, false);
    if (typeof units === "string") throw new Error(units);
    expect(units).toHaveLength(1);
    const u = units[0]!;
    // The set's two channels are summed: in phase, 0.05 + 0.4 = 0.45 at the peak.
    const peak = measureUnit(engine, p, sources, u, "peak");
    expect(peak).toBeCloseTo(20 * Math.log10(0.45), 2);
    const q = ok(applyNormalize(p, [{ ids: u.ids, changeDb: normalizeChange(peak, -3)! }]));
    const g = q.tracks.map((t) => t.clips[0]!.gain);
    expect(measureUnit(engine, q, sources, u, "peak")).toBeCloseTo(-3, 3);
    expect(g[0]).toBeCloseTo(g[1]!, 12);
  });
});
