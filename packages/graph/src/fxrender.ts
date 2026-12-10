// Rendering a selection's FX into new audio (owner's notes, 2026-12-10). The channel is rendered
// as it plays over the selection (clips and takes, gains, fades and crossfades, no channel chain),
// once with the draft effects and once without; with auto-gain on, each stretch of the selection
// is matched to its own loudness before the effects (gated BS.1770 loudness, one gain per
// stretch), so an effect never seems better only for being louder. The result is what the
// channel will play once the render is put in as a take.
import type { Engine, EngineBuffer } from "@md/engine-wasm";
import { clipEnd, findClip, findTake, fxSourceId, hostOf, resolveTrack, withHostModules, withHostOriginal, type Clip, type Module, type Project, type Track } from "@md/project";
import { freeTrack, renderTrack, type SourceAudio } from "./mix.ts";
import { renderClipFx } from "./clipfx.ts";

/** Effects whose level is the effect itself or never changes: auto-gain leaves them alone. A tape
 *  stop's start is the original, a reversed or inverted clip is exactly as loud as before. */
const LEVEL_KEPT: readonly Module["kind"][] = ["tape", "reverse", "polarity"];

export interface RenderedFx {
  readonly trackId: string;
  /** Timeline sample of the audio's first sample. */
  readonly origin: number;
  /** The selection's stretches on this channel. `joinIn` and `joinOut` say whether other audio
   *  plays on across that edge: there the take crossfades with it (the default micro-fade);
   *  elsewhere the render already holds the clip's own fade, so the take adds none. */
  readonly spans: readonly { readonly from: number; readonly to: number; readonly joinIn: boolean; readonly joinOut: boolean }[];
  /** One array per side (1 or 2), from `origin`, as long as the stretches reach. */
  readonly channels: readonly Float32Array<ArrayBuffer>[];
  /** The gain auto-gain applied to each stretch, as a multiplier (1 where it was off or had
   *  nothing to do). */
  readonly gains: readonly number[];
}

/** The clips and takes a host runs on, with their channels. */
function members(p: Project, hostId: string): { track: Track; clip: Clip }[] {
  const set = p.sets.find((s) => s.id === hostId);
  const ids = set ? set.ids : [hostId];
  const out: { track: Track; clip: Clip }[] = [];
  for (const id of ids) {
    const c = findClip(p, id);
    if (c) {
      out.push({ track: c.track, clip: c.clip });
      continue;
    }
    const k = findTake(p, id);
    if (k) out.push({ track: k.track, clip: k.take });
  }
  return out;
}

/** Whether auto-gain has anything to do for these effects. */
export function autoGainApplies(fx: readonly Module[]): boolean {
  return fx.some((m) => !m.bypass && !LEVEL_KEPT.includes(m.kind));
}

/** Render a host's draft effects over its selection, channel by channel. With auto-gain on, one
 *  gain for the whole selection makes its processed audio as loud as its own audio was (gated
 *  BS.1770 over the selection's clips only, never their neighbours), so an effect never seems
 *  better only for being louder; the gain is applied to the selection's processed audio before
 *  the channel is rendered, so audio that was not selected plays on untouched. */
export function renderFxSelection(engine: Engine, p: Project, hostId: string, sources: ReadonlyMap<string, SourceAudio>, autoGain: boolean): RenderedFx[] {
  const h = hostOf(p, hostId);
  if (!h) return [];
  const dryP = withHostOriginal(withHostModules(p, hostId, []), hostId, false);
  const list = members(p, hostId);
  const byTrack = new Map<string, { track: Track; clips: Clip[] }>();
  for (const m of list) {
    const e = byTrack.get(m.track.id) ?? { track: m.track, clips: [] };
    e.clips.push(m.clip);
    byTrack.set(m.track.id, e);
  }
  const match = autoGain && autoGainApplies(h.modules);
  const loaded: EngineBuffer[] = [];
  const load = (a: Float32Array<ArrayBuffer>): EngineBuffer => {
    const b = engine.load(a);
    loaded.push(b);
    return b;
  };
  const alloc = (n: number): EngineBuffer => {
    const b = engine.alloc(n);
    loaded.push(b);
    return b;
  };
  const tracks: ReturnType<typeof renderTrack>[] = [];
  try {
    // Each member's processed audio (made now from the recipe) and where it is first heard.
    type Made = { track: Track; clip: Clip; wet: EngineBuffer[] | null; at: number; pieces: ReturnType<typeof resolveTrack> };
    const made: Made[] = [];
    for (const { track, clips } of byTrack.values()) {
      const resolved = resolveTrack(track, p.rate);
      for (const c of clips) {
        const w = renderClipFx(engine, p, track, c, sources);
        const pieces = resolved.filter((x) => x.clip === c.id);
        let at = pieces.length > 0 ? pieces[0]!.start : (c.start as number);
        for (const x of pieces) if (x.start < at) at = x.start;
        made.push({ track, clip: c, wet: w ? w.map(load) : null, at, pieces });
      }
    }
    // Auto-gain: the selection's own audio, as its channels play it, against its processed audio.
    let gain = 1;
    if (match) {
      let lo = Infinity;
      let hi = -Infinity;
      let stereo = false;
      for (const m of made) {
        if (m.wet) {
          lo = Math.min(lo, m.at);
          hi = Math.max(hi, m.at + m.wet[0]!.length);
          stereo ||= m.wet.length > 1;
        }
        for (const x of m.pieces) {
          lo = Math.min(lo, x.start);
          hi = Math.max(hi, x.start + x.length);
          stereo ||= (sources.get(x.source)?.channels.length ?? 1) > 1;
        }
      }
      if (hi > lo) {
        const n = hi - lo;
        const dl = alloc(n);
        const dr = stereo ? alloc(n) : null;
        const wl = alloc(n);
        const wr = stereo ? alloc(n) : null;
        for (const m of made) {
          for (const x of m.pieces) {
            const src = sources.get(x.source);
            if (!src || src.channels.length === 0) continue;
            const args = { sourceStart: x.sourceStart, start: x.start, length: x.length, gain: x.gain, fadeIn: x.fadeIn, fadeOut: x.fadeOut, rootFadeIn: x.fadeInShape === "root" };
            engine.addPiece(dl, lo, src.channels[0]!, args);
            if (dr) engine.addPiece(dr, lo, src.channels[1] ?? src.channels[0]!, args);
          }
          if (!m.wet) continue;
          const args = { sourceStart: 0, start: m.at, length: m.wet[0]!.length, gain: 1, fadeIn: 0, fadeOut: 0, rootFadeIn: false };
          engine.addPiece(wl, lo, m.wet[0]!, args);
          if (wr) engine.addPiece(wr, lo, m.wet[1] ?? m.wet[0]!, args);
        }
        const before = engine.read(wl);
        engine.loudMatch(dl, dr, wl, wr, p.rate, "whole");
        gain = matchedGain(before, engine.read(wl));
      }
    }
    const out: RenderedFx[] = [];
    for (const { track, clips } of byTrack.values()) {
      const own = new Set(clips.map((c) => c.id));
      const others = resolveTrack(dryP.tracks.find((t) => t.id === track.id)!, p.rate).filter((x) => !own.has(x.clip));
      const plays = (t: number) => others.some((x) => x.start <= t && x.start + x.length > t);
      // The members are heard from their processed audio, with the selection's one gain.
      const wetSrc = new Map(sources);
      // A member's stretch runs to the end of its processed audio: a reverb's or a delay's tail
      // after the selection is rendered too, as it was heard while trying it, never cut off.
      const raw: { from: number; to: number }[] = [];
      for (const m of made) {
        if (m.track.id !== track.id) continue;
        let to = clipEnd(m.clip) as number;
        if (m.wet) {
          const n = m.wet[0]!.length;
          const scaled = m.wet.map((b) => {
            if (gain === 1) return b;
            const x = alloc(n);
            engine.addPiece(x, 0, b, { sourceStart: 0, start: 0, length: n, gain, fadeIn: 0, fadeOut: 0, rootFadeIn: false });
            return x;
          });
          wetSrc.set(fxSourceId(m.clip.id), { channels: scaled });
          to = Math.max(to, m.at + n);
        } else wetSrc.delete(fxSourceId(m.clip.id));
        raw.push({ from: m.clip.start, to });
      }
      raw.sort((a, b) => a.from - b.from);
      const merged: { from: number; to: number }[] = [];
      for (const sp of raw) {
        const last = merged[merged.length - 1];
        if (last && sp.from <= last.to) last.to = Math.max(last.to, sp.to);
        else merged.push({ ...sp });
      }
      const spans = merged.map((sp) => ({ ...sp, joinIn: plays(sp.from - 1), joinOut: plays(sp.to) }));
      const lo = spans[0]!.from;
      const hi = Math.max(...spans.map((s) => s.to));
      const wet = renderTrack(engine, p, track, wetSrc, lo, hi - lo);
      tracks.push(wet);
      const wl = engine.read(wet.l);
      out.push({ trackId: track.id, origin: lo, spans, channels: wet.stereo ? [wl, engine.read(wet.r)] : [wl], gains: spans.map(() => gain) });
    }
    return out;
  } finally {
    for (const t of tracks) freeTrack(engine, t);
    for (const b of loaded) engine.free(b);
  }
}

/** The one gain a whole-clip match applied, read at the loudest sample (display only: the
 *  status line names it). */
function matchedGain(before: Float32Array, after: Float32Array): number {
  let k = -1;
  let m = 0;
  for (let i = 0; i < before.length; i++) {
    const v = before[i]! < 0 ? -before[i]! : before[i]!;
    if (v > m) {
      m = v;
      k = i;
    }
  }
  if (k < 0 || m < 1e-6) return 1;
  const g = after[k]! / before[k]!;
  return g < 0 ? -g : g;
}
