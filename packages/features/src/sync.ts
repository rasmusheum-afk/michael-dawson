// Sync: line a part up with the band (draft pp. 26–28; docs/spec/rooms/deck.md). It works out
// how late or early a part was played and moves it. Pure: the part's onsets come in through
// `Analysis`, the rhythm refinement from the engine; every result is a whole number of samples.
import { anyClip, beatAt, beatTime, clipEnd, cutClip, findClip, findSource, moveClips, stampOf, syncSource, trimStart, type Clip, type Edit, type Project, type Timed, type Track } from "@md/project";
import { SNAP_RISE_DB, type Analysis } from "./snap.ts";

/** The part's taps are its onsets, found as Snap finds them (12 dB on the full band). */
export const SYNC_RISE_DB = SNAP_RISE_DB;
/** The refinement looks this far either side of the taps' answer (p. 27, step 5). */
export const REFINE_RANGE_MS = 50;
/** The refinement listens from 0.5 s before the window for 9.6 s (p. 27, step 5). */
export const REFINE_BEFORE_MS = 500;
export const REFINE_SPAN_MS = 9_600;

/** How far, in beats, a hit may be from where the part's beats fall and still be tapped. */
export const ON_BEAT = 0.15;

const ms = (rate: number, v: number) => Math.round((v / 1000) * rate);

export const NO_BEAT = "I could not hear a steady beat in there to line up with. Press ⌥T to tap it in yourself, or drag the audio into place.";

export interface SyncWindow {
  readonly from: number;
  readonly to: number;
}

/** The window the listener uses (p. 27, step 1): up to eight beats (at least four) from the
 *  first grid beat after the clip begins; a highlighted stretch of 1.2 s or more instead, up to
 *  9 s long. */
export function syncWindow(p: Project, c: Clip, area?: SyncWindow | null): SyncWindow | { readonly reason: string } {
  if (area && area.to - area.from >= ms(p.rate, 1_200)) return { from: area.from, to: Math.min(area.to, area.from + 9 * p.rate) };
  if (area && area.to > area.from) return { reason: "That stretch is too short to line up: highlight 1.2 s or more, or select the clip." };
  const s0 = Math.ceil(beatAt(p, c.start + ms(p.rate, 50)));
  const n = Math.max(4, Math.min(8, Math.floor(beatAt(p, clipEnd(c))) - s0));
  return { from: Math.round(beatTime(p, s0)), to: Math.round(beatTime(p, s0 + n)) };
}

export interface Taps {
  /** Tap positions inside the window, in samples: the band's, and the part's, pair by pair. */
  readonly band: readonly number[];
  readonly part: readonly number[];
}

/** The part's hits in the window (timeline samples, with their rise), 50 ms clear of both ends. */
function heardIn(p: Project, parts: readonly Clip[], w: SyncWindow, a: Analysis): { t: number; rise: number }[] {
  const heard: { t: number; rise: number }[] = [];
  for (const c of parts) {
    const from = Math.max(c.sourceStart, c.sourceStart + (w.from - c.start));
    const to = Math.min(c.sourceStart + c.length, c.sourceStart + (w.to - c.start));
    if (to <= from) continue;
    for (const o of a.onsets(c.source, from, to - from, SYNC_RISE_DB)) heard.push({ t: c.start + (o.at - c.sourceStart), rise: o.rise });
  }
  const clear = ms(p.rate, 50);
  return heard.filter((h) => h.t >= w.from + clear && h.t < w.to - clear).sort((x, y) => x.t - y.t);
}

/** Where in the beat a time falls, from −0.5 to 0.5 (0 is on the beat). */
function phase(beats: Timed, t: number): number {
  const b = beatAt(beats, t);
  return b - Math.round(b);
}

function apart(x: number, y: number): number {
  const d = Math.abs(x - y) % 1;
  return d > 0.5 ? 1 - d : d;
}

/** Where the part's beats may fall inside the band's beats: the phases most of its hits (by
 *  strength) share, strongest first, at most `max`. A part played on time gives about 0; one
 *  played late gives its lateness in beats, so a hit on a swung off-beat is not taken for a beat. */
export function phaseCentres(p: Project, parts: readonly Clip[], w: SyncWindow, a: Analysis, beats: Timed = p, max = 3): number[] {
  const hits = heardIn(p, parts, w, a).map((h) => ({ ph: phase(beats, h.t), rise: h.rise }));
  const scored = hits.map((h) => ({ ph: h.ph, weight: hits.filter((o) => apart(o.ph, h.ph) <= ON_BEAT / 2).reduce((n, o) => n + o.rise, 0) }));
  scored.sort((x, y) => y.weight - x.weight || Math.abs(x.ph) - Math.abs(y.ph));
  const out: number[] = [];
  for (const c of scored) {
    if (out.some((o) => apart(o, c.ph) <= ON_BEAT)) continue;
    out.push(c.ph);
    if (out.length === max) break;
  }
  return out.length ? out : [0];
}

/** Tap along, from audio alone (p. 27, step 3, and "what a real build must do"): the part's
 *  taps are its hits in the window that fall within 0.15 beat of `centre` (a phase from
 *  `phaseCentres`), at least 0.25 s apart, at most eight; the band's tap for each is the beat it
 *  belongs to in `beats`: the grid once Follow the music has fitted it to the band, otherwise the
 *  beat tracker run on the band's mix (p. 27). */
export function syncTaps(p: Project, parts: readonly Clip[], w: SyncWindow, a: Analysis, beats: Timed = p, centre = 0): Taps {
  const gap = ms(p.rate, 250);
  const kept: number[] = [];
  for (const h of heardIn(p, parts, w, a)) {
    if (apart(phase(beats, h.t), centre) > ON_BEAT) continue;
    if (kept.length && h.t - kept[kept.length - 1]! <= gap) continue;
    kept.push(h.t);
    if (kept.length === 8) break;
  }
  return { band: kept.map((t) => Math.round(beatTime(beats, Math.round(beatAt(beats, t) - centre))) - w.from), part: kept.map((t) => t - w.from) };
}

/** The upper median, as the demo takes it. */
function median(v: readonly number[]): number {
  const s = [...v].sort((x, y) => x - y);
  return s[s.length >> 1]!;
}

/** Read the shift from the taps (p. 27, step 4): each difference (band minus part) wrapped into
 *  ± half the window; the median is the shift (the part moves later when positive), and 1.4826 ×
 *  the median absolute deviation is the spread. Null with fewer than three pairs. */
export function fromTaps(t: Taps, windowLength: number): { readonly shift: number; readonly spread: number; readonly pairs: number } | null {
  const n = Math.min(t.band.length, t.part.length);
  if (n < 3) return null;
  const half = windowLength / 2;
  const ds: number[] = [];
  for (let i = 0; i < n; i++) {
    let d = t.band[i]! - t.part[i]!;
    while (d > half) d -= windowLength;
    while (d < -half) d += windowLength;
    ds.push(d);
  }
  const d = median(ds);
  return { shift: d, spread: median(ds.map((x) => Math.abs(x - d))) * 1.4826, pairs: n };
}

export type Confidence = "high" | "medium" | "low";

export interface SyncAnswer {
  /** Whole samples; the part moves later when positive. */
  readonly shift: number;
  readonly confidence: Confidence;
  readonly refined: boolean;
}

/** Guard the refinement and rate the confidence (p. 27, steps 6 and 7). `auto` is the automatic
 *  path, where a refinement more than 25 ms from the taps is also rejected. */
export function judgeSync(rate: number, taps: { readonly shift: number; readonly spread: number; readonly pairs: number }, r: { readonly shift: number; readonly score: number; readonly second: number } | null, auto: boolean): SyncAnswer {
  const s = (x: number) => (x / rate) * 1000;
  if (r) {
    const lead = r.score - Math.max(0, r.second);
    const agree = Math.abs(s(r.shift - taps.shift));
    const ok = r.score >= 0.15 && lead >= 0.03 && !(auto && agree > 25);
    if (ok) {
      const confidence = r.score > 0.3 && lead > 0.08 && agree < 70 ? "high" : r.score > 0.15 && lead > 0.03 && agree < 110 ? "medium" : "low";
      return { shift: Math.round(r.shift), confidence, refined: true };
    }
  }
  return { shift: Math.round(taps.shift), confidence: s(taps.spread) < 35 && taps.pairs >= 5 ? "medium" : "low", refined: false };
}

export type SyncScope = "channel" | "selection";

/** The clips that carry the target's recording on its channel, at the same place against the
 *  song: what T lines up on a channel that plays more than one file. */
function sameFile(track: Track, target: Clip): Clip[] {
  return track.clips.filter((c) => c.source === target.source && c.start - c.sourceStart === target.start - target.sourceStart);
}

/** Whether T lines up the target's file and not its channel (owner's notes, 2026-12-21): the
 *  channel plays more than one file, so the others stay where they are. */
export function syncsFile(p: Project, target: string): boolean {
  const f = findClip(p, target);
  return !!f && !f.clip.magic && f.track.clips.some((c) => !c.magic && c.source !== f.clip.source);
}

/** The part T listens to and what it moves (p. 27, "What it moves"). By default the whole
 *  channel of the target clip, or, on a channel that plays several files, the clip's own file;
 *  with ⇧ only the selected clips on that channel, or only the highlighted stretch, cut out at
 *  its edges. */
export function syncParts(p: Project, target: string, scope: SyncScope, selected: readonly string[]): { readonly parts: readonly Clip[]; readonly label: string } | { readonly reason: string } {
  const f = findClip(p, target);
  if (!f) return { reason: "Click the clip you want to line up, then press T." };
  if (scope === "channel") return { parts: syncsFile(p, target) ? sameFile(f.track, f.clip) : f.track.clips, label: f.clip.name };
  const sel = f.track.clips.filter((c) => c.id === target || selected.includes(c.id));
  return { parts: sel, label: `${f.clip.name} (selection)` };
}

/** Apply the shift as one edit (p. 27, step 8). */
export function applySync(p: Project, target: string, d: number, scope: SyncScope, selected: readonly string[], area?: { readonly row: number; readonly from: number; readonly to: number } | null): Edit & { readonly moved?: number } {
  const f = findClip(p, target);
  if (!f) return { ok: false, reason: "That clip is no longer in the project." };
  if (scope === "channel" && syncsFile(p, target)) {
    // A file in its place against the song is lined up wherever it is used (its time stamp).
    const s = findSource(p, f.clip.source);
    if (s && stampOf(p, s) === f.clip.start - f.clip.sourceStart) return syncSource(p, s.id, d);
  }
  let q = p;
  let ids: string[];
  if (scope === "channel") ids = (syncsFile(p, target) ? sameFile(f.track, f.clip) : f.track.clips).map((c) => c.id);
  else if (area && area.row === f.ti) {
    // Only the highlighted stretch: cut it out at its edges and move it on its own.
    for (const c of [...f.track.clips]) {
      const end = clipEnd(c);
      if (end <= area.from || c.start >= area.to) continue;
      let id = c.id;
      if (c.start < area.from) {
        const r = cutClip(q, id, area.from);
        if (!r.ok) return r;
        q = r.project;
        id = r.id!;
      }
      if (end > area.to) {
        const r = cutClip(q, id, area.to);
        if (!r.ok) return r;
        q = r.project;
      }
    }
    ids = q.tracks[f.ti]!.clips.filter((c) => c.start >= area.from && clipEnd(c) <= area.to).map((c) => c.id);
  } else ids = f.track.clips.filter((c) => c.id === target || selected.includes(c.id)).map((c) => c.id);
  if (d === 0) return { ok: true, project: q, moved: ids.length };
  // A clip that would start before zero loses the head that would fall there (the demo's rule).
  for (const id of ids) {
    const c = findClip(q, id)!.clip;
    if (c.start + d >= 0) continue;
    if (clipEnd(c) + d <= 0) return { ok: false, reason: `${c.name} would move entirely before zero. Nothing changed.` };
    const r = trimStart(q, id, -d);
    if (!r.ok) return r;
    q = r.project;
  }
  const r = moveClips(q, ids, d, 0);
  if (!r.ok) return { ok: false, reason: r.reason };
  return { ok: true, project: r.project, moved: ids.length };
}

/** The clip T works on: the first selected one. */
export function syncTarget(p: Project, selected: readonly string[]): string | null {
  return selected.find((id) => anyClip(p, id) !== null) ?? null;
}
