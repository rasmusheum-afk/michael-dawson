import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addEffect, removeModule as removeEffect, setSat, addSource, addTrack, checkChorus, CHORUS_DEFAULTS, chorusPreset, CHORUS_PRESETS, createProject, makeSet, moveClip, parseProjectFile, placeClip, projectFile, setChorus, setChorusQuad, setTempoNode, type ChorusModule, type Edit, type Project } from "@md/project";
import { chorusQuadParams, chorusSpan, clipFxKey, renderClipFx, type ChorusQuadClipStats, type ClipStats } from "./clipfx.ts";
import type { SourceAudio } from "./mix.ts";

// Chorus (docs/spec/modules/chorus.md): Mix 0 is a null, the tempo map moves a synced sweep,
// modulators run on timeline time, and every change is one step. A Chorus from before the Quad
// Chorus artifact (format 32) keeps its engines; a new one is the artifact's (owner's notes,
// 2026-12-10), with its lanes along the clip or the set.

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
  return { p: older(ok(a)), quad: ok(a), m: a.ok ? a.id! : "", clip, tid: t.ok ? t.id! : "", sources, x };
}

/** The project with its Choruses as a file from before format 32 holds them. */
function older(p: Project): Project {
  const strip = (m: ChorusModule | Project["tracks"][number]["clips"][number]["effects"][number]) => (m.kind === "chorus" ? (({ quad: _q, ...rest }: ChorusModule) => rest)(m) : m);
  return { ...p, tracks: p.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c, effects: c.effects.map(strip) })) })) };
}

const cache = (p: Project, clip: string, sources: ReadonlyMap<string, SourceAudio>, stats?: Map<string, ClipStats>) => {
  const t = p.tracks[0]!;
  return renderClipFx(engine, p, t, t.clips.find((c) => c.id === clip)!, sources, stats)!;
};

describe("Chorus from before the Quad Chorus, on a clip", () => {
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

  it("a tempo node (K) bends the map a synced Chorus reads: its render and its cache key change", () => {
    const { p, m, clip, sources } = setup(48_000);
    const q = ok(setChorus(p, clip, m, { power: [false, false, true, false], mix: 1, sweep: { syncBeats: 1 } }));
    // Beat 2 of bar 1 (0.6 s a beat at 100 bpm) pinned 7,000 samples later than its line.
    const pinned = ok(setTempoNode(q, 2, 2 * 28_800 + 7_000));
    const key = (x: Project) => clipFxKey(x, x.tracks[0]!, x.tracks[0]!.clips[0]!, 1);
    expect(key(q)).not.toBe(key(pinned));
    expect(Array.from(cache(q, clip, sources)[0]!.subarray(20_000, 20_200))).not.toEqual(Array.from(cache(pinned, clip, sources)[0]!.subarray(20_000, 20_200)));
    // Free-running, the node does not enter the key.
    const free = ok(setChorus(q, clip, m, { sweep: { syncBeats: 0 } }));
    expect(key(free)).toBe(key(ok(setTempoNode(free, 2, 2 * 28_800 + 7_000))));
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

describe("Chorus after the Quad Chorus artifact, on a clip and a set", () => {
  for (const rate of [44_100, 48_000]) {
    it(`at ${rate} Hz: Mix 0 renders the clip exactly, the tail ends in silence, and the same bits twice`, () => {
      const { quad: p, m, clip, sources } = setup(rate);
      const q = ok(setChorusQuad(p, clip, m, { neg: { mix: 0 } }));
      const fx = q.tracks[0]!.clips[0]!.effects[0] as ChorusModule;
      const [l, r] = cache(q, clip, sources);
      const plain = ok(addEffect(ok(removeEffect(q, clip, m)), clip, "sat"));
      const sid = plain.tracks[0]!.clips[0]!.effects[0]!.id;
      const dry = cache(ok(setSat(plain, clip, sid, { quality: "eco", mix: 0 })), clip, sources)[0]!;
      const tail = engine.chorusQuadTail(rate, chorusQuadParams(fx.quad!, q, { from: 0, length: rate }, 0));
      expect(l!.length).toBe(rate + tail);
      // cos(π/2 · 0) = 1: the dry as it was, on both sides.
      expect(Array.from(l!.subarray(0, rate))).toEqual(Array.from(dry));
      expect(Array.from(r!.subarray(0, rate))).toEqual(Array.from(dry));
      expect(l!.subarray(rate).every((v) => v === 0)).toBe(true);
      // At the defaults: the same bits twice, and the last sample silent.
      const a = cache(p, clip, sources);
      const b = cache(p, clip, sources);
      expect(Array.from(a[0]!)).toEqual(Array.from(b[0]!));
      expect(Math.abs(a[0]![a[0]!.length - 1]!)).toBe(0);
    });
  }

  it("reports to its window and gives what it adds for listening to it alone", () => {
    const { quad: p, m, clip, sources } = setup(48_000);
    const stats = new Map<string, ClipStats>();
    const [l] = cache(p, clip, sources, stats);
    const st = stats.get(m) as ChorusQuadClipStats;
    expect(st.kind).toBe("chorus-quad");
    expect(st.length).toBe(48_000);
    expect(st.total).toBe(l!.length);
    expect(st.wet[0].length).toBe(st.total);
    expect(st.meanMs[0]).toBe(28);
    expect(st.voices.length).toBe(8);
    expect(st.peaksIn.length).toBe(1_200);
    // The Doubler's delay trace, 200 a second, sits around its 28 ms.
    expect(st.dly.length).toBe(200);
    expect(Math.abs(st.dly[100]! - 28)).toBeLessThan(5);
    // What it adds is there to hear alone, and the mix holds it: the mix less the dry at
    // cos(π/2 · Mix) is the wet, sample for sample.
    const dry = sources.values().next().value!.channels[0]!;
    const x = engine.read(dry);
    const dg = Math.cos((0.45 * Math.PI) / 2);
    const ss = p.tracks[0]!.clips[0]!.sourceStart;
    let most = 0;
    let off = 0;
    for (let i = 0; i < 48_000; i++) {
      most = Math.max(most, Math.abs(st.wet[0][i]!));
      // The clip's fades are its own; well inside it the dry is the source.
      if (i > 4_800 && i < 43_200) off = Math.max(off, Math.abs(l![i]! - dg * x[i + ss]! - st.wet[0][i]!));
    }
    expect(most).toBeGreaterThan(0.01);
    expect(off).toBeLessThan(1e-6);
  });

  it("its LFOs and rotors run on timeline time, a synced sweep reads the tempo, and the key holds what the render reads", () => {
    const { quad: p, m, clip } = setup(48_000);
    const t = p.tracks[0]!;
    const key = (q: Project) => clipFxKey(q, q.tracks[0]!, q.tracks[0]!.clips[0]!, 1);
    const moved = ok(moveClip(p, clip, 48_000 * 2 - 12_000));
    expect(key(p)).not.toBe(key(moved));
    void t;
    // Free-running, a new tempo does not enter the key; synced, it does, on the straight grid too.
    const faster: Project = { ...p, grid: { ...p.grid, bpm: 132 } };
    expect(key(p)).toBe(key(faster));
    const synced = ok(setChorusQuad(p, clip, m, { chr: { sync: true } }));
    expect(key(synced)).not.toBe(key({ ...synced, grid: { ...synced.grid, bpm: 132 } }));
    // The note is the nearest to the rate at the tempo where the clip starts: 0.7 Hz at 100 bpm is
    // a half note (0.83 Hz), at 40 bpm a bar... of 6 s: 1/4 at 0.67 Hz.
    const fx = synced.tracks[0]!.clips[0]!.effects[0] as ChorusModule;
    expect(chorusQuadParams(fx.quad!, synced, { from: 0, length: 1 }, 0).chr.syncBeats).toBe(2);
    expect(chorusQuadParams(fx.quad!, { ...synced, grid: { ...synced.grid, bpm: 40 } }, { from: 0, length: 1 }, 0).chr.syncBeats).toBe(1);
    // A synced sweep with the Chorus module off reads no tempo.
    const off = ok(setChorusQuad(synced, clip, m, { pow: [true, true, false, true] }));
    expect(key(off)).toBe(key({ ...off, grid: { ...off.grid, bpm: 132 } }));
    expect(key(off)).toBe(key(ok(setTempoNode(off, 2, 2 * 28_800 + 7_000))));
  });

  it("a tempo node (K) moves a synced sweep's beats: the render and its cache key change", () => {
    const { quad: p, m, clip, sources } = setup(48_000);
    const synced = ok(setChorusQuad(p, clip, m, { chr: { sync: true } }));
    const pinned = ok(setTempoNode(synced, 2, 2 * 28_800 + 7_000));
    const key = (x: Project) => clipFxKey(x, x.tracks[0]!, x.tracks[0]!.clips[0]!, 1);
    expect(key(synced)).not.toBe(key(pinned));
    expect(Array.from(cache(synced, clip, sources)[0]!.subarray(20_000, 20_200))).not.toEqual(Array.from(cache(pinned, clip, sources)[0]!.subarray(20_000, 20_200)));
  });

  it("on a set its lanes run along the whole set, rendered wholesale from the first clip (owner's list, 2026-12-20)", () => {
    let { quad: p, clip, sources } = setup(48_000);
    // A second clip a second after the first, on the same channel, and the two made a set.
    const t = p.tracks[0]!;
    const c2 = placeClip(p, t.id, p.pool[0]!.id, 48_000 * 2, 0, 48_000);
    p = ok(c2);
    const second = c2.ok ? c2.id! : "";
    const fxOff = ok(removeEffect(p, clip, p.tracks[0]!.clips[0]!.effects[0]!.id));
    const set = makeSet(fxOff, [clip, second], 2);
    p = ok(set);
    const sid = set.ok ? set.id! : "";
    const a = addEffect(p, sid, "chorus");
    p = ok(a);
    const mid = a.ok ? a.id! : "";
    const span = chorusSpan(p, mid, 48_000 * 2, 48_000);
    expect(span).toEqual({ from: 12_000, length: 48_000 * 2 + 48_000 - 12_000 });
    const fx = p.sets[0]!.effects[0] as ChorusModule;
    expect(chorusQuadParams(fx.quad!, p, span, 48_000 * 2).spanFrom).toBe(48_000 * 2 - 12_000);
    // A lane that drops the second half: the first clip keeps its level, the second is quieter.
    const lane = [{ u: 0, db: 0 }, { u: 0.5, db: 0 }, { u: 0.55, db: -24 }, { u: 1, db: -24 }];
    const flat = ok(setChorusQuad(p, sid, mid, { pow: [false, false, true, false], neg: { mix: 1 } }));
    const dip = ok(setChorusQuad(flat, sid, mid, { lanes: [lane, lane, lane, lane] as never }));
    // The first clip's render holds the whole set; each clip's part is read where it sits.
    const level = (q: Project, id: string) => {
      const tr = q.tracks[0]!;
      const lead = tr.clips.find((c) => c.id === clip)!;
      expect(renderClipFx(engine, q, tr, tr.clips.find((c) => c.id === second)!, sources)).toBeNull();
      const out = renderClipFx(engine, q, tr, lead, sources)!;
      const at = tr.clips.find((c) => c.id === id)!.start - span.from;
      let e = 0;
      for (let i = at; i < at + 36_000; i++) e += out[0]![i]! * out[0]![i]!;
      return e;
    };
    expect(level(dip, clip) / level(flat, clip)).toBeCloseTo(1, 1);
    expect(level(dip, second) / level(flat, second)).toBeLessThan(0.02);
    // The key holds where each clip sits in the set: moving the other clip changes it.
    const key = (q: Project, id: string) => clipFxKey(q, q.tracks[0]!, q.tracks[0]!.clips.find((c) => c.id === id)!, 1);
    const moved = ok(moveClip(dip, second, 48_000 * 2 + 4_800));
    expect(key(dip, clip)).not.toBe(key(moved, clip));
    void sources;
  });

  it("presets and an older Chorus switched over round-trip the file", () => {
    const { quad: p, m, clip } = setup(48_000);
    const q = ok(setChorusQuad(p, clip, m, (x) => chorusPreset(x, CHORUS_PRESETS[4]!.set)));
    const back = parseProjectFile(JSON.stringify(projectFile("Song", 1, "", 1, q)));
    expect(back.ok && back.value.project.tracks[0]!.clips[0]!.effects[0]).toEqual(q.tracks[0]!.clips[0]!.effects[0]);
  });
});
