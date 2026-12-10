import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addSource, addTrack, createProject, cutClip, findClip, healCut, moveClip, placeClip, pullFade, putTake, setFade, setFromArea, stepTake, trimEnd, trimStart, type Edit, type Project } from "@md/project";
import { clickBeats, renderMix, type SourceAudio } from "./mix.ts";
import { resolveTrack } from "@md/project";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

const RATE = 48_000;

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

/** A 100 Hz sine at half scale through the engine's own sine, so the source is the same everywhere. */
function sineSource(n: number): Float32Array {
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = 0.5 * engine.sine(i, 100, RATE);
  return a;
}

function setup(len = RATE * 2) {
  let p = createProject(RATE);
  const s = addSource(p, { name: "Bass", fingerprint: "f", length: len as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Bass");
  p = ok(t);
  const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0);
  p = ok(c);
  const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(sineSource(len))] }]]);
  return { p, clip: c.ok ? c.id! : "", sources };
}

function bits(a: Float32Array): string {
  return engine.hash(a);
}

describe("rendering the mix", () => {
  it("a healed cut renders bit-identical to the original", () => {
    const { p, clip, sources } = setup();
    const before = renderMix(engine, p, sources, 0, RATE * 2);
    const cut = cutClip(p, clip, 31_234);
    const q = ok(cut);
    const pieces = renderMix(engine, q, sources, 0, RATE * 2);
    expect(bits(pieces.l)).toBe(bits(before.l));
    const healed = ok(healCut(q, clip, cut.ok ? cut.id! : ""));
    expect(bits(renderMix(engine, healed, sources, 0, RATE * 2).l)).toBe(bits(before.l));
  });

  it("a clip trimmed in and out again plays its revealed audio, not silence (interface review, 2026-12-10)", () => {
    const { p, clip, sources } = setup();
    const back = ok(trimStart(ok(trimStart(p, clip, 28_800)), clip, 14_400));
    const once = ok(trimStart(p, clip, 14_400));
    const y = renderMix(engine, back, sources, 0, RATE * 2).l;
    // The same bits as a clip trimmed straight to that edge, and the revealed stretch is heard.
    expect(bits(y)).toBe(bits(renderMix(engine, once, sources, 0, RATE * 2).l));
    let e = 0;
    for (let i = 15_000; i < 28_800; i++) e += y[i]! * y[i]!;
    expect(Math.sqrt(e / (28_800 - 15_000))).toBeGreaterThan(0.2);
  });

  it("a cut piece trimmed in and back out to its cut is a join again: the same bits as the uncut clip (rule 3)", () => {
    const { p, clip, sources } = setup();
    const before = renderMix(engine, p, sources, 0, RATE * 2);
    const q = ok(cutClip(p, clip, 31_234));
    const back = ok(trimEnd(ok(trimEnd(q, clip, 20_000)), clip, 31_234));
    expect(bits(renderMix(engine, back, sources, 0, RATE * 2).l)).toBe(bits(before.l));
  });

  it("a magic crossfade's three tied clips meet sample-exactly with no fade: the same bits as one clip (p. 30)", () => {
    const { p, clip, sources } = setup();
    const c = p.tracks[0]!.clips[0]!;
    const S = 36_000;
    const E = 60_001; // an odd length, so rounding would show
    const whole = sineSource(RATE * 2);
    const m = "mxf:m1";
    const tied = new Map(sources);
    tied.set(m, { channels: [engine.load(whole.slice(S, E))] });
    const clips = [
      { ...c, length: S as never, joinNext: "m1" },
      { ...c, id: "m1", source: m, start: S as never, sourceStart: 0 as never, length: (E - S) as never, joinNext: "b1" },
      { ...c, id: "b1", start: E as never, sourceStart: E as never, length: (RATE * 2 - E) as never, joinNext: null },
    ];
    const q: Project = { ...p, tracks: [{ ...p.tracks[0]!, clips }] };
    const pieces = resolveTrack(q.tracks[0]!, RATE);
    expect(pieces.map((x) => [x.clip, x.fadeIn, x.fadeOut])).toEqual([[clip, pieces[0]!.fadeIn, 0], ["m1", 0, 0], ["b1", 0, pieces[2]!.fadeOut]]);
    expect(bits(renderMix(engine, q, tied, 0, RATE * 2).l)).toBe(bits(renderMix(engine, p, sources, 0, RATE * 2).l));
  });

  it("renders the same bits for a window as for the whole", () => {
    const { p, sources } = setup();
    const whole = renderMix(engine, p, sources, 0, RATE * 2);
    const part = renderMix(engine, p, sources, 10_000, 5_000);
    expect(bits(part.r)).toBe(bits(whole.r.slice(10_000, 15_000)));
  });

  it("leaves no step larger than a click at any boundary after random edits", () => {
    const { p: start, clip, sources } = setup();
    let p = start;
    let seed = 7;
    const r = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31);
    for (let i = 0; i < 200; i++) {
      const ids = p.tracks[0]!.clips.map((c) => c.id);
      const id = ids[Math.floor(r() * ids.length)] ?? clip;
      const c = findClip(p, id)!.clip;
      const at = c.start + Math.floor(r() * c.length);
      const k = Math.floor(r() * 5);
      const e = k === 0 ? cutClip(p, id, at) : k === 1 ? moveClip(p, id, Math.floor(r() * RATE * 3)) : k === 2 ? trimStart(p, id, at) : k === 3 ? trimEnd(p, id, at + 1) : setFade(p, id, "in", Math.floor(r() * 2_000));
      if (e.ok) p = e.project;
    }
    const mix = renderMix(engine, p, sources, 0, RATE * 5);
    // A 100 Hz sine at half scale moves by at most 0.0066 per sample, panned by 0.707. Overlaps
    // can sum two pieces, so the bound is twice that with room to spare, far below a click.
    let worst = 0;
    for (let i = 1; i < mix.l.length; i++) worst = Math.max(worst, Math.abs(mix.l[i]! - mix.l[i - 1]!));
    expect(worst).toBeLessThan(0.02);
  });

  it("pans a mono channel with equal power and honours mute and solo", () => {
    const { p, sources } = setup();
    const centre = renderMix(engine, p, sources, 0, 4_800);
    const peak = (a: Float32Array) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(peak(centre.l)).toBeCloseTo(0.5 * Math.SQRT1_2, 2);
    const muted = { ...p, tracks: [{ ...p.tracks[0]!, mute: true }] };
    expect(peak(renderMix(engine, muted, sources, 0, 4_800).l)).toBe(0);
    const soloedAndMuted = { ...p, tracks: [{ ...p.tracks[0]!, mute: true, solo: true }] };
    expect(peak(renderMix(engine, soloedAndMuted, sources, 0, 4_800).l)).toBeGreaterThan(0.3);
  });
});

describe("overlaps", () => {
  it("a take with a long fade over a clip makes no level dip anywhere in the fade (p. 39)", () => {
    const { p: base, sources } = setup();
    const src = base.pool[0]!.id;
    const track = base.tracks[0]!.id;
    // The clip runs to 1.5 s; the take, the same material in time, comes in at 1 s: a 500 ms fade.
    let p = ok(trimEnd(base, base.tracks[0]!.clips[0]!.id, 72_000));
    p = ok(placeClip(p, track, src, 48_000, 48_000, 48_000));
    const take = p.tracks[0]!.clips[1]!.id;
    p = ok(setFade(p, take, "in", 24_000));
    const pieces = resolveTrack(p.tracks[0]!, RATE);
    expect(pieces.map((x) => [x.fadeIn, x.fadeOut])).toEqual([[480, 24_000], [24_000, 480]]);
    const out = renderMix(engine, p, sources, 0, RATE * 2).l;
    // The level is read as the peak of each 100 Hz cycle (480 samples), from before the fade to after it.
    const peakAt = (c: number) => {
      let peak = 0;
      for (let i = c; i < c + 480; i++) peak = Math.max(peak, Math.abs(out[i]!));
      return peak;
    };
    const steady = peakAt(19_200);
    expect(steady).toBeGreaterThan(0.3);
    for (let c = 40_320; c < 90_000; c += 480) expect(peakAt(c), `cycle at ${c}`).toBeGreaterThanOrEqual(steady * 0.999);
  });

  it("a fade pulled inwards is silence and then the ramp, the same bits as the clip trimmed to the ramp", () => {
    const { p: base, clip, sources } = setup();
    const offset = ok(setFade(ok(pullFade(base, clip, "in", "outer", 9_600)), clip, "in", 4_800));
    const trimmed = ok(setFade(ok(trimStart(base, clip, 9_600)), clip, "in", 4_800));
    const a = renderMix(engine, offset, sources, 0, RATE * 2).l;
    const b = renderMix(engine, trimmed, sources, 0, RATE * 2).l;
    expect(bits(a)).toBe(bits(b));
    expect(Math.max(...a.subarray(0, 9_600).map(Math.abs))).toBe(0);
  });

  it("a fade-out pulled inwards is the ramp and then silence, the same bits as the clip trimmed to the ramp", () => {
    const { p: base, clip, sources } = setup();
    const c = base.tracks[0]!.clips[0]!;
    const end = c.start + c.length;
    const offset = ok(setFade(ok(pullFade(base, clip, "out", "outer", end - 9_600)), clip, "out", 4_800));
    const trimmed = ok(setFade(ok(trimEnd(base, clip, end - 9_600)), clip, "out", 4_800));
    const a = renderMix(engine, offset, sources, 0, RATE * 2).l;
    const b = renderMix(engine, trimmed, sources, 0, RATE * 2).l;
    expect(bits(a)).toBe(bits(b));
    expect(Math.max(...a.subarray(end - 9_600, end).map(Math.abs))).toBe(0);
  });

  it("crossfades a clip with the earlier clip that ends latest, not only its neighbour", () => {
    const { p: base, sources } = setup();
    // A long clip from 0, a short one inside it, and a third that starts inside the long one.
    const src = base.pool[0]!.id;
    const track = base.tracks[0]!.id;
    let p = ok(trimEnd(base, base.tracks[0]!.clips[0]!.id, 48_000));
    p = ok(placeClip(p, track, src, 10_000, 10_000, 5_000));
    p = ok(placeClip(p, track, src, 40_000, 40_000, 20_000));
    const pieces = resolveTrack(p.tracks[0]!, RATE);
    const third = pieces.find((x) => x.start === 40_000)!;
    const first = pieces.find((x) => x.start === 0)!;
    expect(third.fadeIn).toBe(8_000);
    expect(third.fadeInShape).toBe("root");
    expect(first.fadeOut).toBe(8_000);
  });

  it("a set made from an area plays bit-for-bit as before (p. 34)", () => {
    const { p: one, sources } = setup();
    const t = addTrack(one, "Keys");
    const base = ok(placeClip(ok(t), t.ok ? t.id! : "", one.pool[0]!.id, 4_800));
    const q = ok(setFromArea(base, 0, 1, 24_000, 48_000, 1));
    expect(q.tracks.map((x) => x.clips.length)).toEqual([3, 3]);
    const a = renderMix(engine, base, sources, 0, RATE * 2).l;
    const b = renderMix(engine, q, sources, 0, RATE * 2).l;
    expect(bits(b)).toBe(bits(a));
  });

  describe("takes put into a channel (pp. 30–31)", () => {
    // The family's take is the same material at the same place, so any dip would be the fades'.
    function withFamily() {
      const { p: base, sources } = setup();
      const orig = base.pool[0]!;
      let p: Project = { ...base, tracks: base.tracks.map((t) => ({ ...t, family: "bass" })) };
      const s = addSource(p, { name: "Bass take 2", fingerprint: "f2", length: orig.length, channels: 1, family: "bass", synced: true });
      p = ok(s);
      const id = s.ok ? s.id! : "";
      const m = new Map(sources);
      m.set(id, sources.get(orig.id)!);
      return { p, sources: m, take: id };
    }
    const peaks = (out: Float32Array) => (c: number) => {
      let peak = 0;
      for (let i = c; i < c + 480; i++) peak = Math.max(peak, Math.abs(out[i]!));
      return peak;
    };

    it("a long fade on a take is a true crossfade with the clip beneath: no dip", () => {
      const { p: base, sources, take } = withFamily();
      let p = ok(putTake(base, 0, 48_000, 72_000, take));
      const k = p.tracks[0]!.takes[0]!.id;
      p = ok(setFade(p, k, "in", 12_000));
      p = ok(setFade(p, k, "out", 12_000));
      const out = renderMix(engine, p, sources, 0, RATE * 2).l;
      const at = peaks(out);
      const steady = at(19_200);
      for (let c = 40_320; c < 86_000; c += 480) expect(at(c), `cycle at ${c}`).toBeGreaterThanOrEqual(steady * 0.999);
    });

    it("neighbouring takes of one recording meet as a join: no fade between them and no dip", () => {
      const { p: base, sources, take } = withFamily();
      let p = ok(putTake(base, 0, 24_000, 48_000, take));
      p = ok(putTake(p, 0, 48_000, 72_000, take));
      const pieces = resolveTrack(p.tracks[0]!, RATE);
      // Their source windows meet exactly, so they play as one take: 10 ms at the outer edges only.
      expect(pieces.filter((x) => x.clip.startsWith("k")).map((x) => [x.fadeIn, x.fadeOut])).toEqual([[480, 0], [0, 480]]);
      const out = renderMix(engine, p, sources, 0, RATE * 2).l;
      const at = peaks(out);
      const steady = at(9_600);
      for (let c = 20_160; c < 76_000; c += 480) expect(at(c), `cycle at ${c}`).toBeGreaterThanOrEqual(steady * 0.999);
    });

    it("a take put in at a cut point, or ending at one, crossfades with no click and no dip", () => {
      const { p: base, sources, take } = withFamily();
      const clip = base.tracks[0]!.clips[0]!.id;
      let p = ok(cutClip(base, clip, 48_000));
      p = ok(putTake(p, 0, 48_000, 72_000, take)); // starts at the cut
      p = ok(putTake(p, 0, 12_000, 48_000, take)); // ends at it
      const out = renderMix(engine, p, sources, 0, RATE * 2).l;
      const at = peaks(out);
      const steady = at(2_400);
      for (let c = 4_800; c < 80_000; c += 480) expect(at(c), `cycle at ${c}`).toBeGreaterThanOrEqual(steady * 0.999);
    });

    it("Back to the original sounds bit-identical to never having taken", () => {
      const { p: base, sources } = withFamily();
      const down = stepTake(base, 0, 24_000, 48_000, 1);
      expect(down.label).toBe("Take: Bass take 2");
      const back = stepTake(ok(down.edit), 0, 24_000, 48_000, -1);
      expect(back.label).toBe("Back to the original");
      const a = renderMix(engine, ok(back.edit), sources, 0, RATE * 2).l;
      const b = renderMix(engine, base, sources, 0, RATE * 2).l;
      expect(bits(a)).toBe(bits(b));
    });
  });
});

describe("the click (p. 24)", () => {
  it("sounds on the grid's beats only when on, accented on the bar, the same in any block size", () => {
    const empty = ok(addTrack(createProject(RATE), "Drums"));
    const p = { ...empty, grid: { ...empty.grid, beats: [2_880, 31_680, 55_680, 91_680, 120_000], conformed: true, follows: "Drums" } };
    const none = renderMix(engine, p, new Map(), 0, RATE * 2);
    expect(none.l.every((v) => v === 0)).toBe(true);
    const whole = renderMix(engine, p, new Map(), 0, RATE * 2, { click: true });
    expect(clickBeats(p, 0, RATE * 2).map((c) => [c.at, c.accent])).toEqual([[2_880, true], [31_680, false], [55_680, false], [91_680, false]]);
    expect(whole.l[2_879]).toBe(0);
    expect(Math.abs(whole.l[2_881]!)).toBeGreaterThan(0);
    expect(whole.l).toEqual(whole.r);
    // Rendered in 128-frame blocks, as playback does: the same samples.
    const parts: number[] = [];
    for (let at = 0; at < RATE * 2; at += 128) parts.push(...renderMix(engine, p, new Map(), at, Math.min(128, RATE * 2 - at), { click: true }).l);
    expect(bits(Float32Array.from(parts))).toBe(bits(whole.l));
  });
});
