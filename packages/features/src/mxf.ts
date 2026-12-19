// Magic crossfade (draft pp. 28–30; docs/spec/rooms/deck.md): join two takes of the same
// sustained part into one continuous sound. These pure functions decide whether two clips can be
// joined and what the project keeps; the engine listens to the chords and renders the audio,
// which is a cache of the recipe and never part of the project.
import { bump, clipEnd, done, findClip, findSource, magicSourceId, refuse, replaceTrack, samples, takeId, type Clip, type Edit, type MagicRecipe, type MagicSteps, type Project } from "@md/project";

/** What the engine heard on either side of the join (`Engine.mxfAnalyze`). */
export interface MxfEar {
  analyze(a: { readonly source: string; readonly centre: number }, b: { readonly source: string; readonly centre: number }): {
    readonly shared: boolean;
    readonly cents: number;
    readonly reference: number;
    readonly a: readonly { readonly f: number; readonly mag: number }[];
    readonly b: readonly { readonly f: number; readonly mag: number }[];
  } | null;
}

/** The phase search reaches 5 ms by default; the room check allows 6 ms (p. 29). */
export const MXF_CAP_MS = 5;
const ROOM_CAP_MS = 6;
export const MXF_NAME = "Magic crossfade";
export const ALL_STEPS: MagicSteps = { pitch: true, phase: true, blend: true };

const ms = (rate: number, v: number) => Math.round((v / 1000) * rate);

const NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];

/** "A2": the nearest note to a frequency, for messages only. */
export function noteName(f: number): string {
  const m = Math.round(69 + 12 * Math.log2(f / 440));
  return `${NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
}

/** The chord's names from its strongest four partials, at most three distinct. */
function chordName(ps: readonly { readonly f: number }[]): string {
  return [...new Set(ps.slice(0, 4).map((x) => noteName(x.f)))].slice(0, 3).join(" + ");
}

export type MagicPlan = { readonly ok: true; readonly recipe: MagicRecipe; readonly row: number } | { readonly ok: false; readonly reason: string };

/** Can these two be joined (p. 29, "Analysis")? A plan with its recipe (the render fills in the
 *  phase shift), or the reason in plain words. */
export function planMagic(p: Project, area: { readonly first: number; readonly last: number; readonly from: number; readonly to: number } | null, ear: MxfEar): MagicPlan {
  if (!area || area.first !== area.last) return { ok: false, reason: "Highlight an area on one channel that covers the join, then press ⌥X." };
  const t = p.tracks[area.first];
  if (!t) return { ok: false, reason: "That channel is no longer in the project." };
  const S = area.from;
  const E = area.to;
  const slack = ms(p.rate, 10);
  // 1. The pair: the first two clips the area overlaps.
  const cl = t.clips.filter((c) => clipEnd(c) > S + slack && c.start < E - slack).sort((x, y) => x.start - y.start);
  if (cl.length < 2) return { ok: false, reason: "There is only one clip in this area. Select an area that covers the end of one clip and the start of the next." };
  const [A, B] = cl as [Clip, Clip];
  if (A.magic || B.magic) return { ok: false, reason: "One of these is already a magic crossfade. Undo it, or select a join between two takes." };
  if (A.start > S) return { ok: false, reason: `The area starts before ${A.name}. Start it inside the first clip.` };
  if (clipEnd(B) < E + ms(p.rate, 5)) return { ok: false, reason: `The area ends after ${B.name}. End it inside the second clip.` };
  const J = Math.abs(clipEnd(A) - B.start) <= ms(p.rate, 2) ? B.start : Math.max(B.start, Math.min(clipEnd(A), E));
  const edge = ms(p.rate, 50);
  if (!(J > S + edge && J < E - edge)) return { ok: false, reason: "The join is too close to the edge of the area. Select a little more on both sides of it." };
  // 2–4. Each side's chord, matched; the detune. Measured where the lock region sits, centred on
  // the join, with each clip's spare audio (the owner's MXF notes: "Measure inside the lock
  // region", so vibrato or a bend 0.2 s away does not count).
  const heard = ear.analyze({ source: A.source, centre: A.sourceStart + (J - A.start) }, { source: B.source, centre: B.sourceStart + (J - B.start) });
  if (!heard) return { ok: false, reason: "The audio of these clips is not loaded yet. Try again in a moment." };
  const notesA = chordName(heard.a);
  const notesB = chordName(heard.b);
  if (!heard.shared) return { ok: false, reason: `No shared note. The first clip ends on ${notesA || "no clear note"} and the second starts on ${notesB || "no clear note"}.` };
  // 5. Room to work.
  if (E - S < ms(p.rate, 200)) return { ok: false, reason: "The area is too short to blend. Select at least a fifth of a second around the join." };
  const sa = findSource(p, A.source);
  if (!sa) return { ok: false, reason: `${A.name}'s audio is no longer in the Audio Library.` };
  const drift = Math.round(0.04 * (E - S));
  const haveA = sa.length - (A.sourceStart + (J - A.start));
  const haveB = B.sourceStart + (J - B.start);
  const needA = E - J + ms(p.rate, 100) + drift;
  const needB = J - S + ms(p.rate, ROOM_CAP_MS) + ms(p.rate, 100) + drift;
  if (haveA < needA || haveB < needB) {
    return { ok: false, reason: `There is no spare audio beyond the edge of the ${haveA < needA ? "first" : "second"} clip to overlap. Pull the clip's edge out over the other one to make some, or use an ordinary crossfade.` };
  }
  if (!(heard.reference > 0)) return { ok: false, reason: "No steady low note to follow in both clips." };
  const side = (c: Clip) => ({ id: c.id, name: c.name, source: c.source, sourceStart: c.sourceStart, start: c.start, length: c.length, gain: c.gain });
  const strongest = heard.a[0];
  return {
    ok: true,
    row: area.first,
    recipe: {
      a: side(A),
      b: side(B),
      from: samples(S),
      to: samples(E),
      join: samples(J),
      cents: heard.cents,
      reference: heard.reference,
      capMs: MXF_CAP_MS,
      steps: ALL_STEPS,
      shift: 0,
      coherence: 0,
      note: noteName(heard.reference || strongest?.f || 440),
      notesA,
      notesB,
    },
  };
}

/** Whether the second take has audio far enough before the area for the phase search with this
 *  cap, and enough after it once moved by `shift` (p. 29, "Room to work"). A reason, or null. */
function roomForB(p: Project, r: MagicRecipe, capMs: number, shift: number): string | null {
  const src = findSource(p, r.b.source);
  if (!src) return `${r.b.name}'s audio is no longer in the Audio Library.`;
  const drift = Math.round(0.04 * (r.to - r.from));
  const haveB = r.b.sourceStart + (r.join - r.b.start);
  if (haveB < r.join - r.from + ms(p.rate, capMs) + ms(p.rate, 100) + drift) return `There is not enough of ${r.b.name} before the join for a ${capMs} ms phase cap. Try a smaller cap.`;
  const bAt = r.b.sourceStart + (r.to - r.b.start) + shift;
  if (bAt < 0) return `${r.b.name} has no audio before that point.`;
  if (bAt >= src.length) return `${r.b.name} has no audio after that point.`;
  return null;
}

/** The second take's length after the area: as it was, but never past the end of its audio. */
function bLength(p: Project, r: MagicRecipe, bAt: number): number {
  const have = (findSource(p, r.b.source)?.length ?? 0) - bAt;
  return Math.min(r.b.start + r.b.length - r.to, have);
}

/** What the engine needs to render a recipe: each take's source position at the area's edges,
 *  the length, the join's index and the cap in samples. */
export function magicRead(rate: number, r: MagicRecipe): { aAt: number; bAt: number; n: number; join: number; cap: number } {
  return { aAt: r.a.sourceStart + (r.from - r.a.start), bAt: r.b.sourceStart + (r.to - r.b.start), n: r.to - r.from, join: r.join - r.from, cap: ms(rate, r.capMs) };
}

/** A cache key for a recipe's audio: the render depends on nothing else. */
export function magicKey(r: MagicRecipe): string {
  return JSON.stringify(["v6", r.a, r.b, r.from, r.to, r.join, r.cents, r.capMs, r.steps]);
}

/** Put the magic crossfade in (p. 30, "What is put into the project"): the first clip trimmed to
 *  end at the area's start (removed when shorter than 5 ms), the magic clip over the area, and the
 *  second clip from the area's end with its audio moved on by the phase shift; the three tied. */
export function applyMagic(p: Project, row: number, r: MagicRecipe): Edit {
  const t = p.tracks[row];
  const A = t?.clips.find((c) => c.id === r.a.id);
  const B = t?.clips.find((c) => c.id === r.b.id);
  if (!t || !A || !B) return refuse("Those clips are no longer in the channel.");
  const [id, q] = takeId(p, "c");
  const keepA = r.from - A.start >= ms(p.rate, 5);
  const bAt = r.b.sourceStart + (r.to - r.b.start) + r.shift;
  const room = roomForB(p, r, r.capMs, r.shift);
  if (room) return refuse(room);
  const magic: Clip = {
    id,
    name: MXF_NAME,
    source: magicSourceId(id),
    sourceStart: samples(0),
    start: r.from,
    length: samples(r.to - r.from),
    gain: 1,
    fadeIn: null,
    fadeOut: null,
    fadeInOffset: samples(0),
    fadeOutOffset: samples(0),
    anchor: null,
    joinNext: B.id,
    magic: r,
    effects: [],
  };
  const a: Clip = { ...A, length: samples(r.from - A.start), fadeOut: null, fadeOutOffset: samples(0), joinNext: id };
  // Moved later by the phase shift, the second take ends where its audio does (docs/spec/gaps.md).
  const b: Clip = { ...B, start: r.to, sourceStart: samples(bAt), length: samples(bLength(p, r, bAt)), fadeIn: null, fadeInOffset: samples(0) };
  const clips: Clip[] = [];
  for (const c of t.clips) {
    if (c.id === A.id) {
      if (keepA) clips.push(a);
      clips.push(magic);
    } else if (c.id === B.id) clips.push(b);
    else clips.push(c);
  }
  return done(bump(replaceTrack(q, row, { ...t, clips })), id);
}

/** Change a magic crossfade's steps or cap and its render's result (p. 30, the steps card): the
 *  recipe changes and the clip after it moves its audio by the new phase shift. */
/** Before a new cap is rendered: is there room for its phase search? A reason, or null. */
export function magicCapRoom(p: Project, clipId: string, capMs: number): string | null {
  const r = findClip(p, clipId)?.clip.magic;
  return r ? roomForB(p, r, capMs, 0) : "That magic crossfade is no longer in the channel.";
}

export function restyleMagic(p: Project, clipId: string, change: Partial<Pick<MagicRecipe, "steps" | "capMs" | "shift" | "coherence" | "lock" | "detuneUsed" | "residualCents" | "phaseDeg" | "hitCap">>): Edit {
  const f = findClip(p, clipId);
  if (!f || !f.clip.magic) return refuse("That magic crossfade is no longer in the channel.");
  const r: MagicRecipe = { ...f.clip.magic, ...change };
  if (!(r.capMs >= 0 && r.capMs <= 20)) return refuse("The phase cap goes from 0 to 20 ms.");
  const room = roomForB(p, r, r.capMs, r.shift);
  if (room) return refuse(room);
  const bAt = r.b.sourceStart + (r.to - r.b.start) + r.shift;
  const clips = f.track.clips.map((c) => (c.id === clipId ? { ...c, magic: r } : c.id === f.clip.joinNext ? { ...c, sourceStart: samples(bAt), length: samples(bLength(p, r, bAt)) } : c));
  return done(bump(replaceTrack(p, f.ti, { ...f.track, clips })));
}

/** "−3.3": a signed figure with a true minus sign, as the artifact shows the phase slide. */
function signed(v: number, digits: number): string {
  const t = Math.abs(v).toFixed(digits);
  return v < 0 && Number(t) !== 0 ? `−${t}` : t;
}

/** "16.0 cents sharp against it": how the second take sits against the first. */
function against(cents: number): string {
  return Math.abs(cents) < 0.5 ? "in tune with the first" : `${Math.abs(cents).toFixed(1)} cents ${cents > 0 ? "sharp" : "flat"} against it`;
}

/** "1.3 ms earlier": the latter take's slide with its direction, so the sign matches what is
 *  heard (a positive shift reads further into it, so it plays earlier). */
export function slideWords(rate: number, shift: number, digits = 1): string {
  const v = Math.abs((shift / rate) * 1000);
  if (Number(v.toFixed(digits)) === 0) return "not slid";
  return `${v.toFixed(digits)} ms ${shift > 0 ? "earlier" : "later"}`;
}

/** The toast after a magic crossfade (the owner's MXF notes, step 5): the shared note, the pitch
 *  glide in cents and the slide in milliseconds with its direction. */
export function magicSummary(rate: number, r: MagicRecipe): string {
  const d = r.detuneUsed ?? r.cents;
  const glide = r.steps.pitch ? (Math.abs(d) < 0.5 ? "in tune, no glide" : `each take glides ${(Math.abs(d) / 2).toFixed(1)} cents to meet`) : "pitch left as it is";
  const phase = r.steps.phase ? `latter take ${slideWords(rate, r.shift)}` : "phase left as it is";
  return `shared note ${r.note}, ${glide}, ${phase}`;
}

/** The steps card (the owner's MXF notes, "Steps card and defaults"): what each step did, in
 *  this join's numbers. A step switched off says plainly what is left out. */
export function magicSteps(rate: number, r: MagicRecipe): { readonly pitch: string; readonly shared: string; readonly phase: string; readonly blend: string; readonly hitCap: boolean; readonly proof: string } {
  const msOf = (n: number) => Math.round((n / rate) * 1000);
  const span = msOf(r.to - r.from);
  const lockMs = r.lock ? msOf(r.lock.l1 - r.lock.l0) : null;
  const hitCap = r.hitCap ?? (r.steps.phase && r.capMs > 0 && Math.abs(r.shift) >= ms(rate, r.capMs));
  const d = r.detuneUsed ?? r.cents;
  const proof: string[] = [];
  if (r.steps.pitch && r.residualCents !== undefined) proof.push(`pitch left ${Math.abs(r.residualCents).toFixed(2)} cents${Math.abs(r.residualCents) <= 0.5 ? " (within 0.5)" : ""}`);
  if (r.steps.phase && r.phaseDeg !== undefined) proof.push(`phase left ${Math.round(Math.abs(r.phaseDeg))}°${Math.abs(r.phaseDeg) <= 10 ? " (within 10°)" : ""}`);
  proof.push(`match ${(r.coherence * 100).toFixed(0)} %`);
  return {
    pitch: r.steps.pitch
      ? Math.abs(r.cents) < 0.5
        ? `The clips are in tune (${Math.abs(r.cents).toFixed(1)} cents apart over a ${span} ms overlap): no glide is needed. Phase and fade still run.`
        : `The latter clip is ${against(r.cents)}. Each clip moves half of that: the former glides on an S-curve to ${d > 0 ? "+" : "−"}${(Math.abs(d) / 2).toFixed(1)} cents by the lock region and holds it; the latter holds ${d > 0 ? "−" : "+"}${(Math.abs(d) / 2).toFixed(1)} cents through it, then glides back to its own pitch by the area's end. Inside the lock region${lockMs !== null ? ` (${lockMs} ms)` : ""} both sit on one pitch.`
      : `Off: each clip keeps its own pitch; the latter is ${against(r.cents).replace("against it", "against the former")}.`,
    shared: `Shared notes: ${r.notesA || "—"} → ${r.notesB || "—"} · overlap ${span} ms`,
    phase: r.steps.phase
      ? `Latter clip ${slideWords(rate, r.shift, 2)}, so its waves rise and fall with the former's in the lock region.`
      : "Off: a slide of 0, so the waves meet wherever they fall.",
    blend: r.steps.blend
      ? `Raised cosine over the lock region only${lockMs !== null ? `, ${lockMs} ms` : ""}: the two gains always add up to one, so the level holds. Before it only the former plays, after it only the latter; the edges are each clip's own.`
      : "Off: a hard cut at the join instead of the raised cosine.",
    hitCap,
    proof: proof.join(" · "),
  };
}
