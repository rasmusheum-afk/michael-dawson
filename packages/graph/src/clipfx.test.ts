import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addEffect, addSource, addTrack, createProject, effectsOf, fxSourceId, makeSet, moveClip, placeClip, setEqBands, setModuleBypass, setReverb, trimStart, withHostAutoGain, type Edit, type Project } from "@md/project";
import { bloomLaneOrigin, clipFxKey, clipFxSpan, renderClipFx, type ClipStats, type NoiseClipStats } from "./clipfx.ts";
import { renderMix, type SourceAudio } from "./mix.ts";
import { clipNode, ProjectGraph } from "./project-graph.ts";

// The clip layer (build prompt §13; docs/spec/systems/recording-clips-notes.md, Phase 5 tests).

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

const RATE = 48_000;

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

/** Two 0.5 s clips of a 100 Hz sine on one channel, at 0.2 s and 1 s. */
function setup() {
  let p = createProject(RATE);
  const len = RATE * 2;
  const s = addSource(p, { name: "Bass", fingerprint: "f", length: len as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Bass");
  p = ok(t);
  const src = s.ok ? s.id! : "";
  const a = placeClip(p, t.ok ? t.id! : "", src, 9_600, 0, 24_000);
  p = ok(a);
  const b = placeClip(p, t.ok ? t.id! : "", src, 48_000, 48_000, 24_000);
  p = ok(b);
  const x = new Float32Array(len);
  for (let i = 0; i < len; i++) x[i] = 0.5 * engine.sine(i, 100, RATE);
  const sources = new Map<string, SourceAudio>([[src, { channels: [engine.load(x)] }]]);
  return { p, a: a.ok ? a.id! : "", b: b.ok ? b.id! : "", sources };
}

/** The sources with every processed clip's cache, as the session keeps them. */
function withCaches(p: Project, sources: Map<string, SourceAudio>): Map<string, SourceAudio> {
  const out = new Map(sources);
  for (const t of p.tracks) for (const c of t.clips) {
    const ch = renderClipFx(engine, p, t, c, sources);
    if (ch) out.set(fxSourceId(c.id), { channels: ch.map((x) => engine.load(x)) });
  }
  return out;
}

const peak = (x: Float32Array, from: number, to: number) => {
  let m = 0;
  for (let i = from; i < to; i++) m = Math.max(m, Math.abs(x[i]!));
  return m;
};

describe("effects on a clip (the clip layer)", () => {
  it("an EQ on one clip changes only that clip's span; bypassed, it sounds exactly as dry", () => {
    const { p, a, sources } = setup();
    const dry = renderMix(engine, p, sources, 0, RATE * 2).l;
    const e = addEffect(p, a, "eq");
    let q = ok(e);
    q = ok(setEqBands(q, a, e.ok ? e.id! : "", [{ kind: "lowshelf", freq: 400, q: 0.7, gainDb: -12, on: true }]));
    // The EQ's own level, with auto-gain off (its match is proved in fxrender.test.ts).
    q = withHostAutoGain(q, a, false);
    const wet = renderMix(engine, q, withCaches(q, sources), 0, RATE * 2).l;
    expect(peak(wet, 12_000, 30_000)).toBeLessThan(peak(dry, 12_000, 30_000) * 0.5);
    // Clip b, untouched, is the same bits.
    expect(engine.hash(wet.slice(48_000, 72_000))).toBe(engine.hash(dry.slice(48_000, 72_000)));
    const off = ok(setModuleBypass(q, a, e.ok ? e.id! : "", true));
    expect(effectsOf(off, off.tracks[0]!.clips[0]!)).toEqual([]);
    expect(engine.hash(renderMix(engine, off, withCaches(off, sources), 0, RATE * 2).l)).toBe(engine.hash(dry));
  });

  it("renders the same bits twice, and moving the clip keeps its cache", () => {
    const { p, a, sources } = setup();
    const q = ok(addEffect(p, a, "reverb"));
    const t = q.tracks[0]!;
    const c = t.clips[0]!;
    const one = renderClipFx(engine, q, t, c, sources)!;
    const two = renderClipFx(engine, q, t, c, sources)!;
    expect(engine.hash(one[0]!)).toBe(engine.hash(two[0]!));
    const moved = ok(moveClip(q, a, 14_400));
    expect(clipFxKey(moved, moved.tracks[0]!, moved.tracks[0]!.clips.find((x) => x.id === a)!, 1)).toBe(clipFxKey(q, t, c, 1));
  });

  it("a reverb's tail survives past the clip's end", () => {
    const { p, a, sources } = setup();
    const e = addEffect(p, a, "reverb");
    const q = ok(setReverb(ok(e), a, e.ok ? e.id! : "", { mix: 0.5, decayS: 1 }));
    const span = clipFxSpan(engine, q, q.tracks[0]!, q.tracks[0]!.clips[0]!)!;
    expect(span.from).toBe(9_600);
    expect(span.length).toBeGreaterThan(24_000 + RATE / 2);
    const out = renderMix(engine, q, withCaches(q, sources), 0, RATE * 2);
    // Between the clip's end (0.7 s) and clip b (1 s), only the tail sounds.
    expect(peak(out.l, 36_000, 46_000)).toBeGreaterThan(0.001);
    expect(peak(renderMix(engine, p, sources, 0, RATE * 2).l, 36_000, 46_000)).toBe(0);
  });

  it("takes the Noise editor on a set whose members sit at different places in their recording (timeline samples)", () => {
    const { p, a, b } = setup();
    const q = ok(makeSet(p, [a, b], 2, "Bass notes"));
    expect(addEffect(q, q.sets[0]!.id, "noise").ok).toBe(true);
  });

  it("a set effect applies to each member with one linked setting", () => {
    const { p, a, b } = setup();
    const s = makeSet(p, [a, b], 2, "Bass notes");
    let q = ok(s);
    const e = addEffect(q, s.ok ? s.id! : "", "eq");
    q = ok(e);
    const [ca, cb] = q.tracks[0]!.clips;
    expect(effectsOf(q, ca!).map((m) => m.id)).toEqual([e.ok ? e.id! : ""]);
    expect(effectsOf(q, cb!).map((m) => m.id)).toEqual([e.ok ? e.id! : ""]);
    // One change to the set's EQ changes both members' renders.
    const k = [clipFxKey(q, q.tracks[0]!, ca!, 1), clipFxKey(q, q.tracks[0]!, cb!, 1)];
    const r = ok(setEqBands(q, s.ok ? s.id! : "", e.ok ? e.id! : "", [{ kind: "peaking", freq: 100, q: 1, gainDb: 6, on: true }]));
    expect(clipFxKey(r, r.tracks[0]!, r.tracks[0]!.clips[0]!, 1)).not.toBe(k[0]);
    expect(clipFxKey(r, r.tracks[0]!, r.tracks[0]!.clips[1]!, 1)).not.toBe(k[1]);
  });

  it("a clip edit marks only that clip's cache out of date", () => {
    const { p, a, b } = setup();
    const ea = addEffect(p, a, "eq");
    let q = ok(ea);
    const eb = addEffect(q, b, "eq");
    q = ok(eb);
    const g = new ProjectGraph(1);
    g.sync(q);
    for (const id of g.staleClips()) g.clipRendered(id, g.key(clipNode(id)));
    expect(g.staleClips()).toEqual([]);
    const r = ok(setEqBands(q, a, ea.ok ? ea.id! : "", [{ kind: "highpass", freq: 200, q: 0.7, gainDb: 0, on: true }]));
    const marked = g.sync(r);
    expect(marked.filter((x) => x.startsWith("clip:"))).toEqual([clipNode(a)]);
    expect(g.staleClips()).toEqual([a]);
    expect(g.state(clipNode(b))).toBe("solid");
  });

  it("refuses effects a clip cannot take yet, in words", () => {
    const { p, a } = setup();
    const r = addEffect(p, a, "comp");
    expect(r.ok ? "" : r.reason).toBe("In this version a clip or set takes the Noise editor, Pitch, EQ, Spectral Attenuator, Saturation, Bloom, Chorus, Delay, Reverb or Dither.");
  });
});

describe("the clip layer's edges", () => {
  it("a leftover cache of a clip with no effects is never heard, nor makes the channel stereo", () => {
    const { p, a, sources } = setup();
    const q = ok(addEffect(p, a, "reverb"));
    const stale = withCaches(q, sources);
    expect(stale.get(fxSourceId(a))!.channels.length).toBe(2);
    // Back to no effects, with the old cache still in the map.
    expect(engine.hash(renderMix(engine, p, stale, 0, RATE * 2).l)).toBe(engine.hash(renderMix(engine, p, sources, 0, RATE * 2).l));
  });

  it("the export runs to the end of a processed clip's tail", async () => {
    const { p, b, sources } = setup();
    const q = ok(addEffect(p, b, "reverb"));
    const { exportEnd } = await import("./export.ts");
    const end = exportEnd(q, new Map(), withCaches(q, sources));
    expect(end).toBeGreaterThan(72_000 + RATE);
  });
});

describe("the Noise editor on a clip", () => {
  it("learns from a sample in source time: moving the clip keeps the cache, and the hum goes", async () => {
    const { setNoiseAreas } = await import("@md/project");
    let p = createProject(RATE);
    const n = RATE * 3;
    const s = addSource(p, { name: "Voice", fingerprint: "v", length: n as never, channels: 1 });
    p = ok(s);
    const t = addTrack(p, "Voice");
    p = ok(t);
    const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 24_000);
    p = ok(c);
    const id = c.ok ? c.id! : "";
    // A 1 kHz hum all through, a 300 Hz note from 1.5 s to 2.5 s.
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = 0.05 * engine.sine(i, 1000, RATE) + (i >= 72_000 && i < 120_000 ? 0.3 * engine.sine(i, 300, RATE) : 0);
    const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(x)] }]]);
    const e = addEffect(p, id, "noise");
    p = ok(e);
    p = ok(setNoiseAreas(p, id, e.ok ? e.id! : "", [{ kind: "noise", from: 0 as never, to: 57_600 as never, low: 20, high: 22_000 }]));
    const out = renderMix(engine, p, withCaches(p, sources), 0, RATE * 4).l;
    // The hum between the note's start and end, before and after (timeline = source + 24 000).
    const hum = (y: Float32Array) => {
      let re = 0;
      let im = 0;
      for (let i = 100_000; i < 140_000; i++) {
        const a = (2 * Math.PI * 1000 * (i - 24_000)) / RATE;
        re += y[i]! * Math.cos(a);
        im += y[i]! * Math.sin(a);
      }
      return Math.hypot(re, im);
    };
    const dry = renderMix(engine, ok(setModuleBypass(p, id, e.ok ? e.id! : "", true)), sources, 0, RATE * 4).l;
    expect(20 * Math.log10(hum(dry) / hum(out))).toBeGreaterThanOrEqual(18);
    // The window's model rows and pictures are made only when its stats are kept, and making them
    // does not change the sound.
    const tr0 = p.tracks[0]!;
    const stats = new Map<string, ClipStats>();
    const kept = renderClipFx(engine, p, tr0, tr0.clips[0]!, sources, stats);
    const bare = renderClipFx(engine, p, tr0, tr0.clips[0]!, sources);
    expect(kept && bare && kept[0]!.length === bare[0]!.length && kept[0]!.every((v, i) => v === bare[0]![i])).toBe(true);
    const st = stats.get(e.ok ? e.id! : "") as NoiseClipStats | undefined;
    expect(st?.pics?.cols).toBeGreaterThan(0);
    expect(st?.model?.cover.some((v) => v === 1)).toBe(true);
    expect(st?.picsWhy).toBeUndefined();
    const moved = ok(moveClip(p, id, 48_000));
    const tr = moved.tracks[0]!;
    expect(clipFxKey(moved, tr, tr.clips[0]!, 1)).toBe(clipFxKey(p, p.tracks[0]!, p.tracks[0]!.clips[0]!, 1));
  });
});

describe("Pitch on a clip", () => {
  /** A 1.2 s voice-like tone (five harmonics) 30 cents sharp of A3, in a 2 s source. */
  async function voice() {
    let p = createProject(RATE);
    const n = RATE * 2;
    const s = addSource(p, { name: "Voice", fingerprint: "pv", length: n as never, channels: 1 });
    p = ok(s);
    const t = addTrack(p, "Voice");
    p = ok(t);
    const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 12_000);
    p = ok(c);
    const f = 220 * 2 ** (30 / 1200);
    const x = new Float32Array(n);
    for (let i = 24_000; i < 24_000 + 57_600; i++) {
      let v = 0;
      for (let h = 1; h <= 5; h++) v += engine.sine(i, f * h, RATE) / h;
      x[i] = 0.2 * v;
    }
    const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(x)] }]]);
    const e = addEffect(p, c.ok ? c.id! : "", "pitch");
    p = ok(e);
    return { p, id: c.ok ? c.id! : "", mid: e.ok ? e.id! : "", sources };
  }
  /** The middle note's average pitch in cents, measured by Pitch itself at Strength 0. */
  function measure(y: Float32Array<ArrayBuffer>): number {
    const b = engine.load(y);
    const st = engine.pitchRender([b], RATE, { strength: 0, natural: 0, auto: "tet", method: "harmonic", formant: 0 }, [], [], []);
    engine.free(b);
    const longest = [...st.notes].sort((a, b) => b.end - b.start - (a.end - a.start))[0]!;
    return longest.pitch;
  }
  /** The fundamental between two times of the source (s), in Hz: the peak of a Hann-windowed
   *  Fourier sum between lo and hi, found to 0.005 Hz. */
  function fundamental(y: Float32Array, from: number, to: number, lo: number, hi: number): number {
    const a = Math.round(from * RATE);
    const n = Math.round(to * RATE) - a;
    const power = (f: number) => {
      let re = 0;
      let im = 0;
      for (let i = 0; i < n; i++) {
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
        const ph = (2 * Math.PI * f * (a + i)) / RATE;
        re += w * y[a + i]! * Math.cos(ph);
        im -= w * y[a + i]! * Math.sin(ph);
      }
      return re * re + im * im;
    };
    let best = lo;
    for (const step of [0.25, 0.02, 0.005]) {
      const [l, h] = step === 0.25 ? [lo, hi] : [best - step * 15, best + step * 15];
      let top = -1;
      for (let f = l; f <= h; f += step) {
        const q = power(f);
        if (q > top) {
          top = q;
          best = f;
        }
      }
    }
    return best;
  }

  it("a new Pitch changes nothing until a curve is drawn, and still reads the pitch for its graph", async () => {
    const { p, mid, sources } = await voice();
    const t = p.tracks[0]!;
    const m = t.clips[0]!.effects[0]!;
    expect(m.kind === "pitch" && [m.source, m.method, m.grid, m.formant]).toEqual(["curves", "harmonic", "tet", 0]);
    const stats = new Map();
    const out = renderClipFx(engine, p, t, t.clips[0]!, sources, stats)![0]!;
    const x = engine.read(sources.values().next().value!.channels[0]!);
    expect(out.slice(0, 90_000)).toEqual(x.slice(0, 90_000));
    const st = stats.get(mid);
    expect(st.hop).toBe(480);
    // The tone sits 30 cents over A3 (MIDI 57.3) from 0.5 s to 1.7 s, and nowhere else.
    const at = (s: number) => st.raw[Math.round((s * RATE - st.origin) / st.hop)];
    expect(Math.abs(at(1.0) - 57.3)).toBeLessThan(0.02);
    expect(Math.abs(st.smooth[Math.round((RATE - st.origin) / st.hop)] - 57.3)).toBeLessThan(0.02);
    expect(Number.isNaN(at(0.2))).toBe(true);
    expect(st.level[Math.round((RATE - st.origin) / st.hop)]).toBeGreaterThan(-30);
    expect(st.notes).toEqual([]);
  });

  it("a drawn curve moves the sung pitch onto it, in source time, and moves with the clip", async () => {
    const { setPitch } = await import("@md/project");
    const { p, id, mid, sources } = await voice();
    // From the sung pitch at 0.6 s down to A3 by 0.8 s, held to 1.4 s, back up by 1.6 s; between
    // 1.0 s and 1.2 s the curve lies flat on A3 (220 Hz), 30 cents under the tone.
    const curve = [0.6, 0.8, 1.0, 1.2, 1.4, 1.6].map((s, i, all) => ({ at: s * RATE, m: i === 0 || i === all.length - 1 ? 57.3 : 57 }));
    const q = ok(setPitch(p, id, mid, { curves: [curve] }));
    const t = q.tracks[0]!;
    const out = renderClipFx(engine, q, t, t.clips[0]!, sources)![0]!;
    const x0 = engine.read(sources.values().next().value!.channels[0]!);
    expect(Math.abs(1200 * Math.log2(fundamental(x0, 1.0, 1.2, 215, 230) / (220 * 2 ** (30 / 1200))))).toBeLessThan(0.5);
    expect(Math.abs(1200 * Math.log2(fundamental(out, 1.0, 1.2, 210, 230) / 220))).toBeLessThan(1);
    // Outside the curve nothing moves: the first 0.55 s of the tone is as it was.
    const x = engine.read(sources.values().next().value!.channels[0]!);
    expect(out.slice(0, 26_000)).toEqual(x.slice(0, 26_000));
    const moved = ok(moveClip(q, id, 60_000));
    const k = (y: typeof q) => clipFxKey(y, y.tracks[0]!, y.tracks[0]!.clips[0]!, 1);
    expect(k(moved)).toBe(k(q));
    expect(k(q)).not.toBe(k(p));
  });

  it("the grid and named stretches only change how the graph is drawn, so the render is kept", async () => {
    const { setPitch } = await import("@md/project");
    const { p, id, mid } = await voice();
    const k = (y: typeof p) => clipFxKey(y, y.tracks[0]!, y.tracks[0]!.clips[0]!, 1);
    const q = ok(setPitch(p, id, mid, { grid: "ji", marks: [{ from: 24_000, to: 30_000, note: 57 }] }));
    expect(k(q)).toBe(k(p));
    expect(k(ok(setPitch(p, id, mid, { method: "psola" })))).not.toBe(k(p));
    expect(k(ok(setPitch(p, id, mid, { formant: 0.5 })))).not.toBe(k(p));
  });

  it("corrects the drift to the nearest note, keeps the cache when moved, and reports in source time", async () => {
    const { setPitch } = await import("@md/project");
    const voiced = await voice();
    const { id, mid, sources } = voiced;
    const p = ok(setPitch(voiced.p, id, mid, { source: "chromatic" }));
    const t = p.tracks[0]!;
    const stats = new Map();
    const out = renderClipFx(engine, p, t, t.clips[0]!, sources, stats)![0]!;
    expect(Math.abs(measure(out) - 5700)).toBeLessThanOrEqual(5);
    const st = stats.get(mid);
    expect(st.kind).toBe("pitch");
    // The note sits from 0.5 s in the source (sample 24 000), whatever the clip's place.
    expect(Math.abs(st.notes[0].start - 24_000)).toBeLessThan(RATE * 0.05);
    expect(Math.abs(st.notes[0].pitch - 5730)).toBeLessThanOrEqual(5);
    expect(st.notes[0].target).toBe(5700);
    // A note set by hand, in source time, moves with the clip.
    const q = ok(setPitch(p, id, mid, { manual: [{ at: 48_000, cents: 5900 }] }));
    const up = renderClipFx(engine, q, q.tracks[0]!, q.tracks[0]!.clips[0]!, sources)![0]!;
    expect(Math.abs(measure(up) - 5900)).toBeLessThanOrEqual(5);
    const moved = ok(moveClip(q, id, 60_000));
    expect(clipFxKey(moved, moved.tracks[0]!, moved.tracks[0]!.clips[0]!, 1)).toBe(clipFxKey(q, q.tracks[0]!, q.tracks[0]!.clips[0]!, 1));
    // Left alone (M), the note keeps its own pitch.
    const left = ok(setPitch(p, id, mid, { manual: [{ at: 48_000, cents: null }] }));
    const same = renderClipFx(engine, left, left.tracks[0]!, left.tracks[0]!.clips[0]!, sources)![0]!;
    expect(Math.abs(measure(same) - 5730)).toBeLessThanOrEqual(5);
    // Version one's PSOLA, which older files keep, corrects it alike.
    const old = ok(setPitch(p, id, mid, { method: "psola" }));
    const ps = renderClipFx(engine, old, old.tracks[0]!, old.tracks[0]!.clips[0]!, sources)![0]!;
    expect(Math.abs(measure(ps) - 5700)).toBeLessThanOrEqual(5);
  });

  it("on Chords, a note goes to the nearest tone of the chord lane under it", async () => {
    const { setPitch, typeChords } = await import("@md/project");
    const { p, id, mid, sources } = await voice();
    // The note sounds from 0.5 s in the source, 0.75 s on the timeline: inside the first bar.
    const q = ok(typeChords(ok(setPitch(p, id, mid, { source: "chords" })), 0, "C"));
    const stats = new Map();
    const out = renderClipFx(engine, q, q.tracks[0]!, q.tracks[0]!.clips[0]!, sources, stats)![0]!;
    // A3 + 30¢ is nearer G3 (230¢ down) than C4 (270¢ up).
    expect(stats.get(mid).notes[0].target).toBe(5500);
    expect(stats.get(mid).notes[0].source).toBe("chord");
    expect(Math.abs(measure(out) - 5500)).toBeLessThanOrEqual(5);
    // A different chord under the clip renders it again.
    const k = (x: typeof q) => clipFxKey(x, x.tracks[0]!, x.tracks[0]!.clips[0]!, 1);
    expect(k(ok(typeChords(q, 0, "Am")))).not.toBe(k(q));
    // On Chromatic the lane is not read, so it does not change the key.
    const chroma = ok(setPitch(q, id, mid, { source: "chromatic" }));
    expect(k(ok(typeChords(chroma, 0, "Am")))).toBe(k(chroma));
  });

  it("refuses values out of range in words and changes nothing", async () => {
    const { setPitch } = await import("@md/project");
    const { p, id, mid } = await voice();
    const r = setPitch(p, id, mid, { strength: 1.5 });
    expect(r.ok ? "" : r.reason).toBe("Strength goes from 0 to 100%.");
    const m = setPitch(p, id, mid, { manual: [{ at: 10, cents: 20_000 }] });
    expect(m.ok ? "" : m.reason).toBe("A target goes from C−1 to G9.");
    const why = (patch: Parameters<typeof setPitch>[3]) => {
      const e = setPitch(p, id, mid, patch);
      return e.ok ? "" : e.reason;
    };
    expect(why({ curves: [[{ at: 10, m: 60 }]] })).toBe("A curve has two points or more.");
    expect(why({ curves: [[{ at: 10, m: 60 }, { at: 10, m: 61 }]] })).toBe("A curve's points go from left to right.");
    expect(why({ curves: [[{ at: 10, m: 60 }, { at: 20.5, m: 61 }]] })).toBe("A curve's point sits at a whole sample.");
    expect(why({ curves: [[{ at: 10, m: 60 }, { at: 20, m: 128 }]] })).toBe("A curve goes from C−1 to G9.");
    expect(why({ marks: [{ from: 30, to: 20, note: 60 }] })).toBe("A named stretch runs forwards, at whole samples.");
    expect(why({ marks: [{ from: 20, to: 30, note: 60.5 }] })).toBe("A named note goes from C−1 to G9.");
    expect(why({ grid: "pyth" as never })).toBe("The colours measure against 12TET or just intonation.");
    expect(why({ method: "stft" as never })).toBe("Pitch renders with the harmonic engine or PSOLA.");
    expect(why({ formant: 2 })).toBe("Formants follow the pitch from 0 to 100%.");
    expect(why({ source: "melody" as never })).toBe("Pitch follows its curves only, the nearest semitone or the chords.");
  });
});

describe("Bloom on a clip", () => {
  it("before Loom B: rings the strings of the chord lane after the clip, keyed on the lane, and stays mono", async () => {
    const { setBloom, typeChords, withHostModules } = await import("@md/project");
    let p = createProject(RATE);
    const n = RATE * 2;
    const s = addSource(p, { name: "Voice", fingerprint: "bv", length: n as never, channels: 1 });
    p = ok(s);
    const t = addTrack(p, "Voice");
    p = ok(t);
    const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0, 0, RATE);
    p = ok(c);
    const id = c.ok ? c.id! : "";
    // A just major third over C: 327.03 Hz for one second.
    const x = new Float32Array(n);
    for (let i = 0; i < RATE; i++) x[i] = 0.3 * engine.sine(i, 327.03, RATE);
    const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(x)] }]]);
    const e = addEffect(p, id, "bloom");
    p = ok(e);
    const mid = e.ok ? e.id! : "";
    // A Bloom saved before Loom B: no Loom B settings.
    p = withHostModules(p, id, effectsOf(p, p.tracks[0]!.clips[0]!).map((m) => (m.kind === "bloom" ? (({ loom: _l, ...r }) => r)(m) : m)));
    // The C chord holds for two bars (4.8 s), past the clip, so its strings ring on.
    p = ok(typeChords(p, 0, "C C"));
    p = ok(setBloom(p, id, mid, { zone: "fixed", zoneKey: 40, mix: 1 }));
    // The strings' own level, with auto-gain off.
    p = withHostAutoGain(p, id, false);
    const amp = (y: Float32Array, a: number, b: number) => {
      let re = 0;
      let im = 0;
      for (let i = a; i < b; i++) {
        re += y[i]! * engine.sine(i, 327.03, RATE);
        im += y[i]! * engine.sine(i + RATE / 327.03 / 4, 327.03, RATE);
      }
      return Math.hypot(re, im);
    };
    const tr = p.tracks[0]!;
    const stats = new Map();
    const out = renderClipFx(engine, p, tr, tr.clips[0]!, sources, stats)!;
    expect(out.length).toBe(1);
    expect(out[0]!.length).toBe(RATE + engine.bloomTail(1.5, RATE));
    expect(clipFxSpan(engine, p, tr, tr.clips[0]!)!.length).toBe(out[0]!.length);
    const st = stats.get(mid);
    expect(st.kind).toBe("bloom");
    expect(st.strings).toBe(22);
    const q = ok(setBloom(p, id, mid, { partials: 4 }));
    const four = renderClipFx(engine, q, q.tracks[0]!, q.tracks[0]!.clips[0]!, sources)!;
    // The C strings' fifth partial rings on after the note: far louder with six partials than four.
    const after = (y: Float32Array) => amp(y, RATE + 2_400, RATE + 14_400);
    expect(20 * Math.log10(after(out[0]!) / after(four[0]!))).toBeGreaterThan(10);
    const k = (x2: typeof p) => clipFxKey(x2, x2.tracks[0]!, x2.tracks[0]!.clips[0]!, 1);
    expect(k(ok(typeChords(p, 0, "Am")))).not.toBe(k(p));
    expect(renderClipFx(engine, p, tr, tr.clips[0]!, sources)![0]).toEqual(out[0]);
  });
});

describe("Bloom after the owner's Loom B artifact on a clip", () => {
  /** A one-second clip: an A4 pluck for half a second, then silence; stereo when asked. */
  async function loom(stereo: boolean) {
    let p = createProject(RATE);
    const s = addSource(p, { name: "Keys", fingerprint: stereo ? "ls" : "lm", length: RATE as never, channels: stereo ? 2 : 1 });
    p = ok(s);
    const t = addTrack(p, "Keys");
    p = ok(t);
    const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 4_800, 0, RATE);
    p = ok(c);
    const id = c.ok ? c.id! : "";
    const l = new Float32Array(RATE);
    const r = new Float32Array(RATE);
    for (let i = 0; i < RATE / 2; i++) {
      const env = 1 - i / (RATE / 2);
      l[i] = 0.2 * env * engine.sine(i, 440, RATE);
      r[i] = 0.15 * env * engine.sine(i, 659.26, RATE);
    }
    const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: stereo ? [engine.load(l), engine.load(r)] : [engine.load(l)] }]]);
    const e = addEffect(p, id, "bloom");
    p = withHostAutoGain(ok(e), id, false);
    return { p, id, mid: e.ok ? e.id! : "", sources, l, r };
  }

  it("blends the clip with its strings' ring as the artifact does, rings on after it, and reports to its window", async () => {
    const { bloomLoomParams } = await import("./clipfx.ts");
    for (const stereo of [false, true]) {
      const { p, mid, sources, l, r } = await loom(stereo);
      const tr = p.tracks[0]!;
      const m = effectsOf(p, tr.clips[0]!)[0]!;
      if (m.kind !== "bloom" || !m.loom) throw new Error("A new Bloom is Loom B's.");
      const tail = engine.bloomLoomTail(bloomLoomParams(m.loom), RATE);
      // The decay time at the knob (62: 1.51 s) rings on after the clip.
      expect(tail).toBe(Math.round(0.1 * 80 ** 0.62 * RATE));
      const stats = new Map();
      const out = renderClipFx(engine, p, tr, tr.clips[0]!, sources, stats)!;
      expect(out.length).toBe(stereo ? 2 : 1);
      expect(out[0]!.length).toBe(RATE + tail);
      expect(clipFxSpan(engine, p, tr, tr.clips[0]!)!.length).toBe(RATE + tail);
      const st = stats.get(mid);
      expect(st.kind).toBe("bloom-loom");
      expect(st.strings).toBe(88);
      // The artifact's count at its defaults: 6 harmonics of 88 strings, shared where they meet.
      expect(st.resonators).toBe(271);
      expect([st.length, st.total, st.wet.length]).toEqual([RATE, RATE + tail, RATE + tail]);
      // The waveform lane: one column per 12 samples over the clip, the clip's first channel.
      expect(st.hop).toBe(Math.ceil(RATE / 4_096));
      expect(st.inLo.length).toBe(Math.ceil(RATE / st.hop));
      // (Past the clip's fade-in, the clip's own samples.)
      expect(st.inHi[100]).toBe(Math.max(0, ...l.subarray(100 * st.hop, 101 * st.hop)));
      // Out = (1 − wet/dry) × clip + wet/dry × the resonance at its gain, on each side.
      for (const [k, x] of (stereo ? [l, r] : [l]).entries()) {
        let worst = 0;
        for (let i = 2_400; i < RATE + tail; i++) worst = Math.max(worst, Math.abs(out[k]![i]! - ((1 - 0.4) * (x[i] ?? 0) + 0.4 * st.wet[i])));
        expect(worst).toBeLessThan(1e-6);
      }
      // The ring sounds after the clip has gone quiet, and dies away by the end of the tail.
      expect(peak(out[0]!, RATE / 2 + 4_800, RATE)).toBeGreaterThan(1e-3);
      expect(peak(out[0]!, RATE + tail - 480, RATE + tail)).toBeLessThan(peak(out[0]!, RATE / 2 + 4_800, RATE) / 100);
      // The same recipe renders the same samples.
      expect(renderClipFx(engine, p, tr, tr.clips[0]!, sources)![0]).toEqual(out[0]);
    }
  });

  it("reads its lanes from the clip's start: the dampers going down stop the ring", async () => {
    const { addBloomPoint, setBloomLoom, typeChords } = await import("@md/project");
    const { p, id, mid, sources } = await loom(false);
    const k = (x: Project) => clipFxKey(x, x.tracks[0]!, x.tracks[0]!.clips[0]!, 1);
    // The chord lane is not Loom B's: it leaves the cache as it is.
    expect(k(ok(typeChords(p, 0, "Am")))).toBe(k(p));
    // Dampers down at 0.6 s into the clip: after five control blocks of 2 ms the ring is silence.
    const down = ok(addBloomPoint(p, id, mid, "dampers", 28_800, 0, { from: 0, to: RATE }));
    expect(k(down)).not.toBe(k(p));
    const stats = new Map();
    const out = renderClipFx(engine, down, down.tracks[0]!, down.tracks[0]!.clips[0]!, sources, stats)!;
    expect(peak(stats.get(mid).wet, 28_800 + 6 * 96, out[0]!.length)).toBe(0);
    expect(peak(out[0]!, 28_800 + 6 * 96, out[0]!.length)).toBe(0);
    expect(peak(stats.get(mid).wet, 24_000, 28_800)).toBeGreaterThan(1e-3);
    // The decay lane's last point sets the ring: 0 (0.1 s) holds after its point.
    const short = ok(addBloomPoint(p, id, mid, "decay", 9_600, 0, { from: 0, to: RATE }));
    const s2 = renderClipFx(engine, short, short.tracks[0]!, short.tracks[0]!.clips[0]!, sources)!;
    expect(s2[0]!.length).toBe(RATE + Math.round(0.1 * RATE));
    // No string on: nothing rings, and the clip plays at (1 − wet/dry).
    const none = ok(setBloomLoom(p, id, mid, { strings: "0".repeat(88) }));
    const st3 = new Map();
    const s3 = renderClipFx(engine, none, none.tracks[0]!, none.tracks[0]!.clips[0]!, sources, st3)!;
    expect(st3.get(mid).resonators).toBe(0);
    expect(peak(st3.get(mid).wet, 0, s3[0]!.length)).toBe(0);
  });

  it("keeps a clip's lanes on its audio: moving it leaves the cache, trimming its head keeps the dampers on the same note", async () => {
    const { addBloomPoint } = await import("@md/project");
    const { p, id, mid, sources } = await loom(false);
    const k = (x: Project) => clipFxKey(x, x.tracks[0]!, x.tracks[0]!.clips[0]!, 1);
    // Dampers down at source sample 28_800 (0.6 s into the recording).
    const down = ok(addBloomPoint(p, id, mid, "dampers", 28_800, 0, { from: 0, to: RATE }));
    const render = (x: Project, st?: Map<string, unknown>) => renderClipFx(engine, x, x.tracks[0]!, x.tracks[0]!.clips[0]!, sources, st as never)!;
    const base = render(down);
    // Moved later on the timeline: the lanes go with it, so the cache is the one it had.
    const moved = ok(moveClip(down, id, 96_000));
    expect(bloomLaneOrigin(moved, moved.tracks[0]!.clips[0]!, mid, 96_000)).toBe(0);
    expect(k(moved)).toBe(k(down));
    expect(render(moved)[0]).toEqual(base[0]);
    // The head trimmed by 0.2 s: the buffer starts at source sample 9_600, so the dampers go down
    // 19_200 samples into it, still at 0.6 s of the recording.
    const trimmed = ok(trimStart(down, id, 4_800 + 9_600));
    const c = trimmed.tracks[0]!.clips[0]!;
    expect([c.start, c.sourceStart]).toEqual([14_400, 9_600]);
    expect(bloomLaneOrigin(trimmed, c, mid, c.start)).toBe(9_600);
    expect(k(trimmed)).not.toBe(k(down));
    const st = new Map<string, { wet: Float32Array }>();
    const out = render(trimmed, st);
    expect(peak(st.get(mid)!.wet, 19_200 - 2 * 96, 19_200)).toBeGreaterThan(1e-3);
    expect(peak(st.get(mid)!.wet, 19_200 + 6 * 96, out[0]!.length)).toBe(0);
  });
});

describe("Bloom after the owner's Loom B artifact on a set", () => {
  it("reads its lanes on the timeline over the whole set: a point under one clip stops only that clip's ring", async () => {
    const { addBloomPoint } = await import("@md/project");
    let p = createProject(RATE);
    const s = addSource(p, { name: "Keys", fingerprint: "bs", length: RATE as never, channels: 1 });
    p = ok(s);
    const t = addTrack(p, "Keys");
    p = ok(t);
    // Clip A: the pluck's first half second at 0. Clip B: the same half second at 3 s.
    const a = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0, 0, RATE / 2);
    p = ok(a);
    const b = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 3 * RATE, 0, RATE / 2);
    p = ok(b);
    const x = new Float32Array(RATE);
    for (let i = 0; i < RATE / 2; i++) x[i] = 0.2 * (1 - i / (RATE / 2)) * engine.sine(i, 440, RATE);
    const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(x)] }]]);
    p = ok(makeSet(p, [a.ok ? a.id! : "", b.ok ? b.id! : ""], 1));
    const set = p.sets[0]!;
    const e = addEffect(p, set.id, "bloom");
    p = withHostAutoGain(ok(e), set.id, false);
    const mid = e.ok ? e.id! : "";
    const tr = () => p.tracks[0]!;
    const clipA = () => tr().clips.find((c) => c.id === (a.ok ? a.id : ""))!;
    const clipB = () => tr().clips.find((c) => c.id === (b.ok ? b.id : ""))!;
    expect(bloomLaneOrigin(p, clipB(), mid, 3 * RATE)).toBe(3 * RATE);
    const freeA = renderClipFx(engine, p, tr(), clipA(), sources)!;
    const freeB = renderClipFx(engine, p, tr(), clipB(), sources)!;
    // Clip A's ring is over (0.5 s + 1.51 s) before the dampers go down at 3.2 s.
    expect(freeA[0]!.length).toBeLessThan(3 * RATE);
    const down = ok(addBloomPoint(p, set.id, mid, "dampers", 3 * RATE + 9_600, 0, { from: 0, to: 3 * RATE + RATE / 2 }));
    p = down;
    expect(renderClipFx(engine, p, tr(), clipA(), sources)![0]).toEqual(freeA[0]);
    const st = new Map<string, { wet: Float32Array }>();
    const outB = renderClipFx(engine, p, tr(), clipB(), sources, st as never)!;
    expect(outB[0]!.subarray(0, 9_600)).toEqual(freeB[0]!.subarray(0, 9_600));
    expect(peak(st.get(mid)!.wet, 9_600 + 6 * 96, outB[0]!.length)).toBe(0);
    // Moving clip B moves it under the lane: the cache follows the timeline.
    const k = (x: Project) => clipFxKey(x, x.tracks[0]!, x.tracks[0]!.clips.find((c) => c.id === clipB().id)!, 1);
    const later = ok(moveClip(p, clipB().id, 3 * RATE + 4_800));
    expect(k(later)).not.toBe(k(p));
    const st2 = new Map<string, { wet: Float32Array }>();
    renderClipFx(engine, later, later.tracks[0]!, later.tracks[0]!.clips.find((c) => c.id === clipB().id)!, sources, st2 as never);
    expect(peak(st2.get(mid)!.wet, 4_800 - 2 * 96, 4_800)).toBeGreaterThan(1e-3);
    expect(peak(st2.get(mid)!.wet, 4_800 + 6 * 96, st2.get(mid)!.wet.length)).toBe(0);
  });
});

describe("the Noise editor on a set (owner's notes, 2026-12-09)", () => {
  it("works in timeline samples over the whole set: a sample in one clip cleans the other", async () => {
    const { setNoiseAreas } = await import("@md/project");
    let p = createProject(RATE);
    const n = RATE * 2;
    const s = addSource(p, { name: "Voice", fingerprint: "sv", length: n as never, channels: 1 });
    p = ok(s);
    const t = addTrack(p, "Voice");
    p = ok(t);
    // Clip A: source 0–1 s at 1 s (hum only). Clip B: source 1–2 s at 3 s (hum and a 300 Hz note).
    const a = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", RATE, 0, RATE);
    p = ok(a);
    const b = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 3 * RATE, RATE, RATE);
    p = ok(b);
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = 0.05 * engine.sine(i, 1000, RATE) + (i >= RATE ? 0.3 * engine.sine(i, 300, RATE) : 0);
    const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(x)] }]]);
    p = ok(makeSet(p, [a.ok ? a.id! : "", b.ok ? b.id! : ""], 1));
    const set = p.sets[0]!;
    const e = addEffect(p, set.id, "noise");
    p = ok(e);
    // The noise sample is clip A's stretch, in timeline samples (1.0–1.9 s).
    p = ok(setNoiseAreas(p, set.id, e.ok ? e.id! : "", [{ kind: "noise", from: RATE as never, to: (RATE * 1.9) as never, low: 20, high: 22_000 }]));
    const out = renderMix(engine, p, withCaches(p, sources), 0, RATE * 5).l;
    const dry = renderMix(engine, ok(setModuleBypass(p, set.id, e.ok ? e.id! : "", true)), sources, 0, RATE * 5).l;
    // The hum inside clip B (3.2–3.8 s on the timeline, source = timeline − 2 s).
    const hum = (y: Float32Array) => {
      let re = 0;
      let im = 0;
      for (let i = 3.2 * RATE; i < 3.8 * RATE; i++) {
        const ph = (2 * Math.PI * 1000 * (i - 2 * RATE)) / RATE;
        re += y[i]! * Math.cos(ph);
        im += y[i]! * Math.sin(ph);
      }
      return Math.hypot(re, im);
    };
    expect(20 * Math.log10(hum(dry) / hum(out))).toBeGreaterThanOrEqual(12);
    // Moving clip A changes clip B's cache key: B learns from A's audio.
    const tr = p.tracks[0]!;
    const bClip = tr.clips.find((c) => c.id === (b.ok ? b.id : ""))!;
    const moved = ok(moveClip(p, a.ok ? a.id! : "", RATE / 2));
    expect(clipFxKey(moved, moved.tracks[0]!, moved.tracks[0]!.clips.find((c) => c.id === bClip.id)!, 1)).not.toBe(clipFxKey(p, tr, bClip, 1));
    // So does a fade on clip A: the sample B learns from is A as it plays.
    const faded = { ...p, tracks: p.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (c.id === (a.ok ? a.id : "") ? { ...c, fadeIn: (RATE / 4) as never } : c)) })) };
    expect(clipFxKey(faded, faded.tracks[0]!, faded.tracks[0]!.clips.find((c) => c.id === bClip.id)!, 1)).not.toBe(clipFxKey(p, tr, bClip, 1));
  });
});
