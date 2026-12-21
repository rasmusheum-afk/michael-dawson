// FX as renders (owner's notes, 2026-12-10): an effect is not a module left on a clip. It is
// tried on the selection as a draft, then rendered: the processed audio becomes a new file in the
// channel's Library folder, and a clip of it takes the selection's place. It carries the time
// stamp of the file it was made from, so ↑ ↓ swaps the two (owner's notes, 2026-12-21). Nothing
// says the effect is "on" afterwards; it can be rendered again over the result, as often as wanted.
import { addSource } from "./edits.ts";
import { layOver } from "./swap.ts";
import { hostOf, withHostModules, withHostOriginal } from "./effects.ts";
import { bump, done, findClip, findSource, refuse, replaceTrack, type Edit, type Project } from "./model.ts";
import { samples } from "./samples.ts";

/** One channel's render: its new file and the stretches it is put in over. */
export interface RenderedChannel {
  readonly trackId: string;
  /** The file's name without the extension, e.g. "Kick · Tape stop". */
  readonly name: string;
  readonly fingerprint: string;
  readonly length: number;
  readonly channels: number;
  /** The timeline sample where the file's first sample sits. */
  readonly origin: number;
  /** The selection on this channel: each stretch becomes one clip of the new file. Where other
   *  audio plays on across an edge (`joinIn`, `joinOut`) the clip keeps the default micro-fade
   *  and crossfades with it; elsewhere it has none, as the render holds the clip's own fade. */
  readonly spans: readonly { readonly from: number; readonly to: number; readonly joinIn?: boolean; readonly joinOut?: boolean }[];
}

/** Render a host's draft effects into the channels, as one step: the draft is taken off the host,
 *  each channel's file joins the channel's folder (its family, named after the channel when it
 *  has none yet) and is laid over the selection. Returns the new clips' ids. */
export function renderFxInto(p: Project, hostId: string, made: readonly RenderedChannel[]): Edit & { readonly ids?: readonly string[] } {
  const h = hostOf(p, hostId);
  if (!h) return refuse("That selection is no longer in the project.");
  if (made.length === 0 || made.every((m) => m.spans.length === 0)) return refuse("The selection holds no audio to render.");
  let q = withHostOriginal(withHostModules(p, hostId, []), hostId, false);
  const ids: string[] = [];
  for (const m of made) {
    const ti = q.tracks.findIndex((t) => t.id === m.trackId);
    if (ti < 0) return refuse("A channel of the selection is no longer in the project.");
    const t = q.tracks[ti]!;
    const family = t.family ?? t.id;
    q = replaceTrack(q, ti, { ...t, family });
    // Made from one file, it stands in for that file; from several, for none.
    const from = new Set(t.clips.filter((c) => !c.magic && m.spans.some((sp) => c.start < sp.to && c.start + c.length > sp.from)).map((c) => c.source));
    const one = from.size === 1 ? findSource(p, [...from][0]!) : null;
    const s = addSource(q, { name: m.name, fingerprint: m.fingerprint, length: m.length as never, channels: m.channels, family, origin: m.origin, synced: true, ...(one ? { of: one.of ?? one.id } : {}) });
    if (!s.ok) return s;
    q = s.project;
    for (const sp of m.spans) {
      // Placed by this render's own origin: the same audio may already be in the Library from a
      // render at another place, and then the file's time stamp is that one.
      const put = layOver(q, ti, sp.from, sp.to, s.id!, m.origin);
      if (!put.ok) return put;
      q = put.project;
      // Where nothing plays on across an edge, the render already holds the clip's own fade there.
      const { track, clip } = findClip(q, put.id!)!;
      const held = { ...(sp.joinIn ? {} : { in: clip.sourceStart }), ...(sp.joinOut ? {} : { out: samples(clip.sourceStart + clip.length) }) };
      if (!sp.joinIn || !sp.joinOut) q = replaceTrack(q, ti, { ...track, clips: track.clips.map((x) => (x.id === clip.id ? { ...x, held } : x)) });
      ids.push(put.id!);
    }
  }
  return { ...done(bump(q)), ids };
}
