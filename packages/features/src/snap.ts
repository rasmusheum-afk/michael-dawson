// Snap: place a clip by its hit, not by its edge (draft p. 25; docs/spec/rooms/deck.md). Pure:
// the audio analysis comes in through `Analysis`, which the session answers with the engine's
// onset detector (WebAssembly), so every number here is an integer sample.
import { anyClip, eighthLine, findClip, type Clip, type LineChoice, type Project } from "@md/project";

/** What the features read about audio. Positions are absolute source samples. */
export interface Analysis {
  onsets(source: string, from: number, n: number, minRiseDb: number): readonly { readonly at: number; readonly rise: number }[];
  gaps(source: string, from: number, n: number): readonly { readonly start: number; readonly end: number }[];
  audibleEnd(source: string, from: number, n: number): number;
}

/** Snap's onset threshold: a rise of 12 dB on the full band (p. 25). */
export const SNAP_RISE_DB = 12;

const ms = (rate: number, v: number) => Math.round((v / 1000) * rate);

/** The clip's anchor in source samples: the user's, while it lies inside the clip, else the first
 *  onset from 2 ms before the clip's start to its end. Null when there is no clear hit. */
export function anchorOf(p: Project, c: Clip, a: Analysis): { at: number; user: boolean } | null {
  if (c.anchor !== null && c.anchor >= c.sourceStart && c.anchor < c.sourceStart + c.length) return { at: c.anchor, user: true };
  const from = Math.max(0, c.sourceStart - ms(p.rate, 2));
  const first = a.onsets(c.source, from, c.sourceStart + c.length - from, SNAP_RISE_DB)[0];
  return first ? { at: first.at, user: false } : null;
}

export type SnapPlan =
  | { readonly ok: true; readonly ids: readonly string[]; readonly delta: number; readonly hit: number; readonly line: number; readonly anchor?: { readonly clip: string; readonly at: number } }
  | { readonly ok: false; readonly reason: string; readonly onLine?: boolean };

/**
 * Plan a Snap of the selected clips: the first clip's hit goes to its nearest (or earlier, or
 * later) eighth line, and every selected clip moves by the same amount, keeping their relation
 * (p. 25). With an area inside one clip, the strongest transient in the area (10 ms of slack at
 * each end) becomes that clip's anchor and the clip snaps by it.
 */
/** The highlighted hit (p. 25, and K on the tempo lane): the strongest transient inside an area
 *  on one clip, with 10 ms of slack at each end. `at` is in source samples, `hit` on the
 *  timeline. */
export function hitIn(p: Project, a: Analysis, area: { readonly row: number; readonly from: number; readonly to: number }, what = "choose its hit, or select clips to snap"): { readonly ok: true; readonly clip: Clip; readonly at: number; readonly hit: number } | { readonly ok: false; readonly reason: string } {
  const track = p.tracks[area.row];
  // A highlight that reaches past a clip is trimmed to the audio inside it (owner's list,
  // 2026-12-19: no refusal; the clip it covers most is the one meant).
  let c: Clip | undefined;
  let most = 0;
  for (const x of track?.clips ?? []) {
    const o = Math.min(area.to, x.start + x.length) - Math.max(area.from, x.start);
    if (o > most) {
      most = o;
      c = x;
    }
  }
  if (!c) return { ok: false, reason: `Highlight part of a clip to ${what}: there is no audio in the highlighted stretch.` };
  area = { ...area, from: Math.max(area.from, c.start), to: Math.min(area.to, c.start + c.length) };
  const slack = ms(p.rate, 10);
  const from = Math.max(c.sourceStart, c.sourceStart + (area.from - c.start) - slack);
  const to = Math.min(c.sourceStart + c.length, c.sourceStart + (area.to - c.start) + slack);
  const found = a.onsets(c.source, from, to - from, SNAP_RISE_DB);
  if (found.length === 0) return { ok: false, reason: `There is no clear hit in the highlighted part of ${c.name}. Highlight a note's start.` };
  let best = found[0]!;
  for (const o of found) if (o.rise > best.rise) best = o;
  return { ok: true, clip: c, at: best.at, hit: c.start + (best.at - c.sourceStart) };
}

export function planSnap(p: Project, ids: readonly string[], choice: LineChoice, a: Analysis, area?: { readonly row: number; readonly from: number; readonly to: number }): SnapPlan {
  let targets = ids.filter((id) => findClip(p, id) !== null);
  let anchor: { clip: string; at: number } | undefined;
  let hit: number | null = null;
  if (area) {
    const h = hitIn(p, a, area);
    if (!h.ok) return h;
    anchor = { clip: h.clip.id, at: h.at };
    targets = [h.clip.id];
    hit = h.hit;
  }
  if (targets.length === 0) return { ok: false, reason: "Select a clip to snap first." };
  // The first clip is the earliest one.
  const clips = targets.map((id) => anyClip(p, id)!).sort((x, y) => x.start - y.start);
  const lead = clips[0]!;
  if (hit === null) {
    const an = anchorOf(p, lead, a);
    if (!an) return { ok: false, reason: `${lead.name} has no clear hit to snap by. Highlight a note's start inside it and press G again.` };
    hit = lead.start + (an.at - lead.sourceStart);
  }
  const line = eighthLine(p, hit, choice);
  const delta = line - hit;
  if (delta === 0 && !anchor) return { ok: false, reason: `${lead.name}'s hit is already on the line.`, onLine: true };
  return anchor ? { ok: true, ids: targets, delta, hit, line, anchor } : { ok: true, ids: targets, delta, hit, line };
}
