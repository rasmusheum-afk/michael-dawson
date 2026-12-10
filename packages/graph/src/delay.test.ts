import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addEffect, addSource, addTrack, beatLength, checkDelay, DELAY_DEFAULTS, createProject, parseProjectFile, placeClip, projectFile, setDelay, withHostAutoGain, type Edit, type Project } from "@md/project";
import { clipFxKey, clipFxSpan, renderClipFx } from "./clipfx.ts";
import type { SourceAudio } from "./mix.ts";

// Delay (docs/spec/modules/delay.md): the first echo lands on the set sample and each repeat
// decays by the feedback; a tempo note follows the tempo map; Mix 0 is a null; every change is one
// step and the recipe round-trips.

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

/** A clip one second long with a single click in its middle (clear of its fades). */
function setup(rate: number, channels: 1 | 2 = 1) {
  let p = createProject(rate);
  const s = addSource(p, { name: "Snare", fingerprint: "d", length: rate as never, channels });
  p = ok(s);
  const t = addTrack(p, "Snare");
  p = ok(t);
  const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", Math.round(rate * 0.25), 0, rate);
  p = ok(c);
  const x = new Float32Array(rate);
  const at = Math.round(rate / 2);
  x[at] = 0.5;
  const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: channels === 2 ? [engine.load(x), engine.load(new Float32Array(rate))] : [engine.load(x)] }]]);
  const clip = c.ok ? c.id! : "";
  const a = addEffect(p, clip, "delay");
  // The module's own levels, with auto-gain off (its match is proved in fxrender.test.ts).
  return { p: withHostAutoGain(ok(a), clip, false), m: a.ok ? a.id! : "", clip, sources, at };
}

const cache = (p: Project, clip: string, sources: ReadonlyMap<string, SourceAudio>) => {
  const t = p.tracks[0]!;
  return renderClipFx(engine, p, t, t.clips.find((c) => c.id === clip)!, sources)!;
};

describe("Delay on a clip", () => {
  for (const rate of [44_100, 48_000]) {
    it(`at ${rate} Hz: the first echo lands on the set sample and each repeat halves at 50% feedback`, () => {
      const { p, m, clip, sources, at } = setup(rate);
      const q = ok(setDelay(p, clip, m, { mode: "stereo", mix: 1, feedback: 0.5, lowCutHz: 0, highCutHz: 0, left: { beats: 0, ms: 250 }, right: { beats: 0, ms: 250 } }));
      const [l, r] = cache(q, clip, sources);
      const d = Math.round(rate / 4);
      expect(l![at]).toBe(0);
      for (let k = 1; k <= 5; k++) {
        expect(l![at + k * d]).toBe(0.5 * 0.5 ** (k - 1));
        expect(l![at + k * d - 1]).toBe(0);
        expect(r![at + k * d]).toBe(0.5 * 0.5 ** (k - 1));
      }
      // The cache holds the echoes down to −60 dB past the clip, and the span says so.
      const span = clipFxSpan(engine, q, q.tracks[0]!, q.tracks[0]!.clips[0]!)!;
      expect(l!.length).toBe(span.length);
      expect(span.length).toBe(rate + d * 11);
    });
  }

  it("ping-pong bounces from the left, and Mix 0 is the clip exactly", () => {
    const { p, m, clip, sources, at } = setup(48_000);
    const q = ok(setDelay(p, clip, m, { mode: "pingpong", mix: 1, feedback: 0.5, lowCutHz: 0, highCutHz: 0, left: { beats: 0, ms: 100 }, right: { beats: 0, ms: 100 } }));
    const [l, r] = cache(q, clip, sources);
    expect([l![at + 4_800], r![at + 4_800]]).toEqual([0.5, 0]);
    expect([l![at + 9_600], r![at + 9_600]]).toEqual([0, 0.25]);
    const z = ok(setDelay(p, clip, m, { mix: 0 }));
    const [zl] = cache(z, clip, sources);
    const t = z.tracks[0]!;
    // The dry clip: the same click, untouched, and silence after it.
    expect(zl![at]).toBe(0.5);
    expect(zl!.filter((v) => v !== 0).length).toBe(1);
    expect(clipFxKey(z, t, t.clips[0]!, 1)).not.toBe(clipFxKey(q, q.tracks[0]!, q.tracks[0]!.clips[0]!, 1));
  });

  it("a tempo note follows the tempo map: a faster tempo brings the echo in sooner", () => {
    const rate = 48_000;
    const { p, m, clip, sources, at } = setup(rate);
    const q = ok(setDelay(p, clip, m, { mix: 1, feedback: 0, lowCutHz: 0, highCutHz: 0, left: { beats: 1 }, right: { beats: 1 } }));
    const beat = Math.round(beatLength(rate));
    const [l] = cache(q, clip, sources);
    expect(l![at + beat]).toBe(0.5);
    const fast: Project = { ...q, grid: { ...q.grid, beats: Array.from({ length: 40 }, (_, i) => i * 19_200) } };
    const t = q.tracks[0]!;
    expect(clipFxKey(q, t, t.clips[0]!, 1)).not.toBe(clipFxKey(fast, fast.tracks[0]!, fast.tracks[0]!.clips[0]!, 1));
    const [f] = cache(fast, clip, sources);
    expect(f![at + 19_200]).toBe(0.5);
    expect(f![at + beat]).toBe(0);
    // In ms, the tempo does not enter the render.
    const free = ok(setDelay(q, clip, m, { left: { beats: 0 }, right: { beats: 0 } }));
    const freeFast: Project = { ...free, grid: fast.grid };
    expect(clipFxKey(free, free.tracks[0]!, free.tracks[0]!.clips[0]!, 1)).toBe(clipFxKey(freeFast, freeFast.tracks[0]!, freeFast.tracks[0]!.clips[0]!, 1));
  });

  it("renders the same bits twice in stereo, refuses out-of-range settings in words and round-trips the file", () => {
    const { p, m, clip, sources } = setup(44_100, 2);
    const a = cache(p, clip, sources);
    const b = cache(p, clip, sources);
    expect(Array.from(a[0]!)).toEqual(Array.from(b[0]!));
    expect(Array.from(a[1]!)).toEqual(Array.from(b[1]!));
    const r = setDelay(p, clip, m, { feedback: 0.95 });
    expect(r.ok ? "" : r.reason).toBe("Feedback goes from 0 to 90%.");
    expect(checkDelay({ ...DELAY_DEFAULTS, left: { ms: 500, beats: 3 } })).toContain("follows the tempo");
    expect(checkDelay({ ...DELAY_DEFAULTS, lowCutHz: 10 })).toBe("The low cut goes from 20 to 2 000 Hz, or off.");
    const back = parseProjectFile(JSON.stringify(projectFile("Song", 1, "", 1, p)));
    expect(back.ok && back.value.project.tracks[0]!.clips[0]!.effects[0]).toEqual(p.tracks[0]!.clips[0]!.effects[0]);
  });
});
