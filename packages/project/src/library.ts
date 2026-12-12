// The Audio Library's uses (draft pp. 10–12, "Audio clip manager"; docs/spec/panels/audio-library.md).
// Files and uses are separate: a library file is listed once, and every clip or take that plays
// it is a use, with what was done to it recorded on the use. Nothing here touches a file.
import { syncSource } from "./comping.ts";
import { MODULE_NAMES } from "./desk.ts";
import { barAndBeat, barName, barStart, beatAt, beatTime, meterOfBar, type Timed } from "./grid.ts";
import { bump, done, findSource, refuse, type Clip, type Edit, type Project, type Source, type Track } from "./model.ts";
import { samples } from "./samples.ts";

export interface LibraryEntry {
  /** The path inside AudioLibrary/, such as "Drums/kick.wav". */
  readonly name: string;
  readonly fingerprint: string;
  readonly bytes: number;
  readonly modified?: number;
  /** The file's length in seconds from its header, when the workspace could read one. */
  readonly seconds?: number;
}

/** One place a library file plays in the project. */
export interface LibraryUse {
  readonly clip: string;
  readonly track: string;
  readonly trackName: string;
  /** A clip on the channel, or a take put in over it. */
  readonly kind: "clip" | "take";
  readonly start: number;
  readonly length: number;
  /** What was done to the use: "trimmed", "−3.0 dB", "fade in", "+ EQ" and so on. */
  readonly edits: readonly string[];
}

/** What a use's recipe changes about the file, in words (p. 11: "trimmed", "reversed", "+ reverb"). */
export function useEdits(p: Project, c: Clip): string[] {
  const src = p.pool.find((s) => s.id === c.source);
  const out: string[] = [];
  if (src && (c.sourceStart > 0 || c.sourceStart + c.length < src.length)) out.push("trimmed");
  if (c.gain !== 1) {
    // Shown to a tenth of a dB; the gain itself is a plain multiplier.
    const db = c.gain > 0 ? (20 * Math.log10(c.gain)).toFixed(1) : "−∞";
    out.push(`${db.startsWith("-") ? `−${db.slice(1)}` : `+${db}`} dB`);
  }
  if (c.fadeIn !== null) out.push("fade in");
  if (c.fadeOut !== null) out.push("fade out");
  if (c.magic) out.push("magic crossfade");
  for (const m of c.effects) out.push(m.kind === "reverse" ? "reversed" : m.kind === "polarity" ? "polarity flipped" : `+ ${MODULE_NAMES[m.kind]}`);
  for (const s of p.sets) if (s.ids.includes(c.id)) for (const m of s.effects) out.push(`+ ${MODULE_NAMES[m.kind]} (${s.name})`);
  if (c.original) out.push("original chosen");
  return out;
}

/** Every use of the file with this fingerprint, channel by channel, in timeline order. */
export function libraryUses(p: Project, fingerprint: string): LibraryUse[] {
  const ids = new Set(p.pool.filter((s) => s.fingerprint === fingerprint).map((s) => s.id));
  const out: LibraryUse[] = [];
  for (const t of p.tracks) {
    const all: [Clip, "clip" | "take"][] = [...t.clips.map((c) => [c, "clip"] as [Clip, "clip"]), ...t.takes.map((c) => [c, "take"] as [Clip, "take"])];
    for (const [c, kind] of all.sort((a, b) => a[0].start - b[0].start)) {
      if (ids.has(c.source)) out.push({ clip: c.id, track: t.id, trackName: t.name, kind, start: c.start, length: c.length, edits: useEdits(p, c) });
    }
  }
  return out;
}

/** The channel whose takes the file belongs to, or null (pp. 30–31). */
export function takeOwner(p: Project, fingerprint: string): string | null {
  const fam = p.pool.find((s) => s.fingerprint === fingerprint && s.family !== null)?.family;
  if (!fam) return null;
  return p.tracks.find((t) => t.family === fam)?.name ?? null;
}

export type LibraryFilter = "all" | "used" | "unused";
export type LibrarySort = "name" | "date" | "length" | "uses";

/** A file's length in samples at the project rate: the project's when it holds the file, else
 *  from the file's header, else 0. */
function lengthOf(p: Project, f: LibraryEntry): number {
  return p.pool.find((s) => s.fingerprint === f.fingerprint)?.length ?? (f.seconds === undefined ? 0 : Math.round(f.seconds * p.rate));
}

/** The files to show: in `folder` (and its subfolders when `deep`, as a search is), matching
 *  `search` in their path, through the filter, in the chosen order. Ties keep name order. */
export function libraryList(p: Project, files: readonly LibraryEntry[], o: { folder: string; deep: boolean; search: string; filter: LibraryFilter; sort: LibrarySort }): LibraryEntry[] {
  const q = o.search.trim().toLowerCase();
  const uses = new Map(files.map((f) => [f.fingerprint, libraryUses(p, f.fingerprint).length]));
  const inFolder = (f: LibraryEntry) => {
    const at = f.name.lastIndexOf("/");
    const dir = at < 0 ? "" : f.name.slice(0, at);
    return dir === o.folder || ((o.deep || q !== "") && (o.folder === "" || dir.startsWith(`${o.folder}/`)));
  };
  const keep = files.filter((f) => inFolder(f) && (!q || f.name.toLowerCase().includes(q)) && (o.filter === "all" || (o.filter === "used") === (uses.get(f.fingerprint)! > 0)));
  const byName = (a: LibraryEntry, b: LibraryEntry) => a.name.localeCompare(b.name);
  const key: Record<LibrarySort, (a: LibraryEntry, b: LibraryEntry) => number> = {
    name: byName,
    date: (a, b) => (b.modified ?? 0) - (a.modified ?? 0),
    length: (a, b) => lengthOf(p, b) - lengthOf(p, a),
    uses: (a, b) => uses.get(b.fingerprint)! - uses.get(a.fingerprint)!,
  };
  return [...keep].sort((a, b) => key[o.sort](a, b) || byName(a, b));
}

/** A folder's total, such as "4 files · 6 uses": every file under it, at any depth (p. 11). */
export function folderTotal(p: Project, files: readonly LibraryEntry[], folder: string): { files: number; uses: number } {
  const under = files.filter((f) => folder === "" || f.name.startsWith(`${folder}/`));
  return { files: under.length, uses: under.reduce((n, f) => n + libraryUses(p, f.fingerprint).length, 0) };
}

export function countText(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

// ---- Channel folders (owner's notes, 2026-12-10; docs/spec/panels/audio-library.md) ----
// Each channel on the Deck has one folder in the Library, with its name and colour: the files on
// the channel and the files that are its takes. A file in no channel's folder is "Not in a
// channel". The folders are the project's view of the library: nothing moves on disk.

export interface ChannelFolder {
  readonly track: Track;
  readonly ti: number;
  /** The files the channel's clips play (its originals), in timeline order of first use. */
  readonly originals: readonly Source[];
  /** Its takes: the files of its family, and any other file put in over it, in pool order. */
  readonly takes: readonly Source[];
}

export function channelFolders(p: Project): ChannelFolder[] {
  return p.tracks.map((track, ti) => {
    const seen = new Set<string>();
    const originals: Source[] = [];
    for (const c of [...track.clips].sort((a, b) => a.start - b.start)) {
      const s = c.magic ? undefined : findSource(p, c.source);
      if (!s || seen.has(s.id)) continue;
      seen.add(s.id);
      originals.push(s);
    }
    const put = new Set(track.takes.map((k) => k.source));
    const takes = p.pool.filter((s) => !seen.has(s.id) && ((track.family !== null && s.family === track.family) || put.has(s.id)));
    return { track, ti, originals, takes };
  });
}

/** Whether a file is in a channel's folder: a clip or a take plays it, or it is one of a
 *  channel's takes. */
export function inChannel(p: Project, fingerprint: string): boolean {
  const mine = p.pool.filter((s) => s.fingerprint === fingerprint);
  if (mine.some((s) => s.family !== null && p.tracks.some((t) => t.family === s.family))) return true;
  return mine.length > 0 && libraryUses(p, fingerprint).length > 0;
}

/** The library files in no channel's folder, in name order. */
export function looseFiles(p: Project, files: readonly LibraryEntry[]): LibraryEntry[] {
  return files.filter((f) => !inChannel(p, f.fingerprint));
}

/** Where a file's first sample sits on the song's timeline: its origin less its sync offset
 *  (p. 23). A take put in from it takes its audio from there. */
export function sourceZero(s: Source): number {
  return s.origin - s.syncOffset;
}

/** The file's timestamp (owner's notes, 2026-12-10): the point in it, a transient or one set by
 *  hand, that the sync window lines up with the song. One step. */
export function setSourceHit(p: Project, sourceId: string, hit: number): Edit {
  const s = findSource(p, sourceId);
  if (!s) return refuse("That file is no longer in the project.");
  if (!Number.isSafeInteger(hit)) return refuse(`The hit must be a whole number of samples, got ${hit}.`);
  if (hit < 0 || hit >= s.length) return refuse(`That point is outside ${s.name}.`);
  if (s.hit === hit) return refuse(`The hit of ${s.name} is already there.`);
  return done(bump({ ...p, pool: p.pool.map((x) => (x.id === s.id ? { ...x, hit: samples(hit) } : x)) }), s.id);
}

/** Line a file up with the song (owner's notes, 2026-12-10): its first sample sits at `zero`
 *  from now on, so whenever it is used as a take it is already in place, and the takes already
 *  put in from it slide with it. It is marked synced. One step. */
export function alignSource(p: Project, sourceId: string, zero: number): Edit {
  const s = findSource(p, sourceId);
  if (!s) return refuse("That file is no longer in the project.");
  if (!Number.isSafeInteger(zero)) return refuse(`The place must be a whole number of samples, got ${zero}.`);
  if (zero + s.length <= 0) return refuse(`That puts all of ${s.name} before the song starts.`);
  if (zero === sourceZero(s) && s.synced) return refuse(`${s.name} already sits there.`);
  return syncSource(p, s.id, zero - sourceZero(s));
}

/** Take a file out of the project (owner's notes, 2026-12-10: a file can be removed from the
 *  Library). Refused while a clip or a take plays it: those go first. One step. */
export function removeSource(p: Project, sourceId: string): Edit {
  const s = findSource(p, sourceId);
  if (!s) return refuse("That file is no longer in the project.");
  const uses = libraryUses(p, s.fingerprint);
  const clips = uses.filter((u) => u.kind === "clip");
  const where = (us: readonly LibraryUse[]) => [...new Set(us.map((u) => u.trackName))].join(", ");
  if (clips.length) return refuse(`${s.name} plays in ${countText(clips.length, "clip", "clips")} on ${where(clips)}. Delete those first, then the file.`);
  if (uses.length) return refuse(`${s.name} plays as a take on ${where(uses)} in ${countText(uses.length, "place", "places")}. Put the original back there first (↑ ↓), then delete the file.`);
  return done(bump({ ...p, pool: p.pool.filter((x) => x.id !== s.id) }));
}

/** A song time typed in the sync window, as bar.beat ("5.1", "0.3" in the pre-roll), seconds
 *  ("12.5 s") or minutes and seconds ("1:02.5"): its sample, or why it does not read. */
export function parsePlace(p: Timed, text: string): number | string {
  const t = text.trim().replace(/\u2212/g, "-");
  const secs = /^(-?\d+(?:\.\d+)?)\s*s$/.exec(t);
  if (secs) return Math.round(Number(secs[1]) * p.rate);
  const clock = /^(\d+):(\d{1,2}(?:\.\d+)?)$/.exec(t);
  if (clock) return Math.round((Number(clock[1]) * 60 + Number(clock[2])) * p.rate);
  const bb = /^(-?\d+)(?:\.(\d+))?$/.exec(t);
  if (bb) {
    const bar = Number(bb[1]);
    const beat = bb[2] === undefined ? 1 : Number(bb[2]);
    const n = meterOfBar(p, bar).beats;
    if (beat < 1 || beat > n) return `Bar ${barName(bar)} has beats 1 to ${n}.`;
    return Math.round(beatTime(p, barStart(p, bar) + beat - 1));
  }
  return "Type where it falls as bar.beat, such as 5.1, or in seconds, such as 12.5 s.";
}

/** A song time as the sync window shows it: "5.1" on a beat's line, "5.1 + 12.5 ms" past it. */
export function placeName(p: Timed, t: number): string {
  const b = barAndBeat(p, t);
  const head = `${barName(b.bar)}.${b.beat}`;
  const line = Math.round(beatTime(p, Math.floor(beatAt(p, t) + 1e-9)));
  const off = ((t - line) / p.rate) * 1000;
  return Math.abs(off) < 0.05 ? head : `${head} + ${off.toFixed(1)} ms`;
}
