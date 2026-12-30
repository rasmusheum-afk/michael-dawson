// What is rendered and summed: the rhythm every part follows, where a part's lead comp takes each
// stretch from, how files are spread left to right, and which stems the ticked boxes make.
import { PER_NOTE, type Analysis, type Category, type Sorted } from "./sort.ts";
import { songLength, type CategorySet, type ExportSet, type Master, type Part, type Session } from "./model.ts";

/** A part as the engine reads it (crates/ledley, `Part::read`). */
export function partValues(p: Part, drumClass: (key: number) => number): Float64Array<ArrayBuffer> {
  const kind = { mono: 0, poly: 1, chords: 2, percussion: 3 }[p.kind];
  const out = [kind];
  for (const n of p.notes) {
    const g = n.glide;
    out.push(n.start, n.length, n.key * 100 + n.fine, n.velocity, p.kind === "percussion" ? drumClass(n.key) : 0, g ? 1 : 0, g?.offset ?? 0, g?.length ?? 0, g?.x1 ?? 0, g?.y1 ?? 0, g?.x2 ?? 1, g?.y2 ?? 1);
  }
  return new Float64Array(out);
}

/** The master lead of a category: chosen by the user, else its best recording. */
export function masterOf(s: Session, c: Category): Master {
  const m = s.categories[c.id]?.master;
  if (m && "comp" in m && s.categories[c.id]?.lead) return m;
  if (m && "file" in m && c.files.some((f) => f.id === m.file)) return m;
  return { file: c.files[0]!.id };
}

/** The category every other one in the song takes its time from: the user's, else the largest
 *  percussion one that plays everything, else any percussion; null follows the MIDI alone. */
export function rhythmOf(s: Session, song: string, cats: readonly Category[]): Category | null {
  const here = cats.filter((c) => c.song === song);
  const own = s.rhythm[song];
  if (own === "midi") return null;
  const said = here.find((c) => c.id === own);
  if (said) return said;
  const drums = here.filter((c) => c.part.kind === "percussion");
  return drums.sort((a, b) => Number(b.id.includes("|all|")) - Number(a.id.includes("|all|")) || b.files.length - a.files.length)[0] ?? null;
}

export interface Stretch {
  readonly from: number;
  readonly to: number;
  readonly file: string;
}

/** The lead comp: between the marks, the chosen file, or the best one. */
export function compOf(c: Category, set: CategorySet | undefined, length: number): Stretch[] {
  const marks = [0, ...[...(set?.marks ?? [])].filter((m) => m > 0 && m < length).sort((a, b) => a - b), length];
  const best = c.files[0]!.id;
  return marks.slice(0, -1).map((from, i) => {
    const id = set?.takes?.[String(from)];
    return { from, to: marks[i + 1]!, file: id && c.files.some((f) => f.id === id) ? id : best };
  });
}

/** The files ↑ and ↓ go through in a stretch: tier 1; with ⌥, the other tiers, tier 2 first. */
export function takesFor(c: Category, others: boolean): readonly string[] {
  return c.files.filter((f) => (others ? f.tier > 1 : f.tier === 1)).map((f) => f.id);
}

/** How early or late the rhythm's master lead plays, through the song: pairs of sample and
 *  lateness, each the middle of three hits so that one wild hit moves nothing. */
export function grooveOf(part: Part, pieces: readonly Stretch[], analyses: ReadonlyMap<string, Analysis>): Float64Array<ArrayBuffer> {
  const pts: [number, number][] = [];
  part.notes.forEach((n, i) => {
    const p = pieces.find((x) => n.start >= x.from && n.start < x.to);
    const r = p && analyses.get(p.file)?.reads;
    const late = r?.[i * PER_NOTE + 2];
    if (r?.[i * PER_NOTE + 1] === 1 && late !== null && late !== undefined) {
      const last = pts[pts.length - 1];
      // Hits that start together count as one.
      if (last && n.start - last[0] < 480) last[1] = (last[1] + late) / 2;
      else pts.push([n.start, late]);
    }
  });
  const mid = pts.map((_, i) => [pts[Math.max(0, i - 1)]![1], pts[i]![1], pts[Math.min(pts.length - 1, i + 1)]![1]].sort((a, b) => a - b)[1]!);
  return new Float64Array(pts.flatMap((p, i) => [p[0], mid[i]!]));
}

/** A seeded number from 0 to 1 for a name. */
function lot(name: string, seed: number): number {
  let h = 0x811c9dc5 ^ seed;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 2 ** 32;
}

/** Where each file sits, −1 left to 1 right: drawn by lot, once for the whole song, so that the
 *  shares hold within every tier and any choice of tiers stays balanced. */
export function pansOf(c: Pick<Category, "id" | "files">, o: Pick<ExportSet, "left" | "right" | "amount" | "seed">): Map<string, number> {
  const out = new Map<string, number>();
  // Its own start in every category: else the best file of each would sit on the same side.
  let carry = lot(c.id, o.seed);
  for (let tier = 1; tier <= 6; tier++) {
    const list = c.files.filter((f) => f.tier === tier).map((f) => ({ id: f.id, k: lot(f.id, o.seed) })).sort((a, b) => a.k - b.k);
    // Each takes its turn round a circle of 100: left, right, middle. The step keeps neighbours apart.
    for (const f of list) {
      const at = carry * 100;
      out.set(f.id, at < o.left ? -o.amount : at < o.left + o.right ? o.amount : 0);
      carry = (carry + 0.618_033_988_75) % 1;
    }
  }
  return out;
}

export interface Stem {
  readonly name: string;
  readonly song: string;
  /** Files by category; a master lead alone has one and `master`. */
  readonly from: readonly { readonly category: string; readonly files: readonly string[] }[];
  readonly master?: string;
  readonly loose?: boolean;
}

const safe = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim();

/** The stems the ticked boxes make, in the matrix's order; no two with one name. */
export function stemsOf(s: Session, sorted: Sorted): Stem[] {
  const o = s.out;
  const stems: Stem[] = [];
  const song = (id: string) => s.songs.find((x) => x.id === id)?.name ?? "Song";
  const joined = new Map<string, { category: string; files: string[] }[]>();
  const tierText = (t: readonly number[]) => (t.length === 6 ? "all tiers" : `tier ${t.join("+")}`);
  for (const c of sorted.categories) {
    const tiers = [...(o.tiers[c.id] ?? [])].sort();
    const files = (t: readonly number[]) => c.files.filter((f) => t.includes(f.tier)).map((f) => f.id);
    if (o.masters[c.id]) stems.push({ name: safe(`${song(c.song)} - ${c.name} - master lead`), song: c.song, from: [], master: c.id });
    if (files(tiers).length === 0) continue;
    if (o.join === "song") joined.set(c.song, [...(joined.get(c.song) ?? []), { category: c.id, files: files(tiers) }]);
    else if (o.join === "box") {
      for (const t of tiers) if (files([t]).length) stems.push({ name: safe(`${song(c.song)} - ${c.name} - tier ${t}`), song: c.song, from: [{ category: c.id, files: files([t]) }] });
    } else stems.push({ name: safe(`${song(c.song)} - ${c.name} - ${tierText(tiers)}`), song: c.song, from: [{ category: c.id, files: files(tiers) }] });
  }
  for (const [id, from] of joined) stems.push({ name: safe(`${song(id)} - stems together`), song: id, from });
  if (o.loose && sorted.loose.length) stems.push({ name: "Uncategorized", song: "", from: [{ category: "", files: sorted.loose.map((a) => a.id) }], loose: true });
  const seen = new Map<string, number>();
  return stems.map((x) => {
    const k = x.name.toLowerCase();
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    return n > 1 ? { ...x, name: `${x.name} (${n})` } : x;
  });
}

/** A short name for a recipe: the same recipe, the same render. */
export function keyOf(...what: readonly unknown[]): string {
  const text = JSON.stringify(what);
  const mix = (seed: number) => {
    let h = seed;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) + (h >>> 13);
    return (h >>> 0).toString(16).padStart(8, "0");
  };
  return mix(0x811c9dc5) + mix(0x1b873593) + mix(0x9e3779b9);
}

export { songLength };
