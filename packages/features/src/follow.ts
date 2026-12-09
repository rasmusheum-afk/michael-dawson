// Grid to beat (owner's notes, 2026-12-09; was "Follow the music", draft pp. 24–25): the grid
// takes the beats a band played on one channel, so its lines fall on the hits and its tempo is
// the band's, beat by beat. The engine finds them on the channel as it plays (rendered through
// resolve); these pure functions decide which channel and what the project keeps. The tempo,
// metre, key, swing and where bar 1 starts can also be typed by hand.
import { barOneTime, beatAt, bump, done, GRID_BPM, GRID_BPM_MAX, GRID_BPM_MIN, gridBpm, METER_BEATS_MAX, refuse, STRAIGHT_GRID, SWING_MAX, SWING_MIN, type Edit, type Grid, type Project } from "@md/project";

/** The tracker starts from the straight grid's tempo (p. 25, step 5). */
export const FOLLOW_START_BPM = GRID_BPM;

/** What the engine found (`Engine.follow`), in whole samples from time zero. */
export interface FoundBeats {
  readonly beats: readonly number[];
  readonly conf: readonly number[];
  readonly doubt: readonly number[];
  readonly swing: number;
}

/** The channel to follow (p. 24): the selected channel when there is one (owner's notes,
 *  2026-12-09), else channel 0; ⇧ insists on the selected one. -1 when there is no channel. */
export function followChannel(p: Project, selected: string | null, useSelected: boolean): number {
  if (p.tracks.length === 0) return -1;
  if (selected) {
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
  if (!t) return "Import audio first: Grid to beat listens to a channel.";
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
    // Bar 1 starts on the first hit found; the metre and the key are kept.
    grid: { ...keep(p.grid), beats: [...found.beats], swing, conformed: true, follows: t.name, doubt: [...found.doubt], conf: [...found.conf], pins: [], bar1: 0 },
  }));
}

/** Reset grid (p. 25): the straight 100 bpm grid again, bar 1 where it was; the metre and the
 *  key are kept. */
export function resetGrid(p: Project): Edit {
  if (p.grid.beats === null && !p.grid.conformed && p.grid.swing === SWING_MIN && gridBpm(p) === GRID_BPM) return refuse("The grid is already the straight 100 bpm grid.");
  return done(bump({ ...p, grid: straightAt(p, GRID_BPM, SWING_MIN) }));
}

/** The metre and key, which every grid change keeps. */
function keep(g: Grid): Partial<Grid> {
  return { ...(g.meter ? { meter: g.meter } : {}), ...(g.key !== undefined ? { key: g.key } : {}) };
}

/** A straight grid at `bpm` whose bar 1 stays where it is now (to the nearest beat). */
function straightAt(p: Project, bpm: number, swing: number): Grid {
  // Bar 1 stays on its sample: the grid's beat 0 moves so that bar 1 is still the same beat.
  const at = barOneTime(p);
  const beat = (60 / bpm) * p.rate;
  const bar1 = p.grid.bar1 ?? 0;
  return { ...STRAIGHT_GRID, ...keep(p.grid), swing, bpm, bar1, origin: Math.round(at - bar1 * beat) };
}

/** Type the tempo (owner's notes, 2026-12-09): the grid becomes straight at that tempo, bar 1
 *  where it was. A grid found by Grid to beat is replaced; ⌘Z brings it back. */
export function setTempo(p: Project, bpm: number): Edit {
  if (!Number.isFinite(bpm) || bpm < GRID_BPM_MIN || bpm > GRID_BPM_MAX) return refuse(`The tempo takes ${GRID_BPM_MIN} to ${GRID_BPM_MAX} bpm.`);
  const v = Math.round(bpm * 100) / 100;
  if (p.grid.beats === null && gridBpm(p) === v) return refuse(`The grid is already at ${v} bpm.`);
  return done(bump({ ...p, grid: straightAt(p, v, p.grid.swing) }));
}

/** Type the metre: beats in a bar over the note that is one beat. Bar 1 stays where it is. */
export function setMeter(p: Project, beats: number, unit: number): Edit {
  if (!Number.isInteger(beats) || beats < 1 || beats > METER_BEATS_MAX) return refuse(`A bar takes 1 to ${METER_BEATS_MAX} beats.`);
  if (unit !== 2 && unit !== 4 && unit !== 8) return refuse("A beat is a half note (2), a quarter (4) or an eighth (8).");
  const m = p.grid.meter ?? { beats: 4, unit: 4 };
  if (m.beats === beats && m.unit === unit) return refuse(`The metre is already ${beats}/${unit}.`);
  return done(bump({ ...p, grid: { ...p.grid, meter: { beats, unit } } }));
}

/** Name the key, or clear it with null. */
export function setKey(p: Project, key: string | null): Edit {
  const k = key === null ? null : key.trim();
  if (k !== null && !KEYS.includes(k)) return refuse(`${k} is not a key the list holds.`);
  if ((p.grid.key ?? null) === k) return refuse(k ? `The key is already ${k}.` : "No key is set.");
  return done(bump({ ...p, grid: { ...p.grid, key: k } }));
}

/** Type the swing, 50 % (straight) to 75 %. */
export function setSwing(p: Project, percent: number): Edit {
  if (!Number.isFinite(percent) || percent < SWING_MIN * 100 || percent > SWING_MAX * 100) return refuse(`Swing takes ${SWING_MIN * 100} % (straight) to ${SWING_MAX * 100} %.`);
  const s = Math.round(percent * 10) / 1000;
  if (Math.abs(p.grid.swing - s) < 1e-9) return refuse(`The swing is already ${percent} %.`);
  return done(bump({ ...p, grid: { ...p.grid, swing: s } }));
}

/** Bar 1 starts on the beat nearest `t`; the bars before it become the pre-roll. */
export function setBarOne(p: Project, t: number): Edit {
  const k = Math.round(beatAt(p, t));
  if ((p.grid.bar1 ?? 0) === k) return refuse("Bar 1 already starts on that beat.");
  return done(bump({ ...p, grid: { ...p.grid, bar1: k } }));
}

/** The keys the key menu names. */
export const KEYS: readonly string[] = ["C", "C♯", "D♭", "D", "E♭", "E", "F", "F♯", "G♭", "G", "A♭", "A", "B♭", "B"].flatMap((n) => [`${n} major`, `${n} minor`]);

/** The next doubtful beat after `current` (wrapping), for N (p. 25); null when there is none. */
export function nextDoubt(p: Project, current: number | null): number | null {
  const beats = p.grid.beats;
  const d = p.grid.doubt.filter((i) => beats !== null && i < beats.length);
  if (d.length === 0) return null;
  const after = d.find((i) => current === null || i > current);
  return after ?? d[0]!;
}
