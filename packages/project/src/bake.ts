// Takes laid into clips (format 42; docs/spec/systems/project.md). Up to format 41 a take put into
// a channel lay in a list of its own and overrode the clips beneath when the channel was resolved.
// This writes that same result out as plain clips, once, when an older project is opened.
import type { Clip } from "./model.ts";
import { DEFAULT_FADE_MS, heldIn, heldOut, ms } from "./resolve.ts";
import { samples } from "./samples.ts";

/** A clip with its fade offsets folded in: it starts and ends where its ramps do. */
function folded(c: Clip): Clip {
  if (c.fadeInOffset === 0 && c.fadeOutOffset === 0) return c;
  return { ...c, start: samples(c.start + c.fadeInOffset), sourceStart: samples(c.sourceStart + c.fadeInOffset), length: samples(Math.max(0, c.length - c.fadeInOffset - c.fadeOutOffset)), fadeInOffset: samples(0), fadeOutOffset: samples(0) };
}

/** Lay `takes`, later ones on top, into `clips`. Each cuts what lies beneath at its edges and lies
 *  on top there (`over`), which plays the short crossfade the old rule made. A longer fade set on
 *  a take was a true crossfade with what lay beneath: that one stays an overlap. A recording's own
 *  short fades (5 ms, set on every one) are the ordinary edge now, so what lies beneath still
 *  crossfades with it. A piece cut off by a take is named after both, so every step of a saved
 *  history gives it the same id. */
export function bakeTakes(clips: readonly Clip[], takes: readonly Clip[], rate: number): { clips: Clip[]; born: [string, string][] } {
  const fade = ms(rate, DEFAULT_FADE_MS);
  const born: [string, string][] = [];
  let items = clips.map(folded).filter((c) => c.length > 0);
  takes.map(folded).forEach((k, i) => {
    if (k.length <= 0) return;
    const from = k.start;
    const to = k.start + k.length;
    let fi = k.fadeIn !== null && k.fadeIn > fade && !heldIn(k) ? Math.min(k.fadeIn, k.length) : 0;
    let fo = k.fadeOut !== null && k.fadeOut > fade && !heldOut(k) ? Math.min(k.fadeOut, k.length) : 0;
    if (fi + fo > k.length) {
      fi = Math.floor((fi * k.length) / (fi + fo));
      fo = k.length - fi;
    }
    const next: Clip[] = [];
    let overIn = false;
    let overOut = false;
    for (const q of items) {
      const end = q.start + q.length;
      if (end <= from || q.start >= to) {
        next.push(q);
        continue;
      }
      const left = q.start < from;
      if (left) {
        const stop = Math.min(end, from + fi);
        if (fi > 0) overIn = true;
        next.push(stop === end ? q : { ...q, length: samples(stop - q.start), fadeOut: null, joinNext: null });
      }
      if (end > to) {
        const at = Math.max(q.start, to - fo);
        if (fo > 0) overOut = true;
        const id = left ? `${q.id}-${k.id}` : q.id;
        if (left) born.push([q.id, id]);
        next.push(at === q.start ? { ...q, id } : { ...q, id, start: samples(at), sourceStart: samples(q.sourceStart + (at - q.start)), length: samples(end - at), fadeIn: null });
      }
    }
    const shortIn = k.fadeIn !== null && k.fadeIn > 0 && k.fadeIn <= fade && !heldIn(k);
    const shortOut = k.fadeOut !== null && k.fadeOut > 0 && k.fadeOut <= fade && !heldOut(k);
    next.push({ ...k, over: i + 1, ...(overIn || shortIn ? { fadeIn: null } : {}), ...(overOut || shortOut ? { fadeOut: null } : {}) });
    items = next;
  });
  return { clips: items, born };
}
