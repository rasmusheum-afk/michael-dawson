// The null test (owner, 2026-12-09): the same clip on two channels, one with its polarity flipped,
// must cancel to silence through every path the mix takes.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addSource, addTrack, createProject, fxSourceId, moveClips, placeClip, togglePolarity, type Edit, type Project } from "@md/project";
import { renderClipFx } from "./clipfx.ts";
import { renderMix, type SourceAudio } from "./mix.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});
function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

function setup(channels: 1 | 2) {
  const rate = 48_000;
  let p = createProject(rate);
  const len = rate * 2;
  const s = addSource(p, { name: "Drums", fingerprint: "d", length: len as never, channels });
  p = ok(s);
  const a = addTrack(p, "A");
  p = ok(a);
  const b = addTrack(p, "B");
  p = ok(b);
  const c = placeClip(p, a.ok ? a.id! : "", s.ok ? s.id! : "", rate / 2);
  p = ok(c);
  const clip = c.ok ? c.id! : "";
  // Copy it one channel down, at the same time.
  const m = moveClips(p, [clip], 0, 1, true);
  p = ok(m);
  const copy = m.ok ? m.moved![0]! : "";
  let seed = 1;
  const noise = () => new Float32Array(len).map(() => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648 - 0.5) * 0.8);
  const chans = channels === 2 ? [engine.load(noise()), engine.load(noise())] : [engine.load(noise())];
  const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: chans }]]);
  return { p, copy, sources, rate };
}

describe("the null test", () => {
  for (const channels of [1, 2] as const) {
    it(`a copy with its polarity flipped cancels the original exactly (${channels === 1 ? "mono" : "stereo"} source)`, () => {
      const { p: p0, copy, sources, rate } = setup(channels);
      const p = ok(togglePolarity(p0, copy));
      const t = p.tracks[1]!;
      const fx = renderClipFx(engine, p, t, t.clips[0]!, sources)!;
      const all = new Map(sources);
      all.set(fxSourceId(copy), { channels: fx.map((x) => engine.load(x)) });
      const m = renderMix(engine, p, all, 0, rate * 3);
      const pk = (a: Float32Array) => a.reduce((x, v) => Math.max(x, Math.abs(v)), 0);
      const peak = Math.max(pk(m.l), pk(m.r));
      const loud = renderMix(engine, p0, sources, 0, rate * 3);
      expect(pk(loud.l)).toBeGreaterThan(0.1);
      expect(peak).toBe(0);
    });
  }
});
