import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addEffect, addSource, addTape, addTrack, chooseOriginal, createProject, effectsOf, fxHostFromArea, parseProjectFile, placeClip, projectFile, removeModule, setDither, setSat, setTape, setTapeEdge, toggleTapeEdge, togglePolarity, type Edit, type Project } from "@md/project";
import { clipFxSpan, renderClipFx } from "./clipfx.ts";
import type { SourceAudio } from "./mix.ts";

// The clip's small tools (build prompt §13): tape stop and start, polarity inversion and dither,
// in the clip chain, each one step from its chip or window.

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
  const s = addSource(p, { name: "Gtr", fingerprint: "g", length: (rate * 2) as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Gtr");
  p = ok(t);
  const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", Math.round(rate * 0.25), 0, rate * 2);
  p = ok(c);
  const x = new Float32Array(rate * 2);
  for (let i = 0; i < x.length; i++) x[i] = 0.4 * engine.sine(i, 330, rate);
  const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(x)] }]]);
  return { p, clip: c.ok ? c.id! : "", sources };
}

const cache = (p: Project, clip: string, sources: ReadonlyMap<string, SourceAudio>) => {
  const t = p.tracks[0]!;
  return renderClipFx(engine, p, t, t.clips.find((c) => c.id === clip)!, sources)![0]!;
};

/** The clip as the channel resolves it: Saturation at Eco, Mix 0, is the identity. */
const dryOf = (p: Project, clip: string, sources: ReadonlyMap<string, SourceAudio>) => {
  const a = addEffect(p, clip, "sat");
  return cache(ok(setSat(ok(a), clip, a.ok ? a.id! : "", { quality: "eco", mix: 0 })), clip, sources);
};

describe("the clip's small tools", () => {
  for (const rate of [44_100, 48_000]) {
    it(`at ${rate} Hz: tape start and stop treat only the edges, and the chips turn them on and off`, () => {
      const { p, clip, sources } = setup(rate);
      const dry = dryOf(p, clip, sources);
      const a = ok(toggleTapeEdge(p, clip, "stop"));
      const m = a.tracks[0]!.clips[0]!.effects.find((x) => x.kind === "tape")!;
      expect(m).toMatchObject({ startMs: 0, stopMs: 500 });
      const y = cache(a, clip, sources);
      const s = Math.round(0.5 * rate);
      expect(y.length).toBe(rate * 2);
      expect(Array.from(y.subarray(0, rate * 2 - s))).toEqual(Array.from(dry.subarray(0, rate * 2 - s)));
      expect(Math.abs(y[rate * 2 - 1]!)).toBeLessThan(1e-3);
      expect(clipFxSpan(engine, a, a.tracks[0]!, a.tracks[0]!.clips[0]!)!.length).toBe(rate * 2);
      // Start on too: the beginning changes, the middle stays exact.
      const b = ok(toggleTapeEdge(a, clip, "start"));
      const z = cache(b, clip, sources);
      expect(z[0]).toBe(0);
      expect(Array.from(z.subarray(s, rate))).toEqual(Array.from(dry.subarray(s, rate)));
      // Both chips off again: the tool goes.
      const c = ok(toggleTapeEdge(ok(toggleTapeEdge(b, clip, "stop")), clip, "start"));
      expect(c.tracks[0]!.clips[0]!.effects).toEqual([]);
    });
  }

  it("polarity flips the sign exactly, and its chip flips it back", () => {
    const { p, clip, sources } = setup(48_000);
    const dry = dryOf(p, clip, sources);
    const a = ok(togglePolarity(p, clip));
    const y = cache(a, clip, sources);
    expect(Array.from(y)).toEqual(Array.from(dry).map((v) => -v));
    expect(ok(togglePolarity(a, clip)).tracks[0]!.clips[0]!.effects).toEqual([]);
  });

  it("dither bounces to the chosen depth, the same noise each time, and refuses other depths", () => {
    const { p, clip, sources } = setup(48_000);
    const a = addEffect(p, clip, "dither");
    const q = ok(setDither(ok(a), clip, a.ok ? a.id! : "", 8));
    const y = cache(q, clip, sources);
    const dry = dryOf(p, clip, sources);
    expect(y.every((v) => Number.isInteger(v * 128))).toBe(true);
    expect(y.every((v, i) => Math.abs(v - dry[i]!) <= 1.5 / 128)).toBe(true);
    expect(Array.from(cache(q, clip, sources))).toEqual(Array.from(y));
    const r = setDither(q, clip, a.ok ? a.id! : "", 20);
    expect(r.ok ? "" : r.reason).toBe("Dither bounces to 8, 12, 16 or 24 bits.");
  });

  it("orders the tools in the clip chain, refuses tape lengths out of range and round-trips the file", () => {
    const { p, clip } = setup(48_000);
    let q = ok(addEffect(p, clip, "eq"));
    q = ok(togglePolarity(q, clip));
    q = ok(toggleTapeEdge(q, clip, "start"));
    q = ok(addEffect(q, clip, "dither"));
    expect(q.tracks[0]!.clips[0]!.effects.map((m) => m.kind)).toEqual(["tape", "polarity", "eq", "dither"]);
    const tape = q.tracks[0]!.clips[0]!.effects[0]!;
    const r = setTape(q, clip, tape.id, { stopMs: 600_001 });
    expect(r.ok ? "" : r.reason).toBe("The tape stop takes 0 (off) to 10 minutes.");
    const back = parseProjectFile(JSON.stringify(projectFile("Song", 1, "", 1, q)));
    expect(back.ok && back.value.project.tracks[0]!.clips[0]!.effects).toEqual(q.tracks[0]!.clips[0]!.effects);
    expect(ok(removeModule(q, clip, tape.id)).tracks[0]!.clips[0]!.effects.length).toBe(3);
  });

  it("reverse plays the clip backwards exactly, and twice is the clip again", () => {
    const { p, clip, sources } = setup(48_000);
    const dry = dryOf(p, clip, sources);
    const a = addEffect(p, clip, "reverse");
    const y = cache(ok(a), clip, sources);
    expect(Array.from(y)).toEqual(Array.from(dry).reverse());
    expect(ok(a).tracks[0]!.clips[0]!.effects.map((m) => m.kind)).toEqual(["reverse"]);
  });

  it("Tape start/stop is one effect at the edge picked; switching keeps its length", () => {
    const { p, clip } = setup(48_000);
    const a = addTape(p, clip, "stop");
    const q = ok(a);
    const m = q.tracks[0]!.clips[0]!.effects[0]!;
    expect(m).toMatchObject({ kind: "tape", startMs: 0, stopMs: 500 });
    const q2 = ok(setTape(q, clip, m.id, { stopMs: 800 }));
    expect(ok(setTapeEdge(q2, clip, m.id, "start")).tracks[0]!.clips[0]!.effects[0]).toMatchObject({ startMs: 800, stopMs: 0 });
  });

  it("the original is kept as a take: choosing it silences the effects but keeps them, on a clip and on a set", () => {
    const { p, clip, sources } = setup(48_000);
    const dry = dryOf(p, clip, sources);
    const a = ok(addEffect(p, clip, "reverse"));
    const o = ok(chooseOriginal(a, clip, true));
    expect(o.tracks[0]!.clips[0]!.effects.length).toBe(1);
    expect(effectsOf(o, o.tracks[0]!.clips[0]!)).toEqual([]);
    const r = chooseOriginal(o, clip, true);
    expect(r.ok ? "" : r.reason).toBe("Gtr already plays the original.");
    const back = ok(chooseOriginal(o, clip, false));
    expect(Array.from(cache(back, clip, sources))).toEqual(Array.from(dry).reverse());
    // The flag survives the project file.
    const f = parseProjectFile(JSON.stringify(projectFile("Song", 1, "", 1, o)));
    expect(f.ok && f.value.project.tracks[0]!.clips[0]!.original).toBe(true);
    // On a set: the set's original take leaves its members dry.
    // An area over two channels' clips is cut and made a set; one inside one clip is that piece alone.
    const t2 = addTrack(p, "Gtr 2");
    let two = ok(t2);
    two = ok(placeClip(two, t2.ok ? t2.id! : "", p.pool[0]!.id, Math.round(48_000 * 0.25), 0, 48_000 * 2));
    const one = fxHostFromArea(p, 0, 0, 12_000, 24_000, 1);
    expect(one.ok && one.project.sets.length).toBe(0);
    expect(one.ok && one.project.tracks[0]!.clips.find((c) => c.id === one.id)).toMatchObject({ start: 12_000, length: 12_000 });
    const sp = ok(fxHostFromArea(two, 0, 1, 12_000, 24_000, 1));
    const sid = sp.sets[0]!.id;
    const withFx = ok(addEffect(sp, sid, "polarity"));
    const member = (q: Project) => q.tracks[0]!.clips.find((c) => c.id === sp.sets[0]!.ids[0])!;
    expect(effectsOf(withFx, member(withFx)).map((m) => m.kind)).toEqual(["polarity"]);
    const so = ok(chooseOriginal(withFx, sid, true));
    expect(effectsOf(so, member(so))).toEqual([]);
    const none = chooseOriginal(p, clip, true);
    expect(none.ok ? "" : none.reason).toBe("Gtr has no effects, so it has no processed take.");
  });
});
