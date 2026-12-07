// Rendering the project's mix (draft pp. 23–24): resolve each channel into pieces, render the
// pieces with the engine, then add each channel with its gain and pan. Mute and solo are applied
// here. The engine does every multiply; this file only decides what goes where, in a fixed order.
import type { Engine, EngineBuffer } from "@md/engine-wasm";
import { resolveTrack, type Project, type Track } from "@md/project";

/** A source's audio, loaded into the engine's memory: one buffer per channel (1 or 2). */
export interface SourceAudio {
  readonly channels: readonly EngineBuffer[];
}

export interface RenderedTrack {
  readonly l: EngineBuffer;
  readonly r: EngineBuffer;
  readonly stereo: boolean;
}

function isStereo(track: Track, sources: ReadonlyMap<string, SourceAudio>): boolean {
  return track.clips.some((c) => (sources.get(c.source)?.channels.length ?? 1) > 1);
}

/** Render one channel's clips over [from, from + length). Free the result with `freeTrack`. */
export function renderTrack(engine: Engine, project: Project, track: Track, sources: ReadonlyMap<string, SourceAudio>, from: number, length: number): RenderedTrack {
  const stereo = isStereo(track, sources);
  const l = engine.alloc(length);
  const r = stereo ? engine.alloc(length) : l;
  for (const p of resolveTrack(track, project.rate)) {
    const src = sources.get(p.source);
    if (!src || src.channels.length === 0) continue; // a missing file is flagged by the Library, not here
    const args = { sourceStart: p.sourceStart, start: p.start, length: p.length, gain: p.gain, fadeIn: p.fadeIn, fadeOut: p.fadeOut, rootFadeIn: p.fadeInShape === "root" };
    engine.addPiece(l, from, src.channels[0]!, args);
    if (stereo) engine.addPiece(r, from, src.channels[1] ?? src.channels[0]!, args);
  }
  return { l, r, stereo };
}

export function freeTrack(engine: Engine, t: RenderedTrack): void {
  engine.free(t.l);
  if (t.stereo) engine.free(t.r);
}

/** Which channels are heard: solo wins over everything else, then mute (p. 24). */
export function audible(project: Project): Track[] {
  const soloed = project.tracks.some((t) => t.solo);
  return project.tracks.filter((t) => (soloed ? t.solo : !t.mute));
}

/** Render the stereo mix over [from, from + length). */
export function renderMix(engine: Engine, project: Project, sources: ReadonlyMap<string, SourceAudio>, from: number, length: number): { l: Float32Array<ArrayBuffer>; r: Float32Array<ArrayBuffer> } {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(length) || from < 0 || length < 0) {
    throw new RangeError(`The range must be whole samples from zero, got ${from} + ${length}.`);
  }
  const mixL = engine.alloc(length);
  const mixR = engine.alloc(length);
  try {
    for (const track of audible(project)) {
      const t = renderTrack(engine, project, track, sources, from, length);
      try {
        engine.addChannel(mixL, mixR, t.l, t.r, track.gain, track.pan, t.stereo);
      } finally {
        freeTrack(engine, t);
      }
    }
    return { l: engine.read(mixL), r: engine.read(mixR) };
  } finally {
    engine.free(mixL);
    engine.free(mixR);
  }
}
