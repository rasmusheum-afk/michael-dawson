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
    // The set's members on one channel run it wholesale (owner's list, 2026-12-20): the first
    // one's render holds both, and the second has none of its own.
    const k = clipFxKey(q, q.tracks[0]!, ca!, 1);
    expect(clipFxKey(q, q.tracks[0]!, cb!, 1)).toBeNull();
    // One change to the set's EQ changes that render.
    const r = ok(setEqBands(q, s.ok ? s.id! : "", e.ok ? e.id! : "", [{ kind: "peaking", freq: 100, q: 1, gainDb: 6, on: true }]));
    expect(clipFxKey(r, r.tracks[0]!, r.tracks[0]!.clips[0]!, 1)).not.toBe(k);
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

describe("Pitch on a clip: the Pitch guide (owner's notes, 2026-12-19)", () => {
  /** A 1.2 s voice-like tone (five harmonics) 30 cents sharp of A3, in a 2 s source, placed at
   *  0.25 s; with a melody lane holding A3 under the tone when `lane`. */
  async function voice(lane = true) {
    const { addMelodyLane } = await import("@md/project");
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
    if (lane) p = ok(addMelodyLane(p, "Lead", [{ key: 57, start: 12_000 + 24_000, length: 57_600 }]));
    const e = addEffect(p, c.ok ? c.id! : "", "pitch");
    p = ok(e);
    return { p, id: c.ok ? c.id! : "", mid: e.ok ? e.id! : "", sources, x };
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

  const cents = (f: number, ref: number) => 1200 * Math.log2(f / ref);
  const rms = (y: Float32Array, from: number, to: number) => {
    let e = 0;
    for (let i = Math.round(from * RATE); i < Math.round(to * RATE); i++) e += y[i]! ** 2;
    return Math.sqrt(e / (Math.round(to * RATE) - Math.round(from * RATE)));
  };

  it("with no melody lane, changes nothing and still reads the sung pitch", async () => {
    const { p, mid, sources, x } = await voice(false);
    const t = p.tracks[0]!;
    const stats = new Map();
    const out = renderClipFx(engine, p, t, t.clips[0]!, sources, stats)![0]!;
    let diff = 0;
    for (let i = 0; i < 90_000; i++) diff = Math.max(diff, Math.abs(out[i]! - x[i]!));
    expect(diff).toBeLessThan(1e-6);
    const st = stats.get(mid);
    expect(st.kind).toBe("pitch");
    // Readings every 6 ms, from the clip's start on the timeline.
    expect(st.hop).toBe(288);
    expect(st.origin).toBe(12_000);
    const at = (s: number) => st.sung[Math.round((s * RATE + 12_000 - st.origin) / st.hop)];
    expect(Math.abs(at(1.0) - 5730)).toBeLessThan(3);
    expect(Number.isNaN(at(0.2))).toBe(true);
  });

  it("Auto-Wow at full speed pulls the note onto the melody and reports before and after", async () => {
    const { setPitch } = await import("@md/project");
    const v = await voice();
    const p = ok(setPitch(v.p, v.id, v.mid, { mode: "wow", speed: 1, leaveCents: 0 }));
    const t = p.tracks[0]!;
    const stats = new Map();
    const out = renderClipFx(engine, p, t, t.clips[0]!, v.sources, stats)![0]!;
    expect(Math.abs(cents(fundamental(out, 0.9, 1.4, 200, 240), 220))).toBeLessThan(4);
    const st = stats.get(v.mid);
    expect(Math.abs(st.before[0] - 30)).toBeLessThan(3);
    expect(Math.abs(st.after[0])).toBeLessThan(4);
    expect(st.phrases.length).toBe(1);
    expect(st.phrases[0].wow).toBe(true);
  });

  it("Tune by ear moves a note's target by its trim", async () => {
    const { setPitch } = await import("@md/project");
    const v = await voice();
    const p = ok(setPitch(v.p, v.id, v.mid, { mode: "wow", speed: 1, leaveCents: 0, trims: [{ at: 36_000, key: 57, cents: 12 }] }));
    const t = p.tracks[0]!;
    const out = renderClipFx(engine, p, t, t.clips[0]!, v.sources)![0]!;
    expect(Math.abs(cents(fundamental(out, 0.9, 1.4, 200, 240), 220) - 12)).toBeLessThan(4);
  });

  it("Auto-Dip leaves the pitch and turns the note down by how far off it is", async () => {
    const { setPitch } = await import("@md/project");
    const v = await voice();
    const p = ok(setPitch(v.p, v.id, v.mid, { mode: "dip", intensity: 1 }));
    const t = p.tracks[0]!;
    const stats = new Map();
    const out = renderClipFx(engine, p, t, t.clips[0]!, v.sources, stats)![0]!;
    expect(Math.abs(cents(fundamental(out, 0.9, 1.4, 200, 240), 220) - 30)).toBeLessThan(3);
    const st = stats.get(v.mid);
    expect(st.dipped).toBeGreaterThan(0);
    expect(st.deepest).toBeGreaterThan(1);
    expect(rms(out, 0.9, 1.4)).toBeLessThan(rms(v.x, 0.9, 1.4) * 0.9);
  });

  it("gives the render a note outside its window when that note glides into one inside", async () => {
    const { addMelodyLane, newGlide, PITCH_DEFAULTS } = await import("@md/project");
    const { guideNotes } = await import("./clipfx.ts");
    const a = { key: 57, start: 0, length: 96_000 };
    const b = { key: 60, start: 100_000, length: 48_000 };
    const p = ok(addMelodyLane(createProject(RATE), "Lead", [{ ...a, glide: newGlide(a, b, RATE) }, b]));
    const m = { id: "m", kind: "pitch" as const, bypass: false, ...PITCH_DEFAULTS, trims: [] };
    // A window from 3.2 s: its 1 s of pad reaches back to 2.2 s, past A's end at 2 s, so only B
    // is inside; A comes too because it glides into B.
    const given = guideNotes(p, m, 153_600, 48_000);
    expect(given.map((n) => n.cents)).toEqual([5700, 6000]);
    expect(given[0]!.glide).not.toBeNull();
  });

  it("refuses values out of range in words and changes nothing", async () => {
    const { setPitch } = await import("@md/project");
    const v = await voice();
    const r = setPitch(v.p, v.id, v.mid, { intensity: 2 });
    expect(r.ok ? "" : r.reason).toBe("Intensity goes from 0 to 100 %.");
    const w = setPitch(v.p, v.id, v.mid, { mode: "loud" as never });
    expect(w.ok ? "" : w.reason).toBe("The Pitch guide works as Auto-Dip, Auto-Wow or Pivot.");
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
    // The set runs wholesale (owner's list, 2026-12-20): clip A, first on the channel, renders
    // both clips and the gap between them; clip B renders nothing of its own.
    expect(renderClipFx(engine, p, tr(), clipB(), sources)).toBeNull();
    const free = renderClipFx(engine, p, tr(), clipA(), sources)!;
    expect(free[0]!.length).toBeGreaterThan(3 * RATE + RATE / 2);
    // Dampers down 0.2 s into clip B, on the timeline: the ring stops there and nowhere before.
    const down = ok(addBloomPoint(p, set.id, mid, "dampers", 3 * RATE + 9_600, 0, { from: 0, to: 3 * RATE + RATE / 2 }));
    p = down;
    const st = new Map<string, { wet: Float32Array }>();
    const out = renderClipFx(engine, p, tr(), clipA(), sources, st as never)!;
    expect(out[0]!.subarray(0, 3 * RATE + 9_600)).toEqual(free[0]!.subarray(0, 3 * RATE + 9_600));
    expect(peak(st.get(mid)!.wet, 3 * RATE + 9_600 + 6 * 96, out[0]!.length)).toBe(0);
    // Moving clip B moves it under the lane: the render follows the timeline.
    const k = (x: Project) => clipFxKey(x, x.tracks[0]!, x.tracks[0]!.clips.find((c) => c.id === clipA().id)!, 1);
    const later = ok(moveClip(p, clipB().id, 3 * RATE + 4_800));
    expect(k(later)).not.toBe(k(p));
    const st2 = new Map<string, { wet: Float32Array }>();
    renderClipFx(engine, later, later.tracks[0]!, later.tracks[0]!.clips.find((c) => c.id === clipA().id)!, sources, st2 as never);
    expect(peak(st2.get(mid)!.wet, 3 * RATE + 9_600 - 2 * 96, 3 * RATE + 9_600)).toBeGreaterThan(1e-3);
    expect(peak(st2.get(mid)!.wet, 3 * RATE + 9_600 + 6 * 96, st2.get(mid)!.wet.length)).toBe(0);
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
    // The set runs wholesale (owner's list, 2026-12-20): clip A's render holds clip B too, so
    // moving B or fading it changes A's key, and B has no render of its own.
    const tr = p.tracks[0]!;
    const aClip = tr.clips.find((c) => c.id === (a.ok ? a.id : ""))!;
    const bClip = tr.clips.find((c) => c.id === (b.ok ? b.id : ""))!;
    expect(clipFxKey(p, tr, bClip, 1)).toBeNull();
    const moved = ok(moveClip(p, bClip.id, 3 * RATE + RATE / 2));
    expect(clipFxKey(moved, moved.tracks[0]!, moved.tracks[0]!.clips.find((c) => c.id === aClip.id)!, 1)).not.toBe(clipFxKey(p, tr, aClip, 1));
    const faded = { ...p, tracks: p.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (c.id === bClip.id ? { ...c, fadeIn: (RATE / 4) as never } : c)) })) };
    expect(clipFxKey(faded, faded.tracks[0]!, faded.tracks[0]!.clips.find((c) => c.id === aClip.id)!, 1)).not.toBe(clipFxKey(p, tr, aClip, 1));
  });
});

describe("Bloom's Follow chords (owner's list, 2026-12-20)", () => {
  it("rings the chord lane's notes, keeps a shared note through a change, damps the rest and every string where the lane is empty", async () => {
    const { setChords, setBloomFollow } = await import("@md/project");
    let p = createProject(RATE);
    const s = addSource(p, { name: "Keys", fingerprint: "bf", length: RATE as never, channels: 1 });
    p = ok(s);
    const t = addTrack(p, "Keys");
    p = ok(t);
    // An A4 and a C#5 for half a second.
    const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0, 0, RATE / 2);
    p = ok(c);
    const x = new Float32Array(RATE);
    for (let i = 0; i < RATE / 2; i++) x[i] = 0.2 * engine.sine(i, 440, RATE) + 0.2 * engine.sine(i, 554.365, RATE);
    const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(x)] }]]);
    // A for a second, A minor for a second, then nothing.
    p = ok(setChords(p, [{ start: 0, length: RATE, symbol: "A" }, { start: RATE, length: RATE, symbol: "Am" }]));
    const e = addEffect(p, c.ok ? c.id! : "", "bloom");
    p = withHostAutoGain(ok(e), c.ok ? c.id! : "", false);
    const clip = () => p.tracks[0]!.clips[0]!;
    // A new Bloom follows the chords, since the lane holds some.
    expect((clip().effects[0] as { loom?: { follow?: boolean } }).loom?.follow).toBe(true);
    const st = new Map<string, { wet: Float32Array }>();
    renderClipFx(engine, p, p.tracks[0]!, clip(), sources, st as never);
    const wet = st.get(e.ok ? e.id! : "")!.wet;
    const tone = (f: number, a: number, b: number) => {
      let re = 0;
      let im = 0;
      for (let i = a; i < b; i++) {
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - a)) / (b - a));
        re += w * wet[i]! * Math.cos((2 * Math.PI * f * i) / RATE);
        im += w * wet[i]! * Math.sin((2 * Math.PI * f * i) / RATE);
      }
      return Math.hypot(re, im);
    };
    // Before the change both ring; after it A (common to A and Am) rings on, C# is damped.
    // (What is left near C#5 is A2's fifth partial at 550 Hz, still ringing.)
    expect(tone(554.365, 0.8 * RATE, RATE)).toBeGreaterThan(20 * tone(554.365, 1.05 * RATE, 1.25 * RATE));
    // A rings on just as with A major's strings held throughout.
    const { setBloomStrings, chordStrings, parseChord } = await import("@md/project");
    const held = ok(setBloomStrings(ok(setBloomFollow(p, clip().id, e.ok ? e.id! : "", false)), clip().id, e.ok ? e.id! : "", chordStrings(parseChord("A")!)));
    const st2 = new Map<string, { wet: Float32Array }>();
    renderClipFx(engine, held, held.tracks[0]!, held.tracks[0]!.clips[0]!, sources, st2 as never);
    const wetHeld = st2.get(e.ok ? e.id! : "")!.wet;
    const toneOf = (y: Float32Array, f: number, a: number, b: number) => {
      let re = 0;
      let im = 0;
      for (let i = a; i < b; i++) {
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - a)) / (b - a));
        re += w * y[i]! * Math.cos((2 * Math.PI * f * i) / RATE);
        im += w * y[i]! * Math.sin((2 * Math.PI * f * i) / RATE);
      }
      return Math.hypot(re, im);
    };
    expect(tone(440, 1.05 * RATE, 1.25 * RATE) / toneOf(wetHeld, 440, 1.05 * RATE, 1.25 * RATE)).toBeCloseTo(1, 1);
    // After the last chord the lane is empty: every string is damped.
    expect(peak(wet, 2 * RATE + RATE / 20, wet.length)).toBe(0);
    // The chord lane is part of the render's key; turned off, the chords no longer matter.
    const key = clipFxKey(p, p.tracks[0]!, clip(), 1);
    const moved = ok(setChords(p, [{ start: 0, length: RATE, symbol: "A" }, { start: RATE, length: RATE, symbol: "C" }]));
    expect(clipFxKey(moved, moved.tracks[0]!, moved.tracks[0]!.clips[0]!, 1)).not.toBe(key);
    const off = ok(setBloomFollow(p, clip().id, e.ok ? e.id! : "", false));
    const offMoved = ok(setChords(off, [{ start: 0, length: RATE, symbol: "C" }]));
    expect(clipFxKey(off, off.tracks[0]!, off.tracks[0]!.clips[0]!, 1)).toBe(clipFxKey(offMoved, offMoved.tracks[0]!, offMoved.tracks[0]!.clips[0]!, 1));
  });
});
