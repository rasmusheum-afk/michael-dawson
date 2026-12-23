// The smart tool's zones (draft pp. 19–21; docs/spec/rooms/deck.md). Every pointer position in
// the canvas belongs to exactly one zone, found by this one function from x, y and the
// selection; it drives the cursor, the tint, the hint line and the drag. First match wins.
//
// Phase 3 builds: area edge, fade handle (its three parts from Phase 4), clip gain, trim, select (upper half or empty lane) and
// grab (lower half). The area grabber and the crossfade zone follow the Clip Desk demo (owner's
// notes, 2026-12-09), with its drawn cursors.
import { clipEnd, type Clip, type FadePart, type Project } from "@md/project";
import { CLIP_INSET, RULER_H, rowAt, rowH, rowY, topH, xOf, type DeckView } from "./geometry.ts";

export type Zone =
  | { readonly kind: "none" }
  | { readonly kind: "ruler" }
  | { readonly kind: "area-edge"; readonly side: "start" | "end" }
  | { readonly kind: "fade"; readonly clip: string; readonly side: "in" | "out"; readonly part: FadePart }
  | { readonly kind: "gain"; readonly clip: string }
  | { readonly kind: "trim"; readonly clip: string; readonly side: "start" | "end" }
  | { readonly kind: "select"; readonly clip: string | null; readonly row: number }
  | { readonly kind: "grab"; readonly clip: string; readonly row: number }
  /** The lower half of a highlighted area (Clip Desk's grabber on the highlight): drag to lift
   *  the stretch out and move it; ⌥ copies, ⇧ keeps the time. */
  | { readonly kind: "area-grab"; readonly row: number }
  /** The bottom of a seam where two clips meet or overlap (the crossfade cursor): the only place a
   *  drag makes a crossfade. `part` is what it holds: the seam of two clips that only meet, which
   *  opens to whichever side it is pulled, or one end of a crossfade, or all of it. */
  | { readonly kind: "xfade"; readonly left: string; readonly right: string; readonly row: number; readonly part: XfadePart };

export type XfadePart = "seam" | "start" | "end" | "body";

export const EDGE_PX = 5;
export const TRIM_PX = 7;
export const FADE_TOP_PX = 24;
export const FADE_MIN_CLIP_PX = 60;
export const FADE_REACH_PX = 24;
/** With no fade, this much of the fade band at the clip's edge is still the trim. */
export const FADE_EDGE_PX = 5;
/** Trim reaches this far either side of an edge below the fade band, at most a fifth of the clip
 *  (owner's list, 2026-12-19: a trim that missed by a few pixels became a move). */
export const TRIM_REACH_PX = 11;
export const GAIN_H_PX = 22;
export const GAIN_FROM_PX = 8;
export const GAIN_TO_PX = 46;
export const GAIN_MIN_CLIP_PX = 100;
export const XFADE_H_PX = 26;
export const XFADE_REACH_PX = 9;

/** What the hint line under the timeline says for each zone (p. 16). */
export const HINTS: Record<Zone["kind"], string> = {
  none: "",
  ruler: "Click to place the playhead. Double-click fits the session.",
  "area-edge": "Drag to move the area's edge. ⌘ turns the magnet off.",
  fade: "Drag the fade's inner end for its length, its outer end in either direction, its middle to slide it.",
  gain: "Drag up or down to change the clip's gain. ⌥-click sets 0 dB.",
  trim: "Drag to trim: the edge moves, the clip and its audio stay where they are. ⌘ turns the magnet off.",
  select: "Click highlights the clip, a second click lets it go. Drag highlights an area. ⇧ adds to the selection.",
  grab: "Click highlights, click again lets go. Drag to move. ⇧ keeps the time, ⌥ copies, ⌘ turns the magnet off.",
  "area-grab": "Click lets the highlight go. Drag to lift the stretch out and move it. ⌥ copies, ⇧ keeps the time, ⌘ turns the magnet off.",
  xfade: "Drag to either side to crossfade these two clips.",
};

/** The fade zone names the part under the pointer (p. 39). */
export const FADE_HINTS: Record<FadePart, string> = {
  outer: "Drag the fade's outer end: outwards grows the clip, inwards starts the fade later.",
  inner: "Drag the square inwards to make or lengthen the fade; its inner end sets the length.",
  body: "Drag the fade's ramp to slide it; its length stays.",
};

/** The crossfade zone names what a drag holds. */
export const XFADE_HINTS: Record<XfadePart, string> = {
  seam: "Drag to either side to crossfade these two clips from their seam.",
  start: "Drag the crossfade's start in either direction. Onto its end: the clips meet with a cut.",
  end: "Drag the crossfade's end in either direction. Onto its start: the clips meet with a cut.",
  body: "Drag to slide the whole crossfade; its length stays.",
};

/** The Clip Desk demo's drawn cursors: a white outline round a dark stroke, so each reads on
 *  any waveform. */
function drawn(body: string, hx: number, hy: number, fallback: string): string {
  const gl = (d: string) => `<path d='${d}' stroke='#fff' stroke-width='4'/><path d='${d}' stroke='#10131a' stroke-width='1.8'/>`;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='28' height='28' viewBox='0 0 28 28' fill='none' stroke-linecap='round' stroke-linejoin='round'>${body.replace(/\{(.*?)\}/g, (_, d: string) => gl(d))}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${hx} ${hy}, ${fallback}`;
}
const CUR = {
  trimL: drawn("{M18 5H10V23H18}{M7 14H3M5 12L3 14L5 16}", 14, 14, "w-resize"),
  trimR: drawn("{M10 5H18V23H10}{M21 14H25M23 12L25 14L23 16}", 14, 14, "e-resize"),
  fade: drawn("{M6 22V6H22V22Z}{M6 22L22 6}{M14 14H22}", 14, 14, "crosshair"),
  xf: drawn("{M5 5H23V23H5Z}{M9 9L19 19M19 9L9 19}", 14, 14, "col-resize"),
  gain: drawn("{M14 4V24M10 8L14 4L18 8M10 20L14 24L18 20}", 14, 14, "ns-resize"),
};

export const CURSORS: Record<Zone["kind"], string> = {
  none: "default",
  ruler: "pointer",
  "area-edge": "ew-resize",
  fade: CUR.fade,
  gain: CUR.gain,
  trim: CUR.trimR,
  select: "text",
  grab: "grab",
  "area-grab": "grab",
  xfade: CUR.xf,
};

/** The cursor for a zone: a trim shows which edge it holds. */
export function cursorFor(z: Zone): string {
  if (z.kind === "trim") return z.side === "start" ? CUR.trimL : CUR.trimR;
  if (z.kind === "fade" && z.part === "body") return "move";
  if (z.kind === "xfade" && z.part === "body") return "move";
  return CURSORS[z.kind];
}

function clipBox(p: Project, v: DeckView, row: number, c: Clip): { x0: number; x1: number; y0: number; y1: number } {
  const y = rowY(p, v, row);
  return { x0: xOf(p, v, c.start), x1: xOf(p, v, clipEnd(c)), y0: y + CLIP_INSET, y1: y + rowH(p, v, row) - CLIP_INSET };
}

export function zoneAt(p: Project, v: DeckView, x: number, y: number): Zone {
  if (y < RULER_H) return { kind: "ruler" };
  // The lanes above the channels answer their own pointer (the tempo lane's beat ticks too).
  if (y < topH(p, v)) return { kind: "none" };
  const row = rowAt(p, v, y);
  if (row < 0) return { kind: "none" };

  // Area edge: within 5 px of either edge, on a channel the area covers.
  const a = v.area;
  if (a && row >= a.first && row <= a.last) {
    if (Math.abs(x - xOf(p, v, a.from)) <= EDGE_PX) return { kind: "area-edge", side: "start" };
    if (Math.abs(x - xOf(p, v, a.to)) <= EDGE_PX) return { kind: "area-edge", side: "end" };
  }

  const track = p.tracks[row]!;
  const lowerHalf = y >= rowY(p, v, row) + rowH(p, v, row) / 2;
  if (a && row >= a.first && row <= a.last && lowerHalf && x > xOf(p, v, a.from) && x < xOf(p, v, a.to)) return { kind: "area-grab", row };

  // The crossfade zone: the bottom 26 px within 9 px of a seam where two clips meet or overlap.
  const rowBottom = rowY(p, v, row) + rowH(p, v, row) - CLIP_INSET;
  if (rowBottom - y <= XFADE_H_PX && y <= rowBottom) {
    const cl = track.clips.filter((c) => !c.magic).slice().sort((m, n) => m.start - n.start);
    for (let i = 0; i + 1 < cl.length; i++) {
      const l = cl[i]!;
      const r = cl[i + 1]!;
      const end = clipEnd(l);
      if (r.start > end + Math.round(0.0015 * p.rate) || r.start <= l.start + Math.round(0.02 * p.rate)) continue;
      if (l.joinNext === r.id) continue;
      const lx = xOf(p, v, Math.min(r.start, end)) - XFADE_REACH_PX;
      const rx = xOf(p, v, Math.max(r.start, end)) + XFADE_REACH_PX;
      if (x < lx || x > rx) continue;
      const a = xOf(p, v, r.start);
      const b = xOf(p, v, end);
      // Once the overlap is an audible crossfade its two ends and its middle are held apart.
      const part: XfadePart = end - r.start <= Math.round(0.001 * p.rate) ? "seam" : b - a > 2 * XFADE_REACH_PX && x > a + XFADE_REACH_PX && x < b - XFADE_REACH_PX ? "body" : x - a <= b - x ? "start" : "end";
      return { kind: "xfade", left: l.id, right: r.id, row, part };
    }
  }

  // The topmost clip under the pointer: the one placed last (drawn last).
  // A magic crossfade the pointer is inside wins over a neighbour's trim margin, so it is never
  // trimmed through the clip beside it.
  const all = [...track.clips].reverse();
  const inside = (c: (typeof all)[number], m: number) => {
    const b = clipBox(p, v, row, c);
    return x >= b.x0 - m && x <= b.x1 + m && y >= b.y0 && y <= b.y1;
  };
  const hit = all.find((c) => "magic" in c && c.magic && inside(c, 0)) ?? all.find((c) => inside(c, TRIM_PX));
  if (!hit) return { kind: "select", clip: null, row };
  const b = clipBox(p, v, row, hit);
  const w = b.x1 - b.x0;

  // Fade handle: top 24 px of a clip at least 60 px wide (p. 21). Each fade has three parts
  // (p. 39): the outer end (at the clip's edge unless pulled in, and then ahead of trim), the
  // inner end, and the ramp between them.
  // A magic crossfade has no fade, gain or trim handles (p. 30).
  const handles = !("magic" in hit && hit.magic);
  if (handles && w >= FADE_MIN_CLIP_PX && y - b.y0 <= FADE_TOP_PX) {
    const px = (n: number): number => (n / p.rate) * v.pps;
    const ends = (side: "in" | "out"): { outer: number; inner: number } => {
      const len = px((side === "in" ? hit.fadeIn : hit.fadeOut) ?? 0);
      const off = px(side === "in" ? hit.fadeInOffset : hit.fadeOutOffset);
      // Distances in from the clip's own edge.
      return { outer: off, inner: off + len };
    };
    const part = (from: number, e: { outer: number; inner: number }): FadePart | null => {
      if (from > w / 2) return null;
      // No fade yet (owner's list, 2026-12-19): the clip's edge stays the trim even in the fade
      // band, and the square drawn just inside it grows a new fade.
      if (e.inner < 1 && e.outer < 1) return from > FADE_EDGE_PX && from <= FADE_REACH_PX ? "inner" : null;
      if (Math.abs(from - e.outer) <= TRIM_PX) return "outer";
      if (from < e.outer) return null;
      const reach = Math.max(e.outer + FADE_REACH_PX, e.inner + TRIM_PX);
      if (from > reach) return null;
      return e.inner - e.outer > 2 * TRIM_PX && from < e.inner - TRIM_PX ? "body" : "inner";
    };
    const pin = part(x - b.x0, ends("in"));
    if (pin) return { kind: "fade", clip: hit.id, side: "in", part: pin };
    const pout = part(b.x1 - x, ends("out"));
    if (pout) return { kind: "fade", clip: hit.id, side: "out", part: pout };
  }

  // Clip gain: the lower 22 px, 8 to 46 px in from the left, on a clip at least 100 px wide.
  if (handles && w >= GAIN_MIN_CLIP_PX && b.y1 - y <= GAIN_H_PX && x - b.x0 >= GAIN_FROM_PX && x - b.x0 <= GAIN_TO_PX) return { kind: "gain", clip: hit.id };

  // Trim: within 7 px of either edge.
  // An edge tied to a magic crossfade stays where the crossfade put it.
  const tiedMagic = (id: string | null | undefined) => !!id && track.clips.some((c) => c.id === id && c.magic);
  const startTied = track.clips.some((c) => c.magic && c.joinNext === hit.id);
  const endTied = "joinNext" in hit && tiedMagic(hit.joinNext);
  const reach = Math.max(TRIM_PX, Math.min(TRIM_REACH_PX, w / 5));
  if (handles && !startTied && Math.abs(x - b.x0) <= reach && x - b.x0 <= b.x1 - x) return { kind: "trim", clip: hit.id, side: "start" };
  if (handles && !endTied && Math.abs(x - b.x1) <= reach) return { kind: "trim", clip: hit.id, side: "end" };

  const mid = (b.y0 + b.y1) / 2;
  if (y < mid) return { kind: "select", clip: hit.id, row };
  return { kind: "grab", clip: hit.id, row };
}
