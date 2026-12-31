// How sound a recording is, from 0 to 1. What is wrong with it is taken off, and nothing is ever
// added: loud, bright and dense earn nothing, so a quiet clean take beats a crunchy one. Each fault
// takes its share of what the others left, so one bad fault is enough to pull a recording down. The
// engine measures the faults (`crates/ledley/src/quality.rs`); how much each one counts is said here.

/** What the engine measured. Levels in dB; null where it could not tell. */
export interface Sound {
  /** Flat tops: 0 none, 1 all of the loud waves. */
  readonly clip: number;
  /** Over held notes, against their own sound below 5 kHz: noise between the harmonics from 5 to 9
   *  kHz and from 9 to 15.5, and all there is in the latter. */
  readonly mid: number | null;
  readonly air: number | null;
  readonly top: number | null;
  /** The noise in the rests is louder than that: the three only say how much at most. */
  readonly veiled: boolean;
  /** Where the highs end at a wall, Hz, and how loud it is right under it, against the whole. */
  readonly wall: number | null;
  readonly under: number | null;
  /** The peaks over the level. */
  readonly crest: number | null;
  /** Holes and clicks a minute. */
  readonly breaks: number;
}
/** Which way of measuring this is. Recordings read in another way are out of date. */
export const READING = 6;

export type Fault = "clip" | "fizz" | "cut" | "noise" | "squash" | "breaks";
export interface Found {
  readonly fault: Fault;
  readonly name: string;
  readonly why: string;
  /** The share it takes, 0 to 1. */
  readonly cost: number;
}
/** The most each fault can take. Clipping, fizz, a hard cut-off and noise are what the owner hears
 *  as trouble; a drop-out drowns among many recordings. */
export const COST: Readonly<Record<Fault, number>> = { clip: 0.9, fizz: 0.9, cut: 0.85, noise: 0.9, squash: 0.4, breaks: 0.25 };

/** What is usual among the recordings of one part: instruments differ, and only what stands out
 *  among its own kind is a fault. */
export interface Usual {
  /** Up to where each is the instrument's own; null: too few to tell. */
  readonly mid: number | null;
  readonly air: number | null;
  readonly top: number | null;
  readonly crest: number | null;
  /** The playing over the noise, for one whose rests do not tell. */
  readonly quiet: number;
}
/** Highs that end at a wall below this are let down to it by a slope (Top roll-off). Above, only what
 *  hardly anyone hears is missing. */
export const ROLL_HZ = 19_000;
/** Where a recording's highs are let down to, Hz; null: they are left as they are. */
export const wallOf = (a: { readonly sound?: Sound }): number | null => (a.sound?.wall && a.sound.wall < ROLL_HZ ? a.sound.wall : null);

type Levels = { readonly level: number; readonly floor: number | null; readonly sound?: Sound };

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
function at(v: readonly number[], share: number): number | null {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.round(share * (s.length - 1))]! : null;
}

export function usualOf(files: readonly Levels[]): Usual {
  const sounds = files.flatMap((a) => a.sound ?? []);
  // Of those whose highs can be heard, the cleaner ones and as much again as they differ. Fizz only
  // adds, so where most have it the cleanest few still tell: singers differ by some 20 dB at most.
  const open = sounds.filter((x) => !x.veiled && (x.wall === null || x.wall > 14_000));
  const own = (f: (x: Sound) => number | null) => {
    const v = open.flatMap((x) => f(x) ?? []).sort((a, b) => a - b);
    if (v.length < 4) return null;
    const [low, some, half] = [v[Math.max(1, Math.round(0.1 * (v.length - 1)))]!, at(v, 0.3)!, at(v, 0.5)!];
    return Math.min(some + Math.max(9, 1.5 * (half - low)), low + 22);
  };
  return { mid: own((x) => x.mid), air: own((x) => x.air), top: own((x) => x.top), crest: at(sounds.flatMap((x) => x.crest ?? []), 0.5), quiet: at(files.flatMap((a) => (a.floor === null || a.floor <= -200 ? [] : [a.level - a.floor])), 0.5) ?? 45 };
}

/** The score, and what was taken off for, the worst first. */
export function quality(a: Levels, u: Usual): { readonly audio: number; readonly faults: readonly Found[] } {
  const s = a.sound;
  if (!s) return { audio: 0.5, faults: [] };
  const faults: Found[] = [];
  const add = (fault: Fault, bad: number, name: string, why: string) => {
    const cost = COST[fault] * clamp(bad);
    if (cost >= 0.01) faults.push({ fault, name, why, cost });
  };
  const pc = (v: number) => `${Math.round(v * 100)} %`;
  add("clip", 1 - Math.exp(-s.clip / 0.12), "Clipped", `About ${pc(s.clip)} of its loud waves have flat tops.`);
  if (s.air !== null && !s.veiled) {
    // The air decides: distorted guitars are full of noise lower down, and a loudspeaker ends there.
    // With none of its kind to go by, only what no instrument has by itself is one (`alone`).
    const over = (v: number | null, own: number | null, from: number, to: number, alone: number) => (v === null ? 0 : clamp(Math.min(own === null ? 1 : (v - own) / 16, (v - (own === null ? alone : from)) / (to - from))));
    const high = Math.max(over(s.air, u.air, -58, -33, -36), over(s.top, u.top, -36, -22, -24));
    add("fizz", high * (1 + 0.5 * over(s.mid, u.mid, -50, -30, -30)), "Fizzy highs", "It has more above 9 kHz than its kind, coming and going with the notes, as distortion leaves it.");
  }
  if (s.wall !== null) add("cut", clamp((20_200 - s.wall) / 10_200) ** 0.8 * clamp(0.35 + (0.65 * ((s.under ?? -60) + 85)) / 25, 0.35), `Cut off at ${(s.wall / 1000).toFixed(1)} kHz`, `Its highs end at a wall, as in a small MP3 or from an AI generator.${s.wall < ROLL_HZ ? " Top roll-off, in Chain, softens the edge." : ""}`);
  const quiet = a.floor === null ? u.quiet : a.level - a.floor;
  add("noise", (56 - quiet) / 38, "Noisy rests", a.floor === null ? "It never rests, so its noise is taken to be as in the rest of the part." : `Its rests are only ${Math.round(quiet)} dB quieter than its playing.`);
  if (s.crest !== null && u.crest !== null) add("squash", (u.crest - s.crest - 3) / 6, "Squashed", `Its peaks stand ${s.crest.toFixed(0)} dB over its level. In this part ${u.crest.toFixed(0)} dB is usual.`);
  add("breaks", 1 - Math.exp(-s.breaks / 10), "Drop-outs", `${s.breaks < 10 ? s.breaks.toFixed(1) : Math.round(s.breaks)} holes or clicks a minute.`);
  faults.sort((x, y) => y.cost - x.cost);
  return { audio: faults.reduce((v, f) => v * (1 - f.cost), 1), faults };
}
