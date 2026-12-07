// The magnet on clip edges (draft pp. 20–21, "Specified, not in the demo yet"). While the magnet
// is on, a dragged edge lands on the nearest grid line it can reach. It cannot reach a line where
// the source has no audio, or where the clip would become shorter than 50 ms: there it stops at
// the limit and does not snap. ⌘ frees the edge to follow the pointer exactly.
import { anyClip, findSource, MIN_CLIP_MS, type Project } from "@md/project";
import { snapToEighth } from "./geometry.ts";

export const EDGE_SNAP_MIN_MS = 50;

export interface EdgeTarget {
  /** Where the edge goes, in samples. */
  readonly at: number;
  /** True when it landed on a grid line (the ghost line shows it). */
  readonly snapped: boolean;
}

export function edgeTarget(p: Project, clipId: string, side: "start" | "end", raw: number, magnet: boolean): EdgeTarget | null {
  // A clip, or a take put into a channel: its edge resizes it either way (p. 21).
  const c = anyClip(p, clipId);
  if (!c) return null;
  const src = findSource(p, c.source);
  const minFree = Math.round((MIN_CLIP_MS / 1000) * p.rate);
  const minSnap = Math.round((EDGE_SNAP_MIN_MS / 1000) * p.rate);
  const end = c.start + c.length;
  // The edge's reach: the source's audio on one side, the shortest clip on the other.
  const lo = side === "start" ? Math.max(0, c.start - c.sourceStart) : c.start + minFree;
  const hi = side === "start" ? end - minFree : c.start + ((src?.length ?? c.sourceStart + c.length) - c.sourceStart);
  const clamp = (t: number) => Math.max(lo, Math.min(hi, Math.round(t)));
  if (magnet) {
    const s = snapToEighth(p.rate, raw);
    const longEnough = side === "start" ? end - s >= minSnap : s - c.start >= minSnap;
    if (s >= lo && s <= hi && longEnough) return { at: s, snapped: true };
  }
  return { at: clamp(raw), snapped: false };
}
