// Normalize's measurement (draft p. 34): a unit is rendered through the same path as playback,
// fades and takes included, over the span from its earliest start to its latest end, with only
// its members sounding. Loudness is the engine's gated integrated measure (K-weighted channel
// powers summed); peak is the largest absolute sample of the mono sum.
import type { Engine, EngineBuffer } from "@md/engine-wasm";
import type { NormalizeUnit, Project } from "@md/project";
import { freeTrack, renderTrack, type SourceAudio } from "./mix.ts";

const SQRT_HALF = 0.7071067811865476;

export function measureUnit(engine: Engine, project: Project, sources: ReadonlyMap<string, SourceAudio>, unit: NormalizeUnit, kind: "loudness" | "peak"): number {
  const n = unit.to - unit.from;
  if (n <= 0) return -200;
  const rendered = project.tracks
    .filter((t) => t.clips.some((c) => unit.ids.includes(c.id)) || t.takes.some((k) => unit.ids.includes(k.id)))
    .map((t) => renderTrack(engine, project, { ...t, clips: t.clips.filter((c) => unit.ids.includes(c.id)), takes: t.takes.filter((k) => unit.ids.includes(k.id)) }, sources, unit.from, n));
  try {
    if (rendered.length === 0) return -200;
    // One channel's unit is measured as it is; a set across channels is summed by the engine.
    let l = rendered[0]!.l;
    let r: EngineBuffer | null = rendered[0]!.stereo ? rendered[0]!.r : null;
    const sum: EngineBuffer[] = [];
    if (rendered.length > 1) {
      const stereo = rendered.some((x) => x.stereo);
      l = engine.alloc(n);
      sum.push(l);
      r = stereo ? engine.alloc(n) : null;
      if (r) sum.push(r);
      const args = { sourceStart: 0, start: 0, length: n, gain: 1, fadeIn: 0, fadeOut: 0, rootFadeIn: false };
      // A mono channel goes into a stereo sum at −3 dB on each side, so its summed power is the
      // same as when it is measured alone as one channel.
      const half = { ...args, gain: SQRT_HALF };
      for (const x of rendered) {
        if (!r || x.stereo) {
          engine.addPiece(l, 0, x.l, args);
          if (r) engine.addPiece(r, 0, x.r, args);
        } else {
          engine.addPiece(l, 0, x.l, half);
          engine.addPiece(r, 0, x.l, half);
        }
      }
    }
    try {
      if (kind === "peak") return engine.monoPeak(l, r);
      return engine.integratedLoudness(l, r, project.rate);
    } finally {
      for (const b of sum) engine.free(b);
    }
  } finally {
    for (const x of rendered) freeTrack(engine, x);
  }
}
