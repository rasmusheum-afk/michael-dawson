// The Audio Library's uses (draft pp. 10–12, "Audio clip manager"; docs/spec/panels/audio-library.md).
// Files and uses are separate: a library file is listed once, and every clip or take that plays
// it is a use, with what was done to it recorded on the use. Nothing here touches a file.
import { MODULE_NAMES } from "./desk.ts";
import type { Clip, Project } from "./model.ts";

export interface LibraryEntry {
  /** The path inside AudioLibrary/, such as "Drums/kick.wav". */
  readonly name: string;
  readonly fingerprint: string;
  readonly bytes: number;
  readonly modified?: number;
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

/** A file's length in samples at the project rate, when the project knows it. */
function lengthOf(p: Project, f: LibraryEntry): number {
  return p.pool.find((s) => s.fingerprint === f.fingerprint)?.length ?? 0;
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
