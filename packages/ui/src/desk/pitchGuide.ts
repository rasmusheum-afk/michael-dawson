// The Pitch guide window's words and pictures that need no canvas (owner's Pitch guide,
// 2026-12-19): the note names with cents, the status line in the guide's own words, the per-note
// line under Tune by ear, and the view the roll opens on.
import type { PitchModule } from "@md/project";
import type { PitchView } from "./Desk.tsx";

const NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];

/** "A3", or "A3 +14¢" between the keys, for MIDI cents (6900 = A4). */
export function centsName(c: number): string {
  const k = Math.round(c / 100);
  const f = Math.round(c - k * 100);
  const n = `${NAMES[((k % 12) + 12) % 12]}${Math.floor(k / 12) - 1}`;
  return f === 0 ? n : `${n} ${f > 0 ? "+" : "−"}${Math.abs(f)}¢`;
}

/** The guide's "12 ¢ sharp", "in tune". */
export const offText = (v: number): string => (Math.abs(v) < 1 ? "in tune" : `${Math.round(Math.abs(v))} ¢ ${v < 0 ? "flat" : "sharp"}`);

/** The guide's trim readout: "+12 ¢", "0 ¢". */
export const trimText = (v: number): string => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v))} ¢`;

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** What each mode does, in the guide's words. */
export const MODE_WHAT: Record<PitchModule["mode"], string> = {
  dip: "The further the voice is from the melody, the quieter it gets. Made for stacked voices: a short dip is hard to hear in a choir, a singer who is off pitch is not.",
  wow: "Each phrase plays slightly faster or slower to retune it. The centre of each note is moved toward the melody, never past it. Bigger misses are corrected faster.",
  pivot: "Each phrase gets the gentlest fix that works. A phrase that Auto-Wow can retune with little change in timing is retuned. Any other phrase is dipped in volume instead.",
};
export const MODE_NAME: Record<PitchModule["mode"], string> = { dip: "Auto-Dip", wow: "Auto-Wow", pivot: "Pivot" };

/** The status line under the settings: what the last render did, in the guide's words
 *  (its timingText and pivotText), or what is missing. */
export function guideStatus(v: PitchView | null, m: Pick<PitchModule, "mode" | "maxShiftMs">): string {
  if (!v) return "Pitch reads this clip once it has audio.";
  if (!v.lane) return "No melody yet. Add a Melody lane on the Deck and import a MIDI file or double-click to draw notes: the guide follows it.";
  if (v.notes.length === 0) return `${v.lane.name} has no notes under this clip. Draw them on the lane, or import a MIDI file into it.`;
  const st = v.stats;
  if (!st) return "Reading the voice…";
  const ms = (s: number) => Math.round((s / v.rate) * 1000);
  const n = st.phrases.length;
  if (n === 0) return "No phrases with a steady pitch were found.";
  if (m.mode === "dip") {
    const pct = Math.round(st.dipped * 100);
    return st.deepest < 0.5 ? `${plural(n, "phrase")}: the voice stays close to the melody, so nothing is made quieter.` : `${plural(n, "phrase")}: up to ${Math.round(st.deepest)} dB quieter where the voice strays (${pct} % of the sung readings).`;
  }
  const mx = ms(st.maxShift);
  let s: string;
  if (m.mode === "pivot") {
    const wow = st.phrases.filter((p) => p.wow).length;
    const dip = n - wow;
    s = `${plural(n, "phrase")}: ${wow ? `${wow} with Auto-Wow` : ""}${wow && dip ? ", " : ""}${dip ? `${dip} with Auto-Dip` : ""}.`;
    if (wow && mx >= 1) s += ` Timing moves by up to ${mx} ms.`;
  } else {
    s = mx < 1 ? "Timing barely changes." : `Timing moves by up to ${mx} ms inside a phrase.`;
    s += " Every phrase starts on time.";
  }
  if (st.heldBack) s += ` To stay within ${Math.round(m.maxShiftMs)} ms, some of the correction is held back. Raise Largest timing shift under Fine tuning.`;
  if (st.unpaid) s += " A pause was too short to pay back all the delay.";
  return s;
}

/** The line under Tune by ear for one note: how it was sung and what the last render made of it
 *  (the guide's trimStatText). */
export function noteStatus(n: PitchView["notes"][number], dipped: boolean): string {
  if (Number.isNaN(n.before)) return "No steady pitch was found in this note.";
  // `before` and `after` are measured against the target, trim included: as sung against the melody.
  const sung = n.before + n.trim;
  if (dipped) return `Sung ${offText(sung)}${n.trim ? `, judged as ${offText(n.before)}` : ""}.`;
  const after = n.after + n.trim;
  return `Sung ${offText(sung)}${Math.abs(after - sung) >= 1 ? `. After correction: ${offText(after)}.` : ". Left as sung."}`;
}

/** The roll's pitch range: the melody and the voice with three semitones to spare, at least an
 *  octave, in MIDI cents. */
export function rollRange(v: PitchView): { lo: number; hi: number } {
  let lo = Infinity;
  let hi = -Infinity;
  for (const n of v.notes) {
    lo = Math.min(lo, n.cents + n.trim);
    hi = Math.max(hi, n.cents + n.trim);
  }
  const s = v.stats;
  if (s) {
    for (let i = 0; i < s.sung.length; i++) {
      const x = s.sung[i]!;
      if (Number.isNaN(x) || s.weight[i]! < 0.5) continue;
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
    }
  }
  if (!Number.isFinite(lo)) return { lo: 5400, hi: 6600 };
  lo -= 300;
  hi += 300;
  while (hi - lo < 1200) {
    lo -= 50;
    hi += 50;
  }
  return { lo, hi };
}

/** A cubic Bézier easing at x, as CSS's cubic-bezier: x solved for t by halving, y returned. */
export function easeAt(x: number, x1: number, y1: number, x2: number, y2: number): number {
  const bez = (a: number, b: number, t: number) => {
    const u = 1 - t;
    return 3 * u * u * t * a + 3 * u * t * t * b + t * t * t;
  };
  const cx = Math.min(1, Math.max(0, x));
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    if (bez(x1, x2, mid) < cx) lo = mid;
    else hi = mid;
  }
  return bez(y1, y2, (lo + hi) / 2);
}
