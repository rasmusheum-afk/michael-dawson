// The smart tool's zones (draft pp. 19–21; docs/spec/rooms/deck.md). Every pointer position in
// the canvas belongs to exactly one zone, found by this one function from x, y and the
// selection; it drives the cursor, the tint, the hint line and the drag. First match wins.
//
// Phase 3 builds: area edge, fade handle, clip gain, trim, select (upper half or empty lane) and
// grab (lower half). The area grabber and the crossfade zone arrive with area moves and seam
// chips (docs/spec/gaps.md, "Deck zones not yet built").
import { clipEnd, type Clip, type Project } from "@md/project";
import { CLIP_INSET, rowAt, rowH, rowY, TOP_H, xOf, type DeckView } from "./geometry.ts";

export type Zone =
  | { readonly kind: "none" }
  | { readonly kind: "ruler" }
  | { readonly kind: "area-edge"; readonly side: "start" | "end" }
  | { readonly kind: "fade"; readonly clip: string; readonly side: "in" | "out" }
  | { readonly kind: "gain"; readonly clip: string }
  | { readonly kind: "trim"; readonly clip: string; readonly side: "start" | "end" }
  | { readonly kind: "select"; readonly clip: string | null; readonly row: number }
  | { readonly kind: "grab"; readonly clip: string; readonly row: number };

export const EDGE_PX = 5;
export const TRIM_PX = 7;
export const FADE_TOP_PX = 24;
export const FADE_MIN_CLIP_PX = 60;
export const FADE_REACH_PX = 24;
export const GAIN_H_PX = 22;
export const GAIN_FROM_PX = 8;
export const GAIN_TO_PX = 46;
export const GAIN_MIN_CLIP_PX = 100;

/** What the hint line under the timeline says for each zone (p. 16). */
export const HINTS: Record<Zone["kind"], string> = {
  none: "",
  ruler: "Click to place the playhead. Double-click fits the session.",
  "area-edge": "Drag to move the area's edge. ⌘ turns the magnet off.",
  fade: "Drag to set the fade's length.",
  gain: "Drag up or down to change the clip's gain. ⌥-click sets 0 dB.",
  trim: "Drag to trim; the audio stays in time. ⌘ turns the magnet off.",
  select: "Click selects. Drag highlights an area. ⇧ adds to the selection.",
  grab: "Drag to move. ⇧ keeps the time, ⌥ copies, ⌘ turns the magnet off.",
};

export const CURSORS: Record<Zone["kind"], string> = {
  none: "default",
  ruler: "pointer",
  "area-edge": "ew-resize",
  fade: "crosshair",
  gain: "ns-resize",
  trim: "col-resize",
  select: "text",
  grab: "grab",
};

function clipBox(p: Project, v: DeckView, row: number, c: Clip): { x0: number; x1: number; y0: number; y1: number } {
  const y = rowY(p, v, row);
  return { x0: xOf(p, v, c.start), x1: xOf(p, v, clipEnd(c)), y0: y + CLIP_INSET, y1: y + rowH(p, v, row) - CLIP_INSET };
}

export function zoneAt(p: Project, v: DeckView, x: number, y: number): Zone {
  if (y < TOP_H) return { kind: "ruler" };
  const row = rowAt(p, v, y);
  if (row < 0) return { kind: "none" };

  // Area edge: within 5 px of either edge, on a channel the area covers.
  const a = v.area;
  if (a && row >= a.first && row <= a.last) {
    if (Math.abs(x - xOf(p, v, a.from)) <= EDGE_PX) return { kind: "area-edge", side: "start" };
    if (Math.abs(x - xOf(p, v, a.to)) <= EDGE_PX) return { kind: "area-edge", side: "end" };
  }

  const track = p.tracks[row]!;
  // The topmost clip under the pointer: the one placed last (drawn last).
  const hit = [...track.clips].reverse().find((c) => {
    const b = clipBox(p, v, row, c);
    return x >= b.x0 - TRIM_PX && x <= b.x1 + TRIM_PX && y >= b.y0 && y <= b.y1;
  });
  if (!hit) return { kind: "select", clip: null, row };
  const b = clipBox(p, v, row, hit);
  const w = b.x1 - b.x0;

  // Fade handle: top 24 px of a clip at least 60 px wide.
  if (w >= FADE_MIN_CLIP_PX && y - b.y0 <= FADE_TOP_PX) {
    const fadeInPx = ((hit.fadeIn ?? 0) / p.rate) * v.pps;
    const fadeOutPx = ((hit.fadeOut ?? 0) / p.rate) * v.pps;
    const fromLeft = x - b.x0;
    const fromRight = b.x1 - x;
    const reachIn = Math.max(FADE_REACH_PX, fadeInPx + TRIM_PX);
    const reachOut = Math.max(FADE_REACH_PX, fadeOutPx + TRIM_PX);
    if (fromLeft > TRIM_PX && fromLeft <= reachIn && fromLeft < w / 2) return { kind: "fade", clip: hit.id, side: "in" };
    if (fromRight > TRIM_PX && fromRight <= reachOut && fromRight < w / 2) return { kind: "fade", clip: hit.id, side: "out" };
  }

  // Clip gain: the lower 22 px, 8 to 46 px in from the left, on a clip at least 100 px wide.
  if (w >= GAIN_MIN_CLIP_PX && b.y1 - y <= GAIN_H_PX && x - b.x0 >= GAIN_FROM_PX && x - b.x0 <= GAIN_TO_PX) return { kind: "gain", clip: hit.id };

  // Trim: within 7 px of either edge.
  if (Math.abs(x - b.x0) <= TRIM_PX) return { kind: "trim", clip: hit.id, side: "start" };
  if (Math.abs(x - b.x1) <= TRIM_PX) return { kind: "trim", clip: hit.id, side: "end" };

  const mid = (b.y0 + b.y1) / 2;
  return y < mid ? { kind: "select", clip: hit.id, row } : { kind: "grab", clip: hit.id, row };
}
