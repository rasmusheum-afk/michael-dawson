// Bloom after the owner's "Loom B: sympathetic resonance" artifact (owner's notes, 2026-12-10;
// docs/spec/modules/bloom.md): its settings and their edits. Each edit is one step: a knob, the
// strings (one key, All, None, Invert), a lane point added, moved or removed, and Clear
// automation. The lanes are the artifact's: Damper (each click flips the dampers down or up),
// Bias note, Q and Decay time. Their points sit on whole samples of the host's own axis: a clip's
// source samples, so they stay with its audio when the clip is trimmed or moved, and a set's
// timeline samples, as the Noise editor's areas do.

import { findStrip, withModule } from "./desk.ts";
import { hostOf } from "./effects.ts";
import { BLOOM_LANES, type BloomLaneId, type BloomLoom, type BloomPoint, type Edit, type Project } from "./model.ts";
import { samples } from "./samples.ts";

/** The artifact's defaults: Wet/dry 40 %, Gain +9 dB, 6 harmonics, Bias note 45 (C4), Q 44,
 *  Decay time 62, dampers up, every string on, no lane points. */
export const BLOOM_LOOM_DEFAULTS: BloomLoom = {
  wet: 0.4,
  gainDb: 9,
  harmonics: 6,
  bias: 45,
  q: 44,
  decay: 62,
  dampers: false,
  strings: "1".repeat(88),
  lanes: { dampers: [], bias: [], q: [], decay: [] },
};

/** The most points a lane keeps. */
export const BLOOM_LANE_MAX = 2_000;

/** Where a lane's points can go: the span of the host's audio on its lanes' axis. */
export interface BloomSpan {
  readonly from: number;
  readonly to: number;
}

/** The lanes' names, as the artifact's. */
export const BLOOM_LANE_NAMES: Readonly<Record<BloomLaneId, string>> = { dampers: "Damper", bias: "Bias note", q: "Q", decay: "Decay time" };

const NOTE = ["A", "A♯", "B", "C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯"] as const;

/** A string's name (0 is A0, 87 is C8), as the artifact names its keys. */
export function bloomNote(k: number): string {
  return `${NOTE[k % 12]}${Math.floor((k + 9) / 12)}`;
}

/** The Q a knob or lane value (0 to 1) gives, as the artifact's readout: 0.3 to 12. Display only:
 *  the engine works it out for the sound. */
export function bloomQ(v: number): number {
  return 0.3 * 40 ** v;
}

/** The decay time in seconds a knob or lane value (0 to 1) gives: 0.1 to 8. Display only. */
export function bloomDecay(v: number): number {
  return 0.1 * 80 ** v;
}

/** Why Bloom's Loom B settings cannot be kept, or null (the artifact's ranges). */
export function checkBloomLoom(l: BloomLoom): string | null {
  if (!(l.wet >= 0 && l.wet <= 1)) return "Wet/dry goes from 0 to 100 %.";
  if (!(l.gainDb >= -24 && l.gainDb <= 30 && Number.isInteger(l.gainDb * 2))) return "Gain goes from −24 to +30 dB, in half decibels.";
  if (!(Number.isInteger(l.harmonics) && l.harmonics >= 1 && l.harmonics <= 16)) return "Harmonics per string go from 1 to 16.";
  if (!(l.bias >= 0 && l.bias <= 100)) return "The Bias note goes from A0 to C8.";
  if (!(l.q >= 0 && l.q <= 100)) return "Q goes from 0 to 100.";
  if (!(l.decay >= 0 && l.decay <= 100)) return "Decay time goes from 0 to 100.";
  if (typeof l.dampers !== "boolean") return "The dampers are down or up.";
  if (typeof l.strings !== "string" || !/^[01]{88}$/.test(l.strings)) return "Bloom has 88 strings, each on or off.";
  if (l.follow !== undefined && typeof l.follow !== "boolean") return "Follow chords is on or off.";
  for (const id of BLOOM_LANES) {
    const pts = l.lanes[id];
    if (!Array.isArray(pts)) return `The ${BLOOM_LANE_NAMES[id]} lane is missing.`;
    if (pts.length > BLOOM_LANE_MAX) return `A lane keeps up to ${BLOOM_LANE_MAX} points.`;
    let last = 0;
    for (const q of pts) {
      if (!Number.isSafeInteger(q.at) || q.at < 0) return "A lane point sits at a whole sample from the clip's start.";
      if (q.at < last) return "A lane's points go forward in time.";
      last = q.at;
      if (!(q.v >= 0 && q.v <= 1)) return "A lane point's value goes from 0 to 1.";
      if (id === "dampers" && q.v !== 0 && q.v !== 1) return "The dampers are down or up.";
    }
  }
  return null;
}

/** Change Bloom's Loom B settings: one step. A Bloom from before Loom B takes them whole
 *  ("Use Loom B's resonance"), so it then sounds as a new one does. */
export function setBloomLoom(p: Project, hostId: string, moduleId: string, patch: Partial<BloomLoom>): Edit {
  return withModule(p, hostId, moduleId, (m) => {
    if (m.kind !== "bloom") return "That module is not Bloom.";
    const loom = { ...(m.loom ?? BLOOM_LOOM_DEFAULTS), ...patch };
    return checkBloomLoom(loom) ?? { ...m, loom };
  });
}

/** Switch one string, or set them all (All, None, Invert): one step. */
export function setBloomStrings(p: Project, hostId: string, moduleId: string, strings: string): Edit {
  return setBloomLoom(p, hostId, moduleId, { strings });
}

/** The strings after one is clicked. */
export function toggleString(strings: string, k: number): string {
  return strings.slice(0, k) + (strings[k] === "1" ? "0" : "1") + strings.slice(k + 1);
}

function lanesOf(p: Project, hostId: string, moduleId: string): BloomLoom | string {
  const m = (hostOf(p, hostId)?.modules ?? findStrip(p, hostId)?.strip.modules)?.find((x) => x.id === moduleId);
  if (!m) return "That module is no longer there.";
  if (m.kind !== "bloom") return "That module is not Bloom.";
  return m.loom ?? "This Bloom rings as it did before Loom B: use Loom B's resonance first.";
}

function withLane(p: Project, hostId: string, moduleId: string, id: BloomLaneId, change: (pts: readonly BloomPoint[]) => readonly BloomPoint[] | string): Edit {
  const l = lanesOf(p, hostId, moduleId);
  if (typeof l === "string") return { ok: false, reason: l };
  const next = change(l.lanes[id]);
  if (typeof next === "string") return { ok: false, reason: next };
  if (next.length > BLOOM_LANE_MAX) return { ok: false, reason: `A lane keeps up to ${BLOOM_LANE_MAX} points.` };
  return setBloomLoom(p, hostId, moduleId, { lanes: { ...l.lanes, [id]: next } });
}

/** Points in time order; points at one time keep their order (the artifact's stable sort). */
function sorted(pts: readonly BloomPoint[]): BloomPoint[] {
  return pts.map((q, i) => ({ q, i })).sort((a, b) => a.q.at - b.q.at || a.i - b.i).map((x) => x.q);
}

/** The dampers just before a time: down (1) or up (0), as the artifact reads its lane: up before
 *  its first point. */
export function dampersAt(pts: readonly BloomPoint[], at: number): number {
  let s = 0;
  for (const q of pts) {
    if (q.at <= at) s = q.v;
    else break;
  }
  return s;
}

const within = (span: BloomSpan, at: number) => Math.max(Math.max(0, span.from), Math.min(span.to, Math.round(at)));

/** Add a point to a lane (the artifact's click): at `at`, kept within `span`, with value `v`; on
 *  the damper lane the dampers flip from what they were where the click landed (`clickedAt`,
 *  when the point was dragged on before it was let go, as the artifact's is). One step. */
export function addBloomPoint(p: Project, hostId: string, moduleId: string, id: BloomLaneId, at: number, v: number, span: BloomSpan, clickedAt = at): Edit {
  return withLane(p, hostId, moduleId, id, (pts) => {
    const t = within(span, at);
    const c = within(span, clickedAt);
    const value = id === "dampers" ? (dampersAt(pts, c) > 0.5 ? 0 : 1) : Math.max(0, Math.min(1, v));
    return sorted([...pts, { at: samples(t), v: value }]);
  });
}

/** Move a lane's point (the artifact's drag), kept within `span`; a damper point moves only in
 *  time. One step. */
export function moveBloomPoint(p: Project, hostId: string, moduleId: string, id: BloomLaneId, index: number, at: number, v: number, span: BloomSpan): Edit {
  return withLane(p, hostId, moduleId, id, (pts) => {
    const old = pts[index];
    if (!old) return "That point is no longer there.";
    const t = within(span, at);
    const moved = { at: samples(t), v: id === "dampers" ? old.v : Math.max(0, Math.min(1, v)) };
    return sorted(pts.map((q, i) => (i === index ? moved : q)));
  });
}

/** Take a point off a lane (the artifact's right-click). One step. */
export function removeBloomPoint(p: Project, hostId: string, moduleId: string, id: BloomLaneId, index: number): Edit {
  return withLane(p, hostId, moduleId, id, (pts) => (pts[index] ? pts.filter((_, i) => i !== index) : "That point is no longer there."));
}

/** Clear automation: every lane back to its knob. One step. */
export function clearBloomLanes(p: Project, hostId: string, moduleId: string): Edit {
  const l = lanesOf(p, hostId, moduleId);
  if (typeof l === "string") return { ok: false, reason: l };
  if (BLOOM_LANES.every((id) => l.lanes[id].length === 0)) return { ok: false, reason: "No lane has points to clear." };
  return setBloomLoom(p, hostId, moduleId, { lanes: { dampers: [], bias: [], q: [], decay: [] } });
}

/** Follow chords on or off: one step. */
export function setBloomFollow(p: Project, hostId: string, moduleId: string, on: boolean): Edit {
  return setBloomLoom(p, hostId, moduleId, { follow: on });
}

/** The strings a chord's notes sound on: every string, A0 to C8, whose pitch class is one of the
 *  chord's (its tones, its extensions and its bass), as 88 switches, A0 first. */
export function chordStrings(c: { readonly tones: number; readonly extensions: number; readonly bass?: number }): string {
  const mask = c.tones | c.extensions | (c.bass === undefined ? 0 : 1 << c.bass);
  let out = "";
  // A0 is pitch class 9 (C is 0).
  for (let k = 0; k < 88; k++) out += mask & (1 << ((k + 9) % 12)) ? "1" : "0";
  return out;
}

/** Follow chords' schedule over [from, to) on the timeline: when each set of strings comes on, as
 *  timeline samples. It opens at `from` with the chord there, or every string off where the lane
 *  is empty, and turns every string off where a chord ends and no other follows at once. */
export function followSchedule(chords: readonly { readonly from: number; readonly to: number; readonly tones: number; readonly extensions: number; readonly bass?: number }[], from: number, to: number): { at: number; strings: string }[] {
  const off = "0".repeat(88);
  const cs = [...chords].filter((c) => c.to > from && c.from < to).sort((a, b) => a.from - b.from);
  const out: { at: number; strings: string }[] = [];
  const put = (at: number, strings: string) => {
    const last = out[out.length - 1];
    if (last && last.at === at) out[out.length - 1] = { at, strings };
    else if (!last || last.strings !== strings) out.push({ at, strings });
  };
  put(from, off);
  for (const c of cs) {
    put(Math.max(from, c.from), chordStrings(c));
    if (c.to < to) put(c.to, off);
  }
  return out;
}
