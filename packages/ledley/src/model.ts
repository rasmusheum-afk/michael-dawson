// What a King Ledley session holds (docs/king-ledley/spec.md): songs, their MIDI parts, where the
// recordings are, and what the user decided. Never audio, and never what can be worked out again:
// categories and tiers follow from the analyses. Times are whole samples at the session's rate.

export type Kind = "mono" | "poly" | "chords" | "percussion";
export const KINDS: readonly Kind[] = ["mono", "poly", "chords", "percussion"];
export const KIND_NAMES: Record<Kind, string> = { mono: "Single line", poly: "Polyphonic", chords: "Chords", percussion: "Percussion" };

/** A glide into the next note: a cubic Bézier over `length` samples, starting `offset` from the next
 *  note's start (as Michael Dawson's Pitch guide has it). */
export interface Glide {
  readonly offset: number;
  readonly length: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

export interface Note {
  readonly id: number;
  readonly start: number;
  readonly length: number;
  readonly key: number;
  /** Cents away from the key: just intonation and microtones. */
  readonly fine: number;
  /** 0 to 1, as its file has it. It decides nothing: recordings bring their own. */
  readonly velocity: number;
  readonly glide?: Glide | null;
}

export interface Song {
  readonly id: string;
  readonly name: string;
  /** Every quarter note, in samples; and quarter notes to the bar. */
  readonly beats: readonly number[];
  readonly perBar: number;
  /** The time signature as written; none: `perBar` quarters. */
  readonly meter?: Meter;
  /** Where the second half of a beat falls, 0.5 (straight) to 0.75. */
  readonly swing?: number;
  /** A key as "A minor"; none: not set. */
  readonly key?: string | null;
  readonly chords?: readonly Chord[];
  /** A backing track to listen to under the leads, by its file's name, and where it starts. */
  readonly backing?: { readonly name: string; readonly at: number } | null;
  /** What the lead window's two faders and their EQ stand at: for listening only. */
  readonly mix?: { readonly [K in "backing" | "lead"]?: Fader };
}
export interface Meter {
  readonly beats: number;
  readonly unit: number;
}
export interface Chord {
  readonly id: number;
  readonly start: number;
  readonly length: number;
  readonly symbol: string;
}
/** All in dB. */
export interface Fader {
  readonly level: number;
  readonly low: number;
  readonly mid: number;
  readonly high: number;
}
export const FLAT: Fader = { level: 0, low: 0, mid: 0, high: 0 };

export interface Part {
  readonly id: string;
  readonly song: string;
  readonly label: string;
  readonly kind: Kind;
  /** Which of the eight channel colours. */
  readonly hue: number;
  /** The MIDI file it came in: its parts are moved as one. */
  readonly midi?: string;
  readonly notes: readonly Note[];
}

/** A recording: where it is, never what is in it. */
export interface AudioRef {
  readonly id: string;
  /** Path under the folder it was added from. */
  readonly path: string;
  readonly name: string;
  readonly size: number;
  readonly modified: number;
}

/** What the user said about one recording: a part by hand, left out, or looked at and kept. */
export interface Ruling {
  readonly part?: string | null;
  readonly out?: boolean;
  readonly checked?: boolean;
  /** Where it goes when it fits several places: samples from the part's first note, one or more.
   *  With more, it is laid at each. */
  readonly places?: readonly number[];
  /** The part those places count from, when it was not chosen by hand. */
  readonly on?: string;
}

export type Master = { readonly file: string } | { readonly comp: true };

export interface Weights {
  readonly audio: number;
  readonly timing: number;
  readonly pitch: number;
}

/** What the user set for one category, by the category's own name. */
export interface CategorySet {
  readonly name?: string;
  readonly lead?: boolean;
  readonly weights?: Weights;
  readonly master?: Master | null;
  /** The lead comp: marks on the timeline, and the file chosen between each and the next. */
  readonly marks?: readonly number[];
  readonly takes?: Readonly<Record<string, string>>;
  /** By the mark a stretch starts at: gain in dB on top of the matched loudness; and by mark, how
   *  long the crossfade over it is, in samples. */
  readonly gains?: Readonly<Record<string, number>>;
  readonly fades?: Readonly<Record<string, number>>;
  readonly chain?: ChainSet;
}

export type PitchMode = "wow" | "pivot" | "dip";

export interface Chain {
  readonly cut: { readonly on: boolean; /** null: just under the part's lowest note. */ readonly hz: number | null };
  readonly noise: { readonly on: boolean; readonly reduction: number };
  readonly pitch: { readonly on: boolean; readonly modes: readonly PitchMode[]; readonly intensity: number; readonly speed: number };
  readonly time: { readonly on: boolean; readonly strength: number; readonly most: number };
  readonly ride: { readonly on: boolean; readonly level: number; readonly depth: number; readonly threshold: number };
  readonly shape: { readonly on: boolean; readonly bells: number; readonly depth: number; readonly glide: number };
  readonly phase: { readonly on: boolean; readonly most: number };
}
export type Step = keyof Chain;
export type ChainSet = { readonly [K in Step]?: Partial<Chain[K]> };
export const STEPS: readonly Step[] = ["cut", "noise", "pitch", "time", "ride", "shape", "phase"];
export const STEP_NAMES: Record<Step, string> = { cut: "Low cut", noise: "Noise editor", pitch: "Pitch", time: "Quantize", ride: "Smart-rider", shape: "Match lead", phase: "Phase" };

export interface ExportSet {
  /** Ticked tiers by category. */
  readonly tiers: Readonly<Record<string, readonly number[]>>;
  readonly masters: Readonly<Record<string, boolean>>;
  readonly loose: boolean;
  /** All ticked boxes make one stem; or one for each category, each tier, or (both) each box. */
  readonly byCategory: boolean;
  readonly byTier: boolean;
  readonly format: "wav24" | "wav16" | "wav32" | "mp3";
  readonly stereo: boolean;
  /** How many of the files leave the middle, in per cent; and the power, 0.01 to 1, that a number
   *  drawn from −1 to 1 is raised to for how far: 1 spreads evenly, 0.01 is hard left or right. */
  readonly share: number;
  readonly power: number;
  readonly seed: number;
  readonly highPass: number | null;
  readonly target: number;
  readonly ceiling: number;
}

export interface Session {
  readonly format: 1;
  readonly id: string;
  readonly name: string;
  readonly rate: number;
  readonly next: number;
  readonly songs: readonly Song[];
  readonly parts: readonly Part[];
  readonly files: readonly AudioRef[];
  readonly rulings: Readonly<Record<string, Ruling>>;
  readonly categories: Readonly<Record<string, CategorySet>>;
  readonly chain: ChainSet;
  /** The categories whose master leads set a song's groove, by song: the first one, and the next where
   *  it is silent. An empty list keeps the MIDI's own time; none: percussion's. */
  readonly rhythm: Readonly<Record<string, readonly string[]>>;
  /** How well a recording must fit a part to belong to it, 0 to 1. */
  readonly strict: number;
  readonly out: ExportSet;
}

export const EXPORT: ExportSet = { tiers: {}, masters: {}, loose: false, byCategory: false, byTier: false, format: "wav24", stereo: false, share: 70, power: 0.1, seed: 1, highPass: null, target: -18, ceiling: -1 };

export function newSession(name: string, rate = 48_000, id = "session"): Session {
  return { format: 1, id, name, rate, next: 1, songs: [], parts: [], files: [], rulings: {}, categories: {}, chain: {}, rhythm: {}, strict: 0.5, out: EXPORT };
}

const BASE: Chain = {
  cut: { on: true, hz: null },
  noise: { on: true, reduction: 18 },
  pitch: { on: true, modes: ["wow", "pivot", "pivot", "dip", "dip", "dip"], intensity: 0.7, speed: 0.7 },
  time: { on: true, strength: 1, most: 120 },
  ride: { on: true, level: 0.68, depth: 1, threshold: 1 },
  shape: { on: true, bells: 8, depth: 9, glide: 120 },
  phase: { on: true, most: 8 },
};

/** The steps that mean something for a kind of part. */
export function stepsFor(kind: Kind): readonly Step[] {
  return STEPS.filter((s) => (s !== "pitch" || kind !== "percussion") && (s !== "ride" || kind === "mono"));
}

/** The chain a category runs through: the defaults for its kind, the session's, then its own. */
export function chainOf(s: Session, category: string, kind: Kind): Chain {
  const own = s.categories[category]?.chain ?? {};
  const out: Record<string, unknown> = {};
  for (const k of STEPS) {
    // Transients smear with far smaller nudges, and hits are moved one by one.
    const kindly = kind === "percussion" ? (k === "phase" ? { most: 2 } : k === "time" ? { most: 60 } : {}) : {};
    out[k] = { ...BASE[k], ...kindly, ...s.chain[k], ...own[k] };
  }
  return out as unknown as Chain;
}

/** Bring a saved session up to now, or say why it cannot be opened. */
export function readSession(text: string): Session | string {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return "The session file is damaged: it is not complete.";
  }
  const s = v as Partial<Session> | null;
  if (!s || typeof s !== "object" || !Array.isArray(s.songs) || !Array.isArray(s.parts) || !Array.isArray(s.files) || typeof s.rate !== "number") return "That is not a King Ledley session.";
  if (!(s.rate >= 22_050 && s.rate <= 192_000)) return "That session has a sample rate this version cannot use.";
  if (s.format !== 1) return "That session was saved by a newer King Ledley. Open it there.";
  const fresh = newSession(s.name ?? "Session", s.rate, s.id ?? "session");
  // Panning was a share to each side and one distance before the first revision.
  const { join, left, right, amount, ...out } = (s.out ?? {}) as Partial<ExportSet> & { join?: string; left?: number; right?: number; amount?: number };
  const pan = left === undefined && right === undefined ? {} : { share: Math.min(100, (left ?? 0) + (right ?? 0)) };
  void amount;
  // One stem for each box was asked for; the rest follow today's one stem of all that is ticked.
  const split = join === "box" ? { byCategory: true, byTier: true } : {};
  // One rhythm reference, or "midi", before leads could follow each other.
  const rhythm = Object.fromEntries(Object.entries((s.rhythm ?? {}) as Record<string, string | readonly string[]>).map(([k, v]) => [k, typeof v !== "string" ? v : v === "midi" ? [] : [v]]));
  return { ...fresh, ...s, rhythm, out: { ...EXPORT, ...pan, ...split, ...out } } as Session;
}

/** A part's last sample, and a song's: where the stems end, with room for a tail. */
export const partEnd = (p: Part): number => p.notes.reduce((m, n) => Math.max(m, n.start + n.length), 0);
/** Where a part begins: its first note. */
export const partStart = (p: Part): number => p.notes[0]?.start ?? 0;
export function songLength(s: Session, song: string): number {
  const end = s.parts.filter((p) => p.song === song).reduce((m, p) => Math.max(m, partEnd(p)), 0);
  return end === 0 ? 0 : end + Math.round(4 * s.rate);
}
