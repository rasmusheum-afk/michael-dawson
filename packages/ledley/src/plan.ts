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
    out.push(n.start, n.length, n.key * 100 + n.fine, 0.8, p.kind === "percussion" ? drumClass(n.key) : 0, g ? 1 : 0, g?.offset ?? 0, g?.length ?? 0, g?.x1 ?? 0, g?.y1 ?? 0, g?.x2 ?? 1, g?.y2 ?? 1);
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
  /** In dB, on top of the matched loudness; and the crossfades at its ends, in samples. */
  readonly gain: number;
  readonly fadeIn: number;
  readonly fadeOut: number;
}
/** A crossfade nobody has set, in seconds. */
export const FADE = 0.01;

/** The lead comp: between the marks, the chosen file, or the best one. */
export function compOf(c: Category, set: CategorySet | undefined, length: number, rate = 48_000): Stretch[] {
  const marks = [0, ...[...(set?.marks ?? [])].filter((m) => m > 0 && m < length).sort((a, b) => a - b), length];
  const best = c.files[0]!.id;
  // A crossfade is centred on its mark and never reaches past the middle of a stretch.
  const fade = (i: number) => (i <= 0 || i >= marks.length - 1 ? 0 : Math.min(set?.fades?.[String(marks[i]!)] ?? Math.round(FADE * rate), marks[i]! - marks[i - 1]!, marks[i + 1]! - marks[i]!));
  return marks.slice(0, -1).map((from, i) => {
    const id = set?.takes?.[String(from)];
    return { from, to: marks[i + 1]!, file: id && c.files.some((f) => f.id === id) ? id : best, gain: set?.gains?.[String(from)] ?? 0, fadeIn: fade(i), fadeOut: fade(i + 1) };
  });
}

/** The files ↑ and ↓ go through in a stretch: tier 1; with ⌥, the other tiers, tier 2 first. */
export function takesFor(c: Category, others: boolean): readonly string[] {
  return c.files.filter((f) => (others ? f.tier > 1 : f.tier === 1)).map((f) => f.id);
}

/** How early or late the rhythm's master lead plays, through the song: pairs of sample and
 *  lateness, each the middle of three hits so that one wild hit moves nothing. */
export function grooveOf(part: Part, pieces: readonly Pick<Stretch, "from" | "to" | "file">[], analyses: ReadonlyMap<string, Analysis>): Float64Array<ArrayBuffer> {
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

/** How far out a number from −1 to 1 lands when raised to a power, its side kept. For showing: the
 *  engine works out its own. */
export const panAt = (u: number, power: number): number => Math.sign(u) * Math.abs(u) ** power;

/** The number from −1 (left) to 1 each file of a song draws, 0 for the middle: `share` per cent of
 *  them leave it, each as far as its number raised to the set's power says (`panAt`). Drawn once for
 *  the whole song, tier by tier through all its categories, and evenly spread: the best files of
 *  different categories lie apart, and any choice of boxes stays about balanced. */
export function pansOf(cats: readonly Pick<Category, "id" | "files">[], o: Pick<ExportSet, "share" | "seed">): Map<string, number> {
  const out = new Map<string, number>();
  let who = lot("who", o.seed);
  let where = lot("where", o.seed);
  for (let tier = 1; tier <= 6; tier++) for (const c of cats) {
    const list = c.files.filter((f) => f.tier === tier).map((f) => ({ id: f.id, k: lot(f.id, o.seed) })).sort((a, b) => a.k - b.k);
    // Steps round a circle that keep neighbours apart and fill it evenly.
    for (const f of list) {
      const away = who * 100 < o.share;
      who = (who + 0.414_213_562_37) % 1;
      out.set(f.id, away ? 2 * where - 1 : 0);
      if (away) where = (where + 0.618_033_988_75) % 1;
    }
  }
  return out;
}

export interface Stem {
  readonly name: string;
  readonly song: string;
  readonly from: readonly { readonly category: string; readonly files: readonly string[] }[];
  /** Categories whose master lead is in it. */
  readonly masters: readonly string[];
  readonly loose?: boolean;
}

const safe = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim();

/** The stems the ticked boxes make: one of all of a song's, unless they are to be split. One song's,
 *  or every song's; what fits no part is a stem of its own. No two have one name. */
export function stemsOf(s: Session, sorted: Sorted, only: string | null = null): Stem[] {
  const o = s.out;
  const stems: Stem[] = [];
  const tierText = (t: readonly number[]) => (t.length === 6 ? "all tiers" : `tier ${t.join("+")}`);
  type Box = { readonly c: Category; readonly tiers: readonly number[]; readonly master: boolean };
  for (const song of s.songs) {
    if (only !== null && song.id !== only) continue;
    const rows = sorted.categories.filter((c) => c.song === song.id).map((c): Box => ({
      c, tiers: [...(o.tiers[c.id] ?? [])].filter((t) => c.files.some((f) => f.tier === t)).sort((a, b) => a - b), master: !!o.masters[c.id],
    })).filter((r) => r.tiers.length || r.master);
    const add = (boxes: readonly Box[]) => {
      const on = boxes.filter((b) => b.tiers.length || b.master);
      if (!on.length) return;
      const cats = on.length > 3 ? `${on.length} categories` : on.map((b) => b.c.name).join(", ");
      const tiers = [...new Set(on.map((b) => [...(b.tiers.length ? [tierText(b.tiers)] : []), ...(b.master ? ["master lead"] : [])].join(" and ")))];
      stems.push({
        name: safe(`${song.name} - ${cats} - ${tiers.length === 1 ? tiers[0] : "mix"}`), song: song.id, masters: on.filter((b) => b.master).map((b) => b.c.id),
        from: on.filter((b) => b.tiers.length).map((b) => ({ category: b.c.id, files: b.c.files.filter((f) => b.tiers.includes(f.tier)).map((f) => f.id) })),
      });
    };
    const groups = o.byCategory ? rows.map((r) => [r]) : [rows];
    for (const g of groups) {
      if (!o.byTier) add(g);
      else {
        for (let t = 1; t <= 6; t++) add(g.map((r) => ({ c: r.c, tiers: r.tiers.filter((x) => x === t), master: false })));
        add(g.map((r) => ({ c: r.c, tiers: [], master: r.master })));
      }
    }
  }
  if (o.loose && sorted.loose.length) stems.push({ name: "Uncategorized", song: "", masters: [], from: [{ category: "", files: sorted.loose.map((a) => a.id) }], loose: true });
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
