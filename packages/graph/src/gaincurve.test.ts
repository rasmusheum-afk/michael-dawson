import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addEffect, addSource, addTrack, bowed, checkGainCurve, createProject, cutClip, fxGroupOf, gainCurveAt, gainCurveLane, makeSet, moveClips, parseProjectFile, placeClip, projectFile, setGainCurve, setSat, type Edit, type GainPoint, type Project } from "@md/project";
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

  it("a project from format 40 brings a clip's line onto its recording and sounds as it did, to the sample", () => {
    const rate = 48_000;
    const { p, clip, sources } = setup(rate);
    const start = 12_000;
    const a = addEffect(p, clip, "gaincurve");
    const id = a.ok ? a.id! : "";
    // Format 40 held timeline samples. The first point sits before the recording starts (a move in
    // revision 8 leaves one there) and bows the segment into it; the next bows the other way.
    const timeline = [pt(0, -6, 0.6), pt(36_000, -12, -0.8), pt(72_000, 0)];
    const file = JSON.parse(JSON.stringify(projectFile("x", 1, "", 0, ok(setGainCurve(ok(a), clip, id, timeline))))) as { project: { format: number } };
    file.project.format = 40;
    const back = parseProjectFile(JSON.stringify(file));
    if (!back.ok) throw new Error(back.reason);
    const q = back.value.project;
    expect(q.format).toBe(41);
    const m = q.tracks[0]!.clips[0]!.effects[0] as { points: readonly GainPoint[] };
    // Each point shifted by where the recording starts; the one before it is kept there.
    expect(m.points).toEqual(timeline.map((x) => ({ ...x, at: x.at - start })));
    // Heard as revision 8 heard it: the dry clip with the line applied on the timeline.
    const s = addEffect(p, clip, "sat");
    const dry = engine.load(render(ok(setSat(ok(s), clip, s.ok ? s.id! : "", { quality: "eco", mix: 0 })), clip, sources));
    engine.gainLane(dry, null, start, gainCurveLane(timeline, rate));
    const was = Array.from(engine.read(dry));
    engine.free(dry);
    expect(Array.from(render(q, clip, sources))).toEqual(was);
    // The point before the recording's start keeps through a save and open.
    const again = parseProjectFile(JSON.stringify(projectFile("x", 1, "", 0, q)));
    if (!again.ok) throw new Error(again.reason);
    expect(again.value.project.tracks[0]!.clips[0]!.effects[0]).toEqual(m);
  });

  it("pieces of one cut clip render as one stretch while their lines meet on the timeline, and on their own once moved apart", () => {
    const rate = 48_000;
    const { p: p0, clip: A, sources } = setup(rate);
    const g = addEffect(p0, A, "gaincurve");
    let p = ok(setGainCurve(ok(g), A, g.ok ? g.id! : "", [pt(0, 0), pt(95_999, -12)]));
    const cut = cutClip(p, A, 60_000);
    p = ok(cut);
    const A2 = cut.ok ? cut.id! : "";
    // A set over both pieces, with an effect that changes nothing, runs them as one stretch.
    p = ok(makeSet(p, [A, A2], 2));
    const sid = p.sets[0]!.id;
    const sat = addEffect(p, sid, "sat");
    p = ok(setSat(ok(sat), sid, sat.ok ? sat.id! : "", { quality: "eco", mix: 0 }));
    expect(fxGroupOf(p, p.tracks[0]!, A2)?.ids).toEqual([A, A2]);
    // The second piece moved 0.5 s later takes its line along: the two lines no longer meet, so
    // each piece renders on its own, and the moved one sounds exactly as it did before the move
    // (the engine review of this fix found it rendered on the first piece's line, 3 dB off).
    const moved = ok(moveClips(p, [A2], 24_000, 0));
    const t = moved.tracks[0]!;
    expect(fxGroupOf(moved, t, A2)).toBeNull();
    const alone = { ...p, sets: [] };
    const ta = alone.tracks[0]!;
    const before = renderClipFx(engine, alone, ta, ta.clips.find((c) => c.id === A2)!, sources)![0]!;
    const after = renderClipFx(engine, moved, t, t.clips.find((c) => c.id === A2)!, sources)![0]!;
    // Moved away, the piece no longer meets the first at the cut, so it fades in over 10 ms: from
    // there on every sample is as it was.
    const fade = Math.round(rate / 100);
    expect(Array.from(after.subarray(fade))).toEqual(Array.from(before.subarray(fade)));
  });

  it("pieces that ran as one stretch in format 40 still do, and sound as they did", () => {
    const rate = 48_000;
    const { p: p0, clip: A, sources } = setup(rate);
    const g = addEffect(p0, A, "gaincurve");
    let p = ok(setGainCurve(ok(g), A, g.ok ? g.id! : "", [pt(0, 0), pt(95_999, -12)]));
    const cut = cutClip(p, A, 60_000);
    p = ok(cut);
    const A2 = cut.ok ? cut.id! : "";
    p = ok(makeSet(p, [A, A2], 2));
    const sid = p.sets[0]!.id;
    const sat = addEffect(p, sid, "sat");
    p = ok(setSat(ok(sat), sid, sat.ok ? sat.id! : "", { quality: "eco", mix: 0 }));
    p = ok(moveClips(p, [A2], 24_000, 0));
    // Revision 8 kept both pieces' points on the timeline where the line was drawn, so a piece
    // moved away played the other's line, and the two ran as one stretch.
    const timeline = [pt(12_000, 0), pt(107_999, -12)];
    type F = { project: { format: number; tracks: { clips: { effects: { kind: string; points?: GainPoint[] }[] }[] }[] } };
    const file = JSON.parse(JSON.stringify(projectFile("x", 1, "", 0, p))) as F;
    file.project.format = 40;
    for (const c of file.project.tracks[0]!.clips) for (const m of c.effects) if (m.kind === "gaincurve") m.points = timeline;
    const back = parseProjectFile(JSON.stringify(file));
    if (!back.ok) throw new Error(back.reason);
    const q = back.value.project;
    const tq = q.tracks[0]!;
    expect(fxGroupOf(q, tq, A2)).toEqual({ leader: A, ids: [A, A2] });
    // The stretch with the line applied on the timeline, as revision 8 rendered it.
    for (const c of file.project.tracks[0]!.clips) c.effects = c.effects.filter((m) => m.kind !== "gaincurve");
    const plain = parseProjectFile(JSON.stringify(file));
    if (!plain.ok) throw new Error(plain.reason);
    const pp = plain.value.project;
    const dry = engine.load(renderClipFx(engine, pp, pp.tracks[0]!, pp.tracks[0]!.clips.find((c) => c.id === A)!, sources)![0]!);
    engine.gainLane(dry, null, 12_000, gainCurveLane(timeline, rate));
    const was = Array.from(engine.read(dry));
    engine.free(dry);
    expect(Array.from(renderClipFx(engine, q, tq, tq.clips.find((c) => c.id === A)!, sources)![0]!)).toEqual(was);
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
