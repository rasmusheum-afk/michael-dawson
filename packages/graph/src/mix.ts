// Rendering the project's mix (draft pp. 23–24): resolve each channel into pieces, render the
// pieces with the engine, then add each channel with its gain and pan. Mute and solo are applied
// here. The engine does every multiply; this file only decides what goes where, in a fixed order.
import type { Engine, EngineBuffer } from "@md/engine-wasm";
import { resolveTrack, type Project, type Track } from "@md/project";
import { LiveChains } from "./chains.ts";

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

export interface MixOptions {
  /** Live chains that carry state from the previous block (playback). Without them the render
   *  uses fresh chains, as a render from silence. */
  readonly chains?: LiveChains;
  /** Filled with each heard strip's post-fader peak per side, for the meters. */
  readonly peaks?: Map<string, [number, number]>;
}

function peakOf(engine: Engine, b: EngineBuffer, gain: number): number {
  const a = engine.read(b);
  let m = 0;
  for (let i = 0; i < a.length; i++) {
    const v = a[i]! < 0 ? -a[i]! : a[i]!;
    if (v > m) m = v;
  }
  return m * gain;
}

/** Render the stereo mix over [from, from + length). */
export function renderMix(engine: Engine, project: Project, sources: ReadonlyMap<string, SourceAudio>, from: number, length: number, options: MixOptions = {}): { l: Float32Array<ArrayBuffer>; r: Float32Array<ArrayBuffer> } {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(length) || from < 0 || length < 0) {
    throw new RangeError(`The range must be whole samples from zero, got ${from} + ${length}.`);
  }
  const own = options.chains ? null : new LiveChains(engine, project.rate);
  const chains = options.chains ?? own!;
  chains.sync(project);
  const mixL = engine.alloc(length);
  const mixR = engine.alloc(length);
  try {
    const heard = new Set(audible(project).map((t) => t.id));
    for (const track of project.tracks) {
      // Every strip's chain runs, heard or not, so unmuting never brings back stale state.
      if (!heard.has(track.id) && track.modules.length === 0) continue;
      const t = renderTrack(engine, project, track, sources, from, length);
      try {
        chains.process(track.id, t.l, t.stereo ? t.r : null);
        if (!heard.has(track.id)) continue;
        engine.addChannel(mixL, mixR, t.l, t.r, track.gain, track.pan, t.stereo);
        if (options.peaks) {
          const pl = peakOf(engine, t.l, track.gain);
          options.peaks.set(track.id, [pl, t.stereo ? peakOf(engine, t.r, track.gain) : pl]);
        }
      } finally {
        freeTrack(engine, t);
      }
    }
    return { l: engine.read(mixL), r: engine.read(mixR) };
  } finally {
    engine.free(mixL);
    engine.free(mixR);
    own?.dispose();
  }
}
