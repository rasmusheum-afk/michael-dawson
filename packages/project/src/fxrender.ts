// FX as renders (owner's notes, 2026-12-10): an effect is not a module left on a clip. It is
// tried on the selection as a draft, then rendered: the processed audio becomes a new file in the
// channel's Library folder, and that file is put in as a take over exactly the selection, so the
// channel plays it in place and the original stays underneath as a take (↑ ↓). Nothing says the
// effect is "on" afterwards; it can be rendered again over the result, as often as wanted.
import { addSource } from "./edits.ts";
import { putTake } from "./comping.ts";
import { hostOf, withHostModules, withHostOriginal } from "./effects.ts";
import { bump, done, refuse, replaceTrack, type Edit, type Project } from "./model.ts";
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
  /** The selection on this channel: each stretch becomes one take of the new file. Where other
   *  audio plays on across an edge (`joinIn`, `joinOut`) the take keeps the default micro-fade
   *  and crossfades with it; elsewhere it has none, as the render holds the clip's own fade. */
  readonly spans: readonly { readonly from: number; readonly to: number; readonly joinIn?: boolean; readonly joinOut?: boolean }[];
}

/** Render a host's draft effects into the channels, as one step: the draft is taken off the host,
 *  each channel's file joins the channel's takes (its family, named after the channel when it has
 *  none yet) and is put in over the selection. Returns the new takes' ids. */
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
    const s = addSource(q, { name: m.name, fingerprint: m.fingerprint, length: m.length as never, channels: m.channels, family, origin: m.origin, synced: true });
    if (!s.ok) return s;
    q = s.project;
    for (const sp of m.spans) {
      // Placed by this render's own origin: the same audio may already be in the Library from a
      // render at another place, and then the source's synced place is that one.
      const put = putTake(q, ti, sp.from, sp.to, s.id!, undefined, m.origin);
      if (!put.ok) return put;
      q = put.project;
      // Where nothing plays on across an edge, the render already holds the clip's own fade there.
      const tt = q.tracks[ti]!;
      const kk = tt.takes.findIndex((k) => k.id === put.id);
      const k = tt.takes[kk]!;
      const held = { ...(sp.joinIn ? {} : { in: k.sourceStart }), ...(sp.joinOut ? {} : { out: samples(k.sourceStart + k.length) }) };
      if (!sp.joinIn || !sp.joinOut) q = replaceTrack(q, ti, { ...tt, takes: tt.takes.map((x, i) => (i === kk ? { ...x, held } : x)) });
      ids.push(put.id!);
    }
  }
  return { ...done(bump(q)), ids };
}
