// Rendering a selection's FX into new audio (owner's notes, 2026-12-10). The channel is rendered
// as it plays over the selection (clips and takes, gains, fades and crossfades, no channel chain),
// with each member heard from its processed audio as it was tried, at the one auto-gain the
// selection has (`fxGain`). The result is what the channel will play once the render is put in
// as a take. A set's members on one channel run its effects wholesale (`fxGroupOf`): one render
// from the first member's start to the last one's end and its tail, put in as one longer take
// over the channel (owner's list, 2026-12-20).
import type { Engine, EngineBuffer } from "@md/engine-wasm";
import { clipEnd, findClip, findTake, fxGroupOf, fxSourceId, hostOf, resolveTrack, withHostModules, withHostOriginal, type Clip, type Module, type Project, type Track } from "@md/project";
import { freeTrack, fxGain, renderTrack, type SourceAudio } from "./mix.ts";
import { renderClipFx } from "./clipfx.ts";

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
  /** The gain auto-gain gave each member's processed audio, as a multiplier: one for the whole
   *  selection (1 where it is off or has nothing to do). */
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

/** Render a host's draft effects over its selection, channel by channel. Each member is heard
 *  from its processed audio exactly as it was tried, at the selection's one auto-gain (every
 *  member's processed audio is made first, on every channel, since that gain is measured over
 *  all of them), so audio that was not selected plays on untouched. */
export function renderFxSelection(engine: Engine, p: Project, hostId: string, sources: ReadonlyMap<string, SourceAudio>): RenderedFx[] {
  const h = hostOf(p, hostId);
  if (!h) return [];
  const dryP = withHostOriginal(withHostModules(p, hostId, []), hostId, false);
  const byTrack = new Map<string, { track: Track; clips: Clip[] }>();
  for (const m of members(p, hostId)) {
    const e = byTrack.get(m.track.id) ?? { track: m.track, clips: [] };
    e.clips.push(m.clip);
    byTrack.set(m.track.id, e);
  }
  const loaded: EngineBuffer[] = [];
  const tracks: ReturnType<typeof renderTrack>[] = [];
  try {
    // Every member's processed audio and its measure, as it was tried.
    const wetSrc = new Map(sources);
    const lengths = new Map<string, number>();
    for (const { track, clips } of byTrack.values()) {
      for (const c of clips) {
        const energy = { dry: 0, wet: 0 };
        const w = renderClipFx(engine, p, track, c, sources, undefined, energy);
        if (!w) {
          wetSrc.delete(fxSourceId(c.id));
          continue;
        }
        const ch = w.map((x) => {
          const b = engine.load(x);
          loaded.push(b);
          return b;
        });
        wetSrc.set(fxSourceId(c.id), { channels: ch, energy });
        lengths.set(c.id, w[0]!.length);
      }
    }
    const out: RenderedFx[] = [];
    for (const { track, clips } of byTrack.values()) {
      const own = new Set(clips.map((c) => c.id));
      const others = resolveTrack(dryP.tracks.find((t) => t.id === track.id)!, p.rate).filter((x) => !own.has(x.clip));
      const plays = (t: number) => others.some((x) => x.start <= t && x.start + x.length > t);
      const resolved = resolveTrack(track, p.rate);
      // A set's members here run its effects wholesale, in their leader's render: at its gain.
      const gainOf = (c: Clip): number => {
        if (wetSrc.has(fxSourceId(c.id))) return fxGain(engine, p, c, wetSrc);
        const g = fxGroupOf(p, track, c.id);
        const lead = g ? clips.find((x) => x.id === g.leader) : undefined;
        return lead && wetSrc.has(fxSourceId(lead.id)) ? fxGain(engine, p, lead, wetSrc) : 1;
      };
      const gains = clips.map(gainOf);
      // A member's stretch runs to the end of its processed audio: a reverb's or a delay's tail
      // after the selection is rendered too, as it was heard while trying it, never cut off.
      const raw: { from: number; to: number }[] = [];
      for (const c of clips) {
        let to = clipEnd(c) as number;
        const len = lengths.get(c.id);
        if (len !== undefined) {
          const mine = resolved.filter((x) => x.clip === c.id);
          let at = mine.length > 0 ? mine[0]!.start : (c.start as number);
          for (const x of mine) if (x.start < at) at = x.start;
          to = Math.max(to, at + len);
        }
        raw.push({ from: c.start, to });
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
      out.push({ trackId: track.id, origin: lo, spans, channels: wet.stereo ? [wl, engine.read(wet.r)] : [wl], gains });
    }
    return out;
  } finally {
    for (const t of tracks) freeTrack(engine, t);
    for (const b of loaded) engine.free(b);
  }
}
