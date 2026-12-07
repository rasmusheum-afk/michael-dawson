import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addEffect, addSource, addTrack, createProject, effectsOf, fxSourceId, makeSet, moveClip, placeClip, setEqBands, setModuleBypass, setReverb, type Edit, type Project } from "@md/project";
import { clipFxKey, clipFxSpan, renderClipFx } from "./clipfx.ts";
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

  it("refuses the Noise editor on a set whose members sit at different places in their recording, and changes nothing", () => {
    const { p, a, b } = setup();
    const q = ok(makeSet(p, [a, b], 2, "Bass notes"));
    const e = addEffect(q, q.sets[0]!.id, "noise");
    expect(e.ok).toBe(false);
    expect(!e.ok && e.reason).toMatch(/one recording/);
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
    expect(r.ok ? "" : r.reason).toBe("In this version a clip or set takes the Noise editor, EQ or Reverb.");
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
    const moved = ok(moveClip(p, id, 48_000));
    const tr = moved.tracks[0]!;
    expect(clipFxKey(moved, tr, tr.clips[0]!, 1)).toBe(clipFxKey(p, p.tracks[0]!, p.tracks[0]!.clips[0]!, 1));
  });
});
