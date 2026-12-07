// Follow the music (draft pp. 24–25; docs/spec/rooms/deck.md): the grid takes the beats a band
// played on one channel. The engine finds them on the channel as it plays (rendered through
// resolve); these pure functions decide which channel and what the project keeps.
import { bump, done, GRID_BPM, refuse, STRAIGHT_GRID, SWING_MAX, SWING_MIN, type Edit, type Project } from "@md/project";

/** The tracker starts from the straight grid's tempo (p. 25, step 5). */
export const FOLLOW_START_BPM = GRID_BPM;

/** What the engine found (`Engine.follow`), in whole samples from time zero. */
export interface FoundBeats {
  readonly beats: readonly number[];
  readonly conf: readonly number[];
  readonly doubt: readonly number[];
  readonly swing: number;
}

/** The channel to follow (p. 24): channel 0 by default; with ⇧, the selected channel
 *  (build prompt §10, logged in docs/spec/gaps.md). -1 when there is no channel. */
export function followChannel(p: Project, selected: string | null, useSelected: boolean): number {
  if (p.tracks.length === 0) return -1;
  if (useSelected && selected) {
    const i = p.tracks.findIndex((t) => t.id === selected);
    if (i >= 0) return i;
  }
  return 0;
}

/** The hint the tracker reads (p. 25, step 5): the current grid's beats when it already has a
 *  shape, otherwise none. */
export function followHint(p: Project): readonly number[] | null {
  return p.grid.beats;
}

/** Why a channel cannot be followed, or null when it can. */
export function cannotFollow(p: Project, ti: number): string | null {
  const t = p.tracks[ti];
  if (!t) return "Import audio first: Follow the music listens to a channel.";
  if (t.clips.length === 0 && t.takes.length === 0) return `That channel has no audio to follow. Pick ${p.tracks[0]!.name}.`;
  return null;
}

/** Replace the grid with the beats found (p. 25, "What is applied"): the beat list, conformed,
 *  the swing, the doubtful beats and confidences; pins cleared. */
export function conformGrid(p: Project, ti: number, found: FoundBeats | null): Edit {
  const t = p.tracks[ti];
  if (!t) return refuse("That channel is gone. Nothing changed.");
  if (!found || found.beats.length < 2) return refuse(`${t.name} has no clear hits to follow. Nothing changed.`);
  for (let i = 0; i < found.beats.length; i++) {
    const b = found.beats[i]!;
    if (!Number.isSafeInteger(b) || (i > 0 && b <= found.beats[i - 1]!)) return refuse("The beats found are not in order. Nothing changed.");
  }
  const swing = Math.min(SWING_MAX, Math.max(SWING_MIN, found.swing));
  return done(bump({
    ...p,
    grid: { beats: [...found.beats], swing, conformed: true, follows: t.name, doubt: [...found.doubt], conf: [...found.conf], pins: [] },
  }));
}

/** Reset grid (p. 25): the straight 100 bpm grid again. */
export function resetGrid(p: Project): Edit {
  if (p.grid.beats === null && !p.grid.conformed && p.grid.swing === SWING_MIN) return refuse("The grid is already the straight 100 bpm grid.");
  return done(bump({ ...p, grid: STRAIGHT_GRID }));
}

/** The next doubtful beat after `current` (wrapping), for N (p. 25); null when there is none. */
export function nextDoubt(p: Project, current: number | null): number | null {
  const beats = p.grid.beats;
  const d = p.grid.doubt.filter((i) => beats !== null && i < beats.length);
  if (d.length === 0) return null;
  const after = d.find((i) => current === null || i > current);
  return after ?? d[0]!;
}
