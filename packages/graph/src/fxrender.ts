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

/** Render a host's draft effects over its selection, channel by channel. */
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
  const out: RenderedFx[] = [];
  for (const { track, clips } of byTrack.values()) {
    const own = new Set(clips.map((c) => c.id));
    const others = resolveTrack(dryP.tracks.find((t) => t.id === track.id)!, p.rate).filter((x) => !own.has(x.clip));
    const plays = (t: number) => others.some((x) => x.start <= t && x.start + x.length > t);
    // Each member's processed audio, made now from the recipe (with the draft and without it).
    const wetSrc = new Map(sources);
    const drySrc = new Map(sources);
    const loaded: EngineBuffer[] = [];
    const put = (map: Map<string, SourceAudio>, id: string, a: Float32Array<ArrayBuffer>[] | null) => {
      if (!a) {
        map.delete(fxSourceId(id));
        return;
      }
      const ch = a.map((x) => engine.load(x));
      loaded.push(...ch);
      map.set(fxSourceId(id), { channels: ch });
    };
    const dryTrack = dryP.tracks.find((t) => t.id === track.id)!;
    // A member's stretch runs to the end of its processed audio: a reverb's or a delay's tail
    // after the selection is rendered too, as it was heard while trying it, and never cut off.
    const raw: { from: number; to: number }[] = [];
    for (const c of clips) {
      const w = renderClipFx(engine, p, track, c, sources);
      put(wetSrc, c.id, w);
      const dc = [...dryTrack.clips, ...dryTrack.takes].find((x) => x.id === c.id);
      put(drySrc, c.id, dc ? renderClipFx(engine, dryP, dryTrack, dc, sources) : null);
      const mine = resolveTrack(track, p.rate).filter((x) => x.clip === c.id);
      // The processed audio starts where the member is first heard (as the channel plays it).
      let at = mine.length > 0 ? mine[0]!.start : (c.start as number);
      for (const x of mine) if (x.start < at) at = x.start;
      const tail = w && w.length > 0 ? at + w[0]!.length : 0;
      raw.push({ from: c.start, to: Math.max(clipEnd(c), tail) });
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
    const len = hi - lo;
    const wet = renderTrack(engine, p, track, wetSrc, lo, len);
    const dry = renderTrack(engine, dryP, dryTrack, drySrc, lo, len);
    try {
      const gains: number[] = [];
      let wl = engine.read(wet.l);
      let wr = wet.stereo ? engine.read(wet.r) : null;
      if (match) {
        const dl = engine.read(dry.l);
        const dr = dry.stereo ? engine.read(dry.r) : null;
        const stereo = wr !== null || dr !== null;
        const nl = new Float32Array(len);
        const nr = stereo ? new Float32Array(len) : null;
        nl.set(wl);
        if (nr) nr.set(wr ?? wl);
        for (const sp of spans) {
          const a = sp.from - lo;
          const n = sp.to - sp.from;
          // Compared like with like: a mono side plays on both sides of a stereo render.
          const il = engine.load(dl.subarray(a, a + n));
          const ir = stereo ? engine.load((dr ?? dl).subarray(a, a + n)) : null;
          const ol = engine.load(nl.subarray(a, a + n));
          const or = nr ? engine.load(nr.subarray(a, a + n)) : null;
          try {
            const before = engine.read(ol);
            engine.loudMatch(il, ir, ol, or, p.rate, "whole");
            const after = engine.read(ol);
            nl.set(after, a);
            if (nr && or) nr.set(engine.read(or), a);
            gains.push(matchedGain(before, after));
          } finally {
            engine.free(il);
            if (ir) engine.free(ir);
            engine.free(ol);
            if (or) engine.free(or);
          }
        }
        wl = nl;
        wr = nr;
      } else for (let i = 0; i < spans.length; i++) gains.push(1);
      out.push({ trackId: track.id, origin: lo, spans, channels: wr ? [wl, wr] : [wl], gains });
    } finally {
      freeTrack(engine, wet);
      freeTrack(engine, dry);
      for (const b of loaded) engine.free(b);
    }
  }
  return out;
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
