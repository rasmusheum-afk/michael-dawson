// Copy, cut, paste and duplicate (draft p. 32, "Copy, cut, paste, duplicate and moving areas";
// docs/spec/rooms/deck.md). A copy is the audio as it plays: the channel resolved (takes over
// clips) and cut to the span, as a list of pieces with source, window and gain. A paste puts the
// pieces in as takes with a fence equal to the pasted span, covering what is under them, so
// everything pasted can be moved, resized, faded and taken out again without harming what it
// covered. A paste keeps where the copy sat against the grid (owner's notes, 2026-12-10): it lands
// as far from the eighth nearest the playhead as the copy was from its own eighth.
import { cutTakes } from "./comping.ts";
import { eighthLine, type Timed } from "./grid.ts";
import { bump, clipEnd, done, refuse, replaceTrack, takeId, type Edit, type Module, type Project, type Take } from "./model.ts";
import { heldIn, heldOut, resolveTrack, ms, DEFAULT_FADE_MS } from "./resolve.ts";
import { samples } from "./samples.ts";

export interface CopiedPiece {
  readonly name: string;
  readonly source: string;
  readonly sourceStart: number;
  /** From the copied span's start. */
  readonly start: number;
  readonly length: number;
  readonly gain: number;
  /** null where the span cut the piece: the paste gives that edge the default fade. */
  readonly fadeIn: number | null;
  readonly fadeOut: number | null;
  /** The edge is a render's own (its audio already holds the fade there): pasted, it stays so,
   *  with no second fade on top. */
  readonly heldIn?: boolean;
  readonly heldOut?: boolean;
  readonly effects: readonly Module[];
}

export interface Clipboard {
  readonly length: number;
  /** Where the copy came from, for paste in place (⇧⌘V). */
  readonly from: number;
  /** How far the copy's start lies from the eighth of the grid nearest to it, in samples
   *  (negative before it). A paste keeps it (owner's notes, 2026-12-10). */
  readonly offset: number;
  /** One row per copied channel, top first; empty rows keep the channel spacing. */
  readonly rows: readonly (readonly CopiedPiece[])[];
}

/** Copy the audio of channels `first` to `last` between `from` and `to`, as it plays. */
export function copyArea(p: Project, first: number, last: number, from: number, to: number): { ok: true; clipboard: Clipboard } | { ok: false; reason: string } {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to <= from) return { ok: false, reason: "Highlight an area or select clips first." };
  const lo = Math.max(0, first);
  const hi = Math.min(last, p.tracks.length - 1);
  if (hi < lo) return { ok: false, reason: "That channel is no longer in the project." };
  const rows: CopiedPiece[][] = [];
  let any = false;
  for (let ti = lo; ti <= hi; ti++) {
    const t = p.tracks[ti]!;
    const all = [...t.clips, ...t.takes];
    const row: CopiedPiece[] = [];
    for (const pc of resolveTrack(t, p.rate)) {
      const end = pc.start + pc.length;
      if (end <= from || pc.start >= to) continue;
      const c = all.find((x) => x.id === pc.clip);
      if (c?.magic) return { ok: false, reason: "The area runs through a magic crossfade. Copying one is not built yet: copy either side of it." };
      const a = Math.max(from, pc.start);
      const b = Math.min(to, end);
      const prev = row[row.length - 1];
      // Pieces that played as one (a join: same source, windows meeting, no fade) stay one piece.
      if (prev && pc.fadeIn === 0 && prev.fadeOut === 0 && prev.source === pc.source && prev.start + prev.length === a - from && prev.sourceStart + prev.length === pc.sourceStart + (a - pc.start) && prev.gain === pc.gain) {
        row[row.length - 1] = { ...prev, length: prev.length + (b - a), fadeOut: b === end ? pc.fadeOut : null };
      } else {
        // A render's held edge copies as held; any other edge the span did not cut keeps its fade.
        const hIn = a === pc.start && pc.fadeIn === 0 && !!c && heldIn(c) && pc.sourceStart === c.sourceStart;
        const hOut = b === end && pc.fadeOut === 0 && !!c && heldOut(c) && pc.sourceStart + pc.length === c.sourceStart + c.length;
        row.push({ name: c?.name ?? "Pasted", source: pc.source, sourceStart: pc.sourceStart + (a - pc.start), start: a - from, length: b - a, gain: pc.gain, fadeIn: a === pc.start ? pc.fadeIn : null, fadeOut: b === end ? pc.fadeOut : null, ...(hIn ? { heldIn: true } : {}), ...(hOut ? { heldOut: true } : {}), effects: c?.effects ?? [] });
      }
      any = true;
    }
    // The tail of a crossfade at the span's edge lies wholly under its neighbour: it is part of
    // that neighbour's fade, not audio of its own, so it is left out.
    rows.push(row.filter((x, i) => !row.some((y, j) => j !== i && y.start <= x.start && y.start + y.length >= x.start + x.length && (y.length > x.length || j > i))));
  }
  if (!any) return { ok: false, reason: "There is no audio there to copy." };
  return { ok: true, clipboard: { length: to - from, from, offset: from - eighthLine(p, from), rows } };
}

/**
 * Where a paste near `at` (the playhead) lands (owner's notes, 2026-12-10: "near the same nearest
 * beat or subdivision"): as far from an eighth of the grid as the copy was from its own nearest
 * eighth, at the eighth that puts it nearest to `at`. Eighths are the magnet's grid (p. 21), so
 * swing and the tempo map are followed. Never before the session's start.
 */
export function pastePoint(p: Timed, cb: Pick<Clipboard, "offset">, at: number): number {
  const off = cb.offset;
  const t = eighthLine(p, at - off) + off;
  return t >= 0 ? t : eighthLine(p, Math.max(0, -off), "later") + off;
}

/** The span from the earliest start to the latest end of clips, and the channels they are on. */
export function clipsExtent(p: Project, ids: readonly string[]): { first: number; last: number; from: number; to: number } | null {
  let first = Infinity;
  let last = -1;
  let from = Infinity;
  let to = -Infinity;
  p.tracks.forEach((t, ti) => {
    for (const c of [...t.clips, ...t.takes]) {
      if (!ids.includes(c.id)) continue;
      first = Math.min(first, ti);
      last = Math.max(last, ti);
      from = Math.min(from, c.start);
      to = Math.max(to, clipEnd(c));
    }
  });
  return last < 0 ? null : { first, last, from, to };
}

/**
 * Put a copy in at `at` with its top row on channel `ti`, keeping the channel spacing. Each piece
 * goes in as a take fenced by the pasted span; what lies under the span is covered, not changed.
 * Returns the pasted span so it can stay highlighted.
 */
export function pasteAt(p: Project, cb: Clipboard, ti: number, at: number): Edit & { readonly area?: { from: number; to: number; first: number; last: number } } {
  if (!Number.isSafeInteger(at) || at < 0) return refuse("Paste lands before the start of the session.");
  if (!p.tracks[ti]) return refuse("Click a channel's name to choose where to paste.");
  const last = ti + cb.rows.length - 1;
  if (last >= p.tracks.length) return refuse(`The copy spans ${cb.rows.length} channels; there ${p.tracks.length - ti === 1 ? "is 1 channel" : `are ${p.tracks.length - ti} channels`} from there down.`);
  const from = at;
  const to = at + cb.length;
  const fade = ms(p.rate, DEFAULT_FADE_MS);
  let q = p;
  cb.rows.forEach((row, r) => {
    if (row.length === 0) return;
    const k = ti + r;
    q = cutTakes(q, k, from, to);
    const added: Take[] = [];
    for (const pc of row) {
      const [id, next] = takeId(q, "k");
      q = next;
      added.push({
        id,
        name: pc.name,
        source: pc.source,
        sourceStart: samples(pc.sourceStart),
        start: samples(at + pc.start),
        length: samples(pc.length),
        gain: pc.gain,
        // The default fade is resolve's; keep only fades longer than it.
        fadeIn: pc.fadeIn !== null && pc.fadeIn > fade ? samples(pc.fadeIn) : null,
        fadeOut: pc.fadeOut !== null && pc.fadeOut > fade ? samples(pc.fadeOut) : null,
        fadeInOffset: samples(0),
        fadeOutOffset: samples(0),
        anchor: null,
        joinNext: null,
        magic: null,
        effects: pc.effects,
        fence: { from: samples(from), to: samples(to) },
        win: 0,
        ...(pc.heldIn || pc.heldOut ? { held: { ...(pc.heldIn ? { in: samples(pc.sourceStart) } : {}), ...(pc.heldOut ? { out: samples(pc.sourceStart + pc.length) } : {}) } } : {}),
      });
    }
    const t = q.tracks[k]!;
    q = replaceTrack(q, k, { ...t, takes: [...t.takes, ...added] });
  });
  return { ...done(bump(q)), area: { from, to, first: ti, last } };
}
