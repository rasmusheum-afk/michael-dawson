import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addEffect, removeModule as removeEffect, setSat, addSource, addTrack, checkChorus, CHORUS_DEFAULTS, createProject, moveClip, parseProjectFile, placeClip, projectFile, setChorus, type Edit, type Project } from "@md/project";
import { clipFxKey, renderClipFx } from "./clipfx.ts";
import type { SourceAudio } from "./mix.ts";

// Chorus (docs/spec/modules/chorus.md): Mix 0 is a null, the tempo map moves a synced sweep,
// modulators run on timeline time, and every change is one step.

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

function setup(rate: number) {
  let p = createProject(rate);
  const s = addSource(p, { name: "Gtr", fingerprint: "g", length: (rate * 3) as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Gtr");
  p = ok(t);
  const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", Math.round(rate * 0.25), 0, rate);
  p = ok(c);
  const x = new Float32Array(rate * 3);
  for (let i = 0; i < x.length; i++) x[i] = 0.3 * engine.sine(i, 196, rate) + 0.2 * engine.sine(i, 523, rate);
  const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(x)] }]]);
  const clip = c.ok ? c.id! : "";
  const a = addEffect(p, clip, "chorus");
  return { p: ok(a), m: a.ok ? a.id! : "", clip, tid: t.ok ? t.id! : "", sources, x };
}

const cache = (p: Project, clip: string, sources: ReadonlyMap<string, SourceAudio>) => {
  const t = p.tracks[0]!;
  return renderClipFx(engine, p, t, t.clips.find((c) => c.id === clip)!, sources)!;
};

describe("Chorus on a clip", () => {
  for (const rate of [44_100, 48_000]) {
    it(`at ${rate} Hz: Mix 0 renders the clip exactly, in stereo, with a silent tail`, () => {
      const { p, m, clip, sources } = setup(rate);
      const q = ok(setChorus(p, clip, m, { mix: 0 }));
      const [l, r] = cache(q, clip, sources);
      // The clip as the channel resolves it (its fades included): a Saturation at Eco, Mix 0, is
      // the identity (sat.test.ts), so its cache is the clip alone.
      const plain = ok(addEffect(ok(removeEffect(q, clip, m)), clip, "sat"));
      const sid = plain.tracks[0]!.clips[0]!.effects[0]!.id;
      const dry = cache(ok(setSat(plain, clip, sid, { quality: "eco", mix: 0 })), clip, sources)[0]!;
      expect(l!.length).toBe(rate + engine.chorusTail(rate, CHORUS_DEFAULTS));
      expect(engine.chorusTail(rate, CHORUS_DEFAULTS)).toBe(Math.round(0.12 * rate));
      expect(Array.from(l!.subarray(0, rate))).toEqual(Array.from(dry));
      expect(Array.from(r!.subarray(0, rate))).toEqual(Array.from(dry));
      expect(l!.subarray(rate).every((v) => v === 0)).toBe(true);
    });
  }

  it("feedback rings on: the tail grows to hold the repeats", () => {
    const { p, m, clip, sources } = setup(48_000);
    const q = ok(setChorus(p, clip, m, { sweep: { feedback: 0.9, delayMs: 40, depthMs: 10 } }));
    const fx = q.tracks[0]!.clips[0]!.effects[0]! as typeof CHORUS_DEFAULTS & { kind: "chorus" };
    const tail = engine.chorusTail(48_000, fx);
    expect(tail).toBeGreaterThan(48_000 * 3);
    expect(cache(q, clip, sources)[0]!.length).toBe(48_000 + tail);
  });

  it("renders the same bits twice, and each engine alone changes the sound", () => {
    const { p, m, clip, sources } = setup(48_000);
    const a = cache(p, clip, sources);
    const b = cache(p, clip, sources);
    expect(Array.from(a[0]!)).toEqual(Array.from(b[0]!));
    const outs = [0, 1, 2, 3].map((k) => cache(ok(setChorus(p, clip, m, { power: [k === 0, k === 1, k === 2, k === 3], mix: 1 })), clip, sources)[0]!);
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) expect(Array.from(outs[i]!.subarray(10_000, 10_100))).not.toEqual(Array.from(outs[j]!.subarray(10_000, 10_100)));
  });

  it("a synced Chorus follows the tempo map: a new tempo changes the render and its cache key", () => {
    const { p, m, clip, sources } = setup(48_000);
    const q = ok(setChorus(p, clip, m, { power: [false, false, true, false], mix: 1, sweep: { syncBeats: 1 } }));
    // A faster grid: every beat 0.4 s apart instead of 0.6 s.
    const fast: Project = { ...q, grid: { ...q.grid, beats: Array.from({ length: 40 }, (_, i) => i * 19_200) } };
    const t = q.tracks[0]!;
    const c = t.clips.find((x) => x.id === clip)!;
    expect(clipFxKey(q, t, c, 1)).not.toBe(clipFxKey(fast, fast.tracks[0]!, c, 1));
    expect(Array.from(cache(q, clip, sources)[0]!.subarray(20_000, 20_200))).not.toEqual(Array.from(cache(fast, clip, sources)[0]!.subarray(20_000, 20_200)));
    // Free-running, the tempo does not enter the key.
    const free = ok(setChorus(q, clip, m, { sweep: { syncBeats: 0 } }));
    const freeFast: Project = { ...free, grid: fast.grid };
    const fc = free.tracks[0]!.clips[0]!;
    expect(clipFxKey(free, free.tracks[0]!, fc, 1)).toBe(clipFxKey(freeFast, freeFast.tracks[0]!, fc, 1));
  });

  it("modulators run on timeline time: moving the clip changes its cache key", () => {
    const { p, clip, tid } = setup(48_000);
    const t = p.tracks[0]!;
    const moved = ok(moveClip(p, clip, 48_000 * 2 - 12_000));
    void tid;
    expect(clipFxKey(p, t, t.clips[0]!, 1)).not.toBe(clipFxKey(moved, moved.tracks[0]!, moved.tracks[0]!.clips[0]!, 1));
  });

  it("refuses out-of-range settings in words, re-rolls as one step and round-trips the file", () => {
    const { p, m, clip } = setup(48_000);
    const r = setChorus(p, clip, m, { choir: { voices: 64 } });
    expect(r.ok ? "" : r.reason).toBe("The Choir has 2 to 32 voices.");
    expect(checkChorus({ ...CHORUS_DEFAULTS, sweep: { ...CHORUS_DEFAULTS.sweep, syncBeats: 3 } })).toContain("follows the tempo");
    const back = parseProjectFile(JSON.stringify(projectFile("Song", 1, "", 1, p)));
    expect(back.ok && back.value.project.tracks[0]!.clips[0]!.effects[0]).toEqual(p.tracks[0]!.clips[0]!.effects[0]);
  });
});
