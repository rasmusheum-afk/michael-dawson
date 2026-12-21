import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addEffect, addSource, addTrack, bowed, checkGainCurve, createProject, gainCurveAt, gainCurveLane, parseProjectFile, placeClip, projectFile, setGainCurve, setSat, type Edit, type GainPoint, type Project } from "@md/project";
import { clipFxKey, renderClipFx } from "./clipfx.ts";
import type { SourceAudio } from "./mix.ts";

// Clip gain in FX (owner's list for version 8): a line over the clip, flat to start, shaped
// with points and bowed segments, rendered into the clip.

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}
const pt = (at: number, db: number, bend?: number): GainPoint => (bend === undefined ? { at: at as GainPoint["at"], db } : { at: at as GainPoint["at"], db, bend });

function setup(rate: number) {
  let p = createProject(rate);
  const s = addSource(p, { name: "Vox", fingerprint: "v", length: (rate * 2) as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Vox");
  p = ok(t);
  const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", Math.round(rate * 0.25), 0, rate * 2);
  p = ok(c);
  const x = new Float32Array(rate * 2);
  for (let i = 0; i < x.length; i++) x[i] = 0.4 * engine.sine(i, 330, rate);
  const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(x)] }]]);
  return { p, clip: c.ok ? c.id! : "", sources };
}
const render = (p: Project, clip: string, sources: ReadonlyMap<string, SourceAudio>) => {
  const t = p.tracks[0]!;
  return renderClipFx(engine, p, t, t.clips.find((c) => c.id === clip)!, sources)![0]!;
};

describe("clip gain in FX", () => {
  it("a bowed segment keeps its ends and bows by the handle", () => {
    expect(bowed(0, 0.8)).toBe(0);
    expect(bowed(1, 0.8)).toBe(1);
    expect(bowed(0.5, 0)).toBe(0.5);
    expect(bowed(0.5, 1)).toBe(0.25);
    expect(bowed(0.5, -1)).toBe(0.75);
    const pts = [pt(0, 0, 1), pt(1000, -12)];
    expect(gainCurveAt(pts, 500)).toBe(-3);
    expect(gainCurveAt([], 7)).toBe(0);
    // A straight segment goes to the engine as its two points; a bowed one every 2 ms.
    expect(gainCurveLane([pt(0, 0), pt(48_000, -6)], 48_000)).toHaveLength(2);
    expect(gainCurveLane([pt(0, 0, 0.5), pt(48_000, -6)], 48_000)).toHaveLength(501);
  });

  it("refuses what cannot be kept, in plain words", () => {
    expect(checkGainCurve([pt(0, 13)])).toBe("Clip gain goes from -24 to +12 dB.");
    expect(checkGainCurve([pt(10, 0), pt(10, -3)])).toBe("Two gain points cannot share a moment: each sits after the one before.");
    expect(checkGainCurve([pt(0, 0, 2)])).toBe("A segment bows from −1 to 1.");
  });

  for (const rate of [44_100, 48_000]) {
    it(`at ${rate} Hz: flat is the dry clip, a point at −6 dB halves it, and the render follows the curve`, () => {
      const { p, clip, sources } = setup(rate);
      const a = addEffect(p, clip, "gaincurve");
      const q = ok(a);
      const id = a.ok ? a.id! : "";
      expect(q.tracks[0]!.clips[0]!.effects[0]).toEqual({ id, kind: "gaincurve", bypass: false, points: [] });
      // The dry clip through an identity effect.
      const s = addEffect(p, clip, "sat");
      const dry = render(ok(setSat(ok(s), clip, s.ok ? s.id! : "", { quality: "eco", mix: 0 })), clip, sources);
      const flat = render(q, clip, sources);
      expect(Array.from(flat)).toEqual(Array.from(dry));
      const start = Math.round(rate * 0.25);
      const half = ok(setGainCurve(q, clip, id, [pt(start, -6)]));
      const y = render(half, clip, sources);
      const i = rate;
      expect(y[i]! / dry[i]!).toBeCloseTo(10 ** (-6 / 20), 4);
      // A ramp from 0 to −12 dB over the clip: the end is quieter than the start.
      const ramp = ok(setGainCurve(q, clip, id, [pt(start, 0), pt(start + 2 * rate - 1, -12)]));
      const z = render(ramp, clip, sources);
      const peak = (b: Float32Array, from: number) => b.subarray(from, from + Math.round(rate / 50)).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      expect(peak(z, 0)).toBeGreaterThan(peak(z, 2 * rate - Math.round(rate / 50)) * 3);
      // A clip's points are samples of its recording (format 41): the line moves with the clip,
      // so moving it changes neither the cache's key nor the render (a bug scan of revision 8
      // found the line stayed on the timeline).
      const t = ramp.tracks[0]!;
      const k1 = clipFxKey(ramp, t, t.clips[0]!, 1);
      const moved = { ...ramp, tracks: [{ ...t, clips: [{ ...t.clips[0]!, start: (start + Math.round(rate / 10)) as never }] }] };
      expect(clipFxKey(moved, moved.tracks[0]!, moved.tracks[0]!.clips[0]!, 1)).toBe(k1);
      expect(Array.from(render(moved, clip, sources))).toEqual(Array.from(z));
      // Trimmed at its start, the clip keeps the line on the same audio: its sample at source
      // time 1 s is as loud as before.
      const cut = Math.round(rate / 2);
      const trimmed = { ...ramp, tracks: [{ ...t, clips: [{ ...t.clips[0]!, start: (start + cut) as never, sourceStart: cut as never, length: (2 * rate - cut) as never }] }] };
      const zt = render(trimmed, clip, sources);
      expect(zt[rate - cut]!).toBeCloseTo(z[rate]!, 6);
    });
  }

  it("a set's line stays on the timeline across its clips: where its clips sit is in the key", async () => {
    const { makeSet } = await import("@md/project");
    const { p: p0, clip } = setup(48_000);
    const t0 = p0.tracks[0]!;
    const second = placeClip(p0, t0.id, t0.clips[0]!.source, 3 * 48_000, 0, 48_000);
    const p = ok(second);
    const set = makeSet(p, [clip, second.ok ? second.id! : ""], 2);
    const q0 = ok(set);
    const sid = q0.sets[0]!.id;
    const a = addEffect(q0, sid, "gaincurve");
    const q = ok(setGainCurve(ok(a), sid, a.ok ? a.id! : "", [pt(12_000, 0), pt(60_000, -12)]));
    const t = q.tracks[0]!;
    const k1 = clipFxKey(q, t, t.clips[0]!, 1);
    const moved = { ...q, tracks: [{ ...t, clips: [{ ...t.clips[0]!, start: (t.clips[0]!.start + 4800) as never }] }] };
    expect(clipFxKey(moved, moved.tracks[0]!, moved.tracks[0]!.clips[0]!, 1)).not.toBe(k1);
  });

  it("a project from format 40 brings a clip's line onto its recording and sounds as it did", () => {
    const { p, clip, sources } = setup(48_000);
    const start = 12_000;
    const a = addEffect(p, clip, "gaincurve");
    const id = a.ok ? a.id! : "";
    // Format 40 held timeline samples: a ramp from 0.5 s to 1.5 s on the timeline.
    const v41 = ok(setGainCurve(ok(a), clip, id, [pt(24_000 - start, 0), pt(72_000 - start, -12, 0.4)]));
    const file = JSON.parse(JSON.stringify(projectFile("x", 1, "", 0, v41))) as { project: { format: number; tracks: { clips: { effects: { points: { at: number }[] }[] }[] }[] } };
    file.project.format = 40;
    for (const x of file.project.tracks[0]!.clips[0]!.effects[0]!.points) x.at += start;
    const back = parseProjectFile(JSON.stringify(file));
    if (!back.ok) throw new Error(back.reason);
    const q = back.value.project;
    expect(q.format).toBe(41);
    expect(q.tracks[0]!.clips[0]!.effects[0]).toEqual(v41.tracks[0]!.clips[0]!.effects[0]);
    expect(Array.from(render(q, clip, sources))).toEqual(Array.from(render(v41, clip, sources)));
    // A point left before the recording's start (a clip moved in revision 8) becomes the line's
    // level at the recording's first sample, so what is heard does not change.
    file.project.tracks[0]!.clips[0]!.effects[0]!.points[0]!.at = 0;
    file.project.tracks[0]!.clips[0]!.effects[0]!.points[1]!.at = 36_000;
    const early = parseProjectFile(JSON.stringify(file));
    if (!early.ok) throw new Error(early.reason);
    const pts = (early.value.project.tracks[0]!.clips[0]!.effects[0] as { points: readonly GainPoint[] }).points;
    expect(pts[0]!.at).toBe(0);
    expect(pts[0]!.db).toBeCloseTo(gainCurveAt([pt(-start, 0), pt(36_000 - start, -12, 0.4)], 0), 1);
    expect(pts[1]!.at).toBe(36_000 - start);
  });

  it("the curve is kept in the project file", () => {
    const { p, clip } = setup(48_000);
    const a = addEffect(p, clip, "gaincurve");
    const q = ok(setGainCurve(ok(a), clip, a.ok ? a.id! : "", [pt(12_000, -3), pt(30_000, 2, 0.4)]));
    const back = parseProjectFile(JSON.stringify(projectFile("x", 1, "", 0, q)));
    if (!back.ok) throw new Error(back.reason);
    expect(back.ok && back.value.project.tracks[0]!.clips[0]!.effects[0]).toEqual(q.tracks[0]!.clips[0]!.effects[0]);
  });
});
