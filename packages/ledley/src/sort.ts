// From analyses to categories and tiers (the owner's plan, steps 2.1 to 2.6): by song and part, then
// by which notes a recording plays, then by what its name says, and in each category six tiers by a
// score of audio, timing and pitch. Splits are careful: a group must be more than a tenth of its
// part and at least two recordings, and show a clear pattern.
import { drumClass, DRUM_NAMES } from "./midi.ts";
import { FAMILIES, instrumentOf } from "./names.ts";
import { placesOf } from "./timeline.ts";
import { partStart, type Part, type Ruling, type Session, type Weights } from "./model.ts";
import { quality, usualOf, type Found, type Sound, type Usual } from "./quality.ts";

/** How sure NISQA's network and DNSMOS's are that a machine sings: above zero for yes, below for no. */
export interface Voice {
  readonly nisqa: number;
  readonly dnsmos: number;
}
/** What was measured on one recording, kept beside the session. `reads` holds six values a note. */
export interface Analysis {
  readonly id: string;
  /** Null: it fits no part. */
  readonly part: string | null;
  /** The part's notes as they were when it was read (`keyOf`): other notes, and it is out of date. */
  readonly of?: string;
  /** Song sample its first one lies on, with the part's first note at `origin`: when the part is
   *  moved, the recording follows it (`startOf`). */
  readonly offset: number;
  readonly origin?: number;
  /** Where else it is laid, in samples after `offset`: none for most, more for a loop copied. */
  readonly copies?: readonly number[];
  /** Every place it fits about as well, best first; one or none for most. */
  readonly places?: readonly { readonly at: number; readonly fit: number }[];
  /** How long it plays, in samples: copies closer than this would lie on each other. */
  readonly span?: number;
  readonly octave: number;
  readonly fit: number;
  readonly rival: number;
  readonly next: { readonly part: string; readonly fit: number } | null;
  readonly seconds: number;
  readonly level: number;
  readonly floor: number | null;
  /** What is wrong with it, and which way of measuring it that is (`READING`). */
  readonly sound?: Sound;
  readonly by?: number;
  /** What two networks make of a voice; none for other sounds. */
  readonly voice?: Voice;
  readonly clean: boolean;
  readonly comb: number;
  readonly lufs: number;
  readonly reads: readonly (number | null)[];
  /** Read on a part or at places the user chose, `said` which. `own` is what the matching had found, to go back to. */
  readonly asked?: boolean;
  readonly said?: string;
  readonly own?: Analysis;
}
export const PER_NOTE = 6;

/** Where a recording starts now, the part moved or not since it was read. */
export const startOf = (a: Analysis, part: Part): number => a.offset + (a.origin === undefined ? 0 : partStart(part) - a.origin);

/** What the user said about where a recording goes, as one word; none: "". */
export const saidOf = (r: Ruling | undefined): string => (typeof r?.part === "string" || r?.places ? JSON.stringify([r.part ?? null, r.places ?? null]) : "");

export interface Scored {
  readonly id: string;
  readonly score: number;
  readonly audio: number;
  readonly timing: number;
  readonly pitch: number | null;
  /** What was taken off the audio score for, the worst first. */
  readonly faults: readonly Found[];
  /** 1 to 6. */
  readonly tier: number;
}

export interface Category {
  readonly id: string;
  readonly song: string;
  readonly part: Part;
  readonly name: string;
  /** What sets it apart within the part, in words. */
  readonly detail: string;
  /** Best first. */
  readonly files: readonly Scored[];
}

/** Where each tier ends, in per cent from the top (the owner's table; the last is 40 %). */
export const TIER_ENDS = [5, 15, 30, 45, 60, 100] as const;
export const SHARE = 0.1;

export function weightsOf(s: Session, category: string, part: Part): Weights {
  return s.categories[category]?.weights ?? (part.kind === "percussion" ? { audio: 0.65, timing: 0.35, pitch: 0 } : { audio: 0.5, timing: 0.25, pitch: 0.25 });
}

/** The tier of the recording ranked `i` (from 0) of `n`: the best is always tier 1. */
export const tierOf = (i: number, n: number): number => TIER_ENDS.findIndex((e) => (i / n) * 100 < e) + 1;

const mean = (v: readonly number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
function median(v: readonly number[]): number | null {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[s.length >> 1]! : null;
}

/** The three measures of one recording, 0 to 1 each, among recordings of which `usual` is usual. */
export function measures(a: Analysis, part: Part, rate: number, usual: Usual): { audio: number; faults: readonly Found[]; timing: number; pitch: number | null } {
  const late: number[] = [];
  const cents: number[] = [];
  for (let i = 0; i < a.reads.length; i += PER_NOTE) {
    if (!a.reads[i + 1]) continue;
    const [l, c] = [a.reads[i + 2], a.reads[i + 3]];
    if (l !== null && l !== undefined) late.push(Math.abs(l) / (rate / 1000));
    if (c !== null && c !== undefined) cents.push(Math.abs(c));
  }
  const l = mean(late);
  const c = mean(cents);
  return { ...quality(a, usual), timing: l === null ? 0 : 1 / (1 + (l / 25) ** 2), pitch: part.kind === "percussion" ? null : c === null ? 0 : 1 / (1 + (c / 30) ** 2) };
}

// ---- Which notes a recording plays ----

interface Shape {
  readonly key: string;
  readonly name: string;
}
const ALL: Shape = { key: "all", name: "" };
const BINS = 12;

/** For a part, once: each note's half of its chord (1 upper, −1 lower, 0 alone), and its twelfth. */
function layout(part: Part): { half: Int8Array; bin: Uint8Array } {
  const n = part.notes;
  const half = new Int8Array(n.length);
  const bin = new Uint8Array(n.length);
  for (let i = 0; i < n.length; i++) {
    bin[i] = Math.min(BINS - 1, Math.floor((i / n.length) * BINS));
    const group: number[] = [];
    for (let j = i; j >= 0 && n[j]!.start > n[i]!.start - 480_000; j--) if (n[j]!.start + n[j]!.length > n[i]!.start) group.push(n[j]!.key);
    for (let j = i + 1; j < n.length && n[j]!.start <= n[i]!.start + 1500; j++) group.push(n[j]!.key);
    if (group.length < 2) continue;
    const mid = (Math.min(...group) + Math.max(...group)) / 2;
    half[i] = n[i]!.key > mid ? 1 : n[i]!.key < mid ? -1 : 0;
  }
  return { half, bin };
}

/** The pattern of one recording: everything, a half of the chords, a stretch of the song, or some
 *  of the drums. */
function shapeOf(a: Analysis, part: Part, l: ReturnType<typeof layout>): Shape & { readonly from?: number; readonly to?: number } {
  const n = part.notes.length;
  const heard = (i: number) => a.reads[i * PER_NOTE + 1] === 1;
  const share = (pick: (i: number) => boolean) => {
    let [k, h] = [0, 0];
    for (let i = 0; i < n; i++) if (pick(i)) {
      k++;
      if (heard(i)) h++;
    }
    return { k, of: k ? h / k : 0 };
  };
  const whole = share(() => true).of;
  if (part.kind === "percussion") {
    const got: { c: number; level: number }[] = [];
    let kinds = 0;
    for (let c = 0; c < DRUM_NAMES.length; c++) {
      const inClass = (i: number) => drumClass(part.notes[i]!.key) === c;
      const s = share(inClass);
      if (s.k < 3) continue;
      kinds++;
      const lv = median(part.notes.flatMap((_, i) => (inClass(i) && heard(i) ? [a.reads[i * PER_NOTE + 4] ?? -200] : [])));
      if (s.of >= 0.5 && lv !== null) got.push({ c, level: lv });
    }
    const top = Math.max(...got.map((g) => g.level), -200);
    const there = got.filter((g) => g.level > top - 24).map((g) => g.c);
    if (there.length === 0 || there.length >= kinds) return ALL;
    return { key: `d${there.join("")}`, name: there.map((c) => DRUM_NAMES[c]!).join(" and ") };
  }
  if (part.kind !== "mono") {
    const [u, d] = [share((i) => l.half[i] === 1), share((i) => l.half[i] === -1)];
    if (u.k >= 8 && d.k >= 8) {
      if (u.of >= 0.55 && d.of <= 0.25) return { key: "upper", name: "upper notes" };
      if (d.of >= 0.55 && u.of <= 0.25) return { key: "lower", name: "lower notes" };
    }
  }
  if (whole > 0.5 || n < BINS * 2) return ALL;
  // Less than half: most of what it plays within one stretch, played well there?
  const on: boolean[] = [];
  for (let b = 0; b < BINS; b++) on.push(share((i) => l.bin[i] === b).of >= 0.5);
  let best = { from: 0, to: 0 };
  for (let b = 0; b < BINS; b++) {
    let e = b;
    while (e < BINS && on[e]) e++;
    if (e - b > best.to - best.from) best = { from: b, to: e };
    b = Math.max(b, e);
  }
  const inside = share((i) => l.bin[i]! >= best.from && l.bin[i]! < best.to);
  const total = share(() => true);
  if (best.to > best.from && (inside.of * inside.k) / Math.max(1, total.of * total.k) >= 0.75) return { key: "period", name: "", from: best.from, to: best.to };
  return ALL;
}

function bySubset(files: readonly Analysis[], part: Part): { shape: Shape; files: Analysis[] }[] {
  const l = layout(part);
  const enough = (n: number) => n >= 2 && n > SHARE * files.length;
  const groups = new Map<string, { shape: Shape; files: Analysis[] }>();
  const put = (s: Shape, a: Analysis) => {
    const g = groups.get(s.key);
    if (g) g.files.push(a);
    else groups.set(s.key, { shape: s, files: [a] });
  };
  const periods: { from: number; to: number; files: Analysis[] }[] = [];
  for (const a of files) {
    const s = shapeOf(a, part, l);
    if (s.key !== "period") {
      put(s, a);
      continue;
    }
    // Stretches that mostly overlap are the same one.
    const [f, t] = [s.from!, s.to!];
    const same = periods.find((p) => (Math.min(p.to, t) - Math.max(p.from, f)) / (Math.max(p.to, t) - Math.min(p.from, f)) >= 0.6);
    if (same) same.files.push(a);
    else periods.push({ from: f, to: t, files: [a] });
  }
  for (const p of periods) {
    const [f, t] = [Math.round((p.from / BINS) * 100), Math.round((p.to / BINS) * 100)];
    for (const a of p.files) put({ key: `t${p.from}-${p.to}`, name: `from ${f} to ${t} % of the notes` }, a);
  }
  const main = groups.get("all") ?? { shape: ALL, files: [] };
  groups.delete("all");
  const kept = [...groups.values()].filter((g) => enough(g.files.length));
  // Without recordings of everything there is nothing to split from, unless the groups differ.
  if (!enough(main.files.length) && kept.length < 2) return [{ shape: ALL, files: [...files] }];
  for (const g of groups.values()) if (!kept.includes(g)) main.files.push(...g.files);
  return [...(main.files.length ? [main] : []), ...kept];
}

// ---- What the names say ----

function byName(files: readonly Analysis[], path: (id: string) => string): { key: string; name: string; files: Analysis[] }[] {
  const enough = (n: number) => n >= 2 && n > SHARE * files.length;
  const by = new Map<string, { key: string; name: string; family: string; files: Analysis[] }>();
  const none: Analysis[] = [];
  for (const a of files) {
    const i = instrumentOf(path(a.id));
    if (!i) none.push(a);
    else if (by.has(i.id)) by.get(i.id)!.files.push(a);
    else by.set(i.id, { key: i.id, name: i.name, family: i.family, files: [a] });
  }
  const out: { key: string; name: string; files: Analysis[] }[] = [];
  // Too few of one instrument join the rest of their family.
  const families = new Map<string, Analysis[]>();
  for (const g of by.values()) {
    if (enough(g.files.length)) out.push(g);
    else families.set(g.family, [...(families.get(g.family) ?? []), ...g.files]);
  }
  for (const [f, list] of families) {
    if (enough(list.length)) out.push({ key: f, name: FAMILIES[f] ?? f, files: list });
    else none.push(...list);
  }
  out.sort((a, b) => b.files.length - a.files.length);
  if (none.length === 0) return out;
  if (out.length === 0 || enough(none.length)) return [...out, { key: "any", name: "", files: none }];
  return out.map((g, i) => (i === 0 ? { ...g, files: [...g.files, ...none] } : g));
}

// ---- Together ----

export interface Sorted {
  readonly categories: readonly Category[];
  /** Fits no part. */
  readonly loose: readonly Analysis[];
  /** Left out by the user. */
  readonly out: readonly Analysis[];
}

/** The part a recording belongs to: the user's word, else the best fit when it is good enough. */
export function partOf(s: Session, a: Analysis): string | null {
  const r = s.rulings[a.id];
  if (r?.part !== undefined) return r.part;
  return a.part !== null && a.fit >= s.strict ? a.part : null;
}

export function sortFiles(s: Session, analyses: ReadonlyMap<string, Analysis>): Sorted {
  const paths = new Map(s.files.map((f) => [f.id, f.path]));
  const byPart = new Map<string, Analysis[]>();
  const loose: Analysis[] = [];
  const out: Analysis[] = [];
  for (const f of s.files) {
    const a = analyses.get(f.id);
    if (!a) continue;
    if (s.rulings[f.id]?.out) {
      out.push(a);
      continue;
    }
    const p = partOf(s, a);
    // The notes read are those of the part it was analysed on; until it is read again it waits.
    if (p === null || p !== a.part) loose.push(a);
    else byPart.set(p, [...(byPart.get(p) ?? []), a]);
  }
  const categories: Category[] = [];
  const order = new Map(s.songs.map((x, i) => [x.id, i]));
  for (const part of [...s.parts].sort((a, b) => (order.get(a.song) ?? 0) - (order.get(b.song) ?? 0))) {
    const list = (byPart.get(part.id) ?? []).filter((a) => a.reads.length === part.notes.length * PER_NOTE);
    if (list.length === 0) continue;
    for (const g of bySubset(list, part)) {
      const names = byName(g.files, (id) => paths.get(id) ?? "");
      for (const n of names) {
        const id = `${part.id}|${g.shape.key}|${n.key}`;
        const detail = [names.length > 1 || n.name ? n.name || "Other names" : "", g.shape.name].filter(Boolean).join(", ");
        categories.push({ id, song: part.song, part, name: s.categories[id]?.name ?? [part.label, detail].filter(Boolean).join(": "), detail, files: rank(s, id, part, n.files) });
      }
    }
  }
  return { categories, loose, out };
}

function rank(s: Session, id: string, part: Part, files: readonly Analysis[]): Scored[] {
  const w = weightsOf(s, id, part);
  const usual = usualOf(files);
  const total = w.audio + w.timing + (part.kind === "percussion" ? 0 : w.pitch) || 1;
  const v = files.map((a) => {
    const m = measures(a, part, s.rate, usual);
    return { id: a.id, ...m, score: (w.audio * m.audio + w.timing * m.timing + (m.pitch === null ? 0 : w.pitch * m.pitch)) / total };
  });
  v.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
  return v.map((x, i) => ({ ...x, tier: tierOf(i, v.length) }));
}

export interface Flag {
  readonly label: string;
  readonly why: string;
}

/** From where on what the two networks say, taken together, raises the flag. */
const MACHINE = 1;
/** NISQA's network and DNSMOS's together: above `MACHINE`, a machine may be singing. */
export const machineOf = (v: Voice): number => (v.nisqa + v.dnsmos) / 2;
/** A real singer whose highs end lower than this, as in a telephone, fools both: no flag then. Hz. */
const DULL_HZ = 6_000;
const machine = (a: Analysis): boolean => !!a.voice && !(a.sound?.wall && a.sound.wall < DULL_HZ) && machineOf(a.voice) > MACHINE;

/** Why a recording should be looked at by hand: a word or two, and the reason. */
export function flagsOf(s: Session, a: Analysis): Flag[] {
  const out: Flag[] = [];
  if (a.clean) out.push({ label: "Too clean", why: "Its pauses are quieter than a microphone gives: made with a synthesizer, MIDI or AI?" });
  if (a.comb > 0.6) out.push({ label: "AI trace?", why: "Evenly spaced peaks in its spectrum, a trace some AI generators leave." });
  if (machine(a)) out.push({ label: "Potential AI voice", why: "Two networks, NISQA and DNSMOS, hear a machine in it. They are often wrong: trust your own ears." });
  if (a.part !== null && a.next && a.fit - a.next.fit < 0.05 && a.next.fit >= s.strict) out.push({ label: "Near tie", why: `Fits ${s.parts.find((p) => p.id === a.next!.part)?.label ?? "another part"} ${a.next.fit > a.fit ? "better" : "almost as well"}.` });
  const places = s.rulings[a.id]?.places ? 1 : placesOf(s, a).length;
  if (places > 1) out.push({ label: "Several places", why: `Fits ${places} places equally well. Choose one, or copy it to several.` });
  return out;
}
