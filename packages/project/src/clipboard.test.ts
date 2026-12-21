import { describe, expect, it } from "vitest";
import { addSource, addTrack, createProject, cutClip, placeClip, type Edit, type Project } from "./index.ts";
import { clipsExtent, copyArea, pasteAt, pastePoint } from "./clipboard.ts";

function ok<T extends Edit>(e: T): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

const R = 48_000;
function setup(): Project {
  let p = createProject(R);
  const a = addSource(p, { name: "Vox", fingerprint: "a", length: 10 * R as never, channels: 1 });
  p = ok(a);
  const b = addSource(p, { name: "Gtr", fingerprint: "b", length: 10 * R as never, channels: 1 });
  p = ok(b);
  for (const n of ["Vox", "Gtr", "Keys"]) p = ok(addTrack(p, n));
  p = ok(placeClip(p, p.tracks[0]!.id, (a as { id: string }).id, 0));
  p = ok(placeClip(p, p.tracks[1]!.id, (b as { id: string }).id, R));
  return p;
}

describe("copy and paste (p. 32)", () => {
  it("a healed cut copies as one piece; the paste plays the same window", () => {
    let p = setup();
    p = ok(cutClip(p, p.tracks[0]!.clips[0]!.id, 2 * R));
    const c = copyArea(p, 0, 0, R, 3 * R);
    if (!c.ok) throw new Error(c.reason);
    expect(c.clipboard.rows[0]).toHaveLength(1);
    expect(c.clipboard.rows[0]![0]).toMatchObject({ sourceStart: R, start: 0, length: 2 * R, fadeIn: null, fadeOut: null });
    const e = pasteAt(p, c.clipboard, 0, 6 * R);
    const q = ok(e);
    const k = q.tracks[0]!.clips.find((x) => x.start === 6 * R)!;
    expect(k).toMatchObject({ start: 6 * R, sourceStart: R, length: 2 * R });
    expect(e.ok && e.area).toEqual({ from: 6 * R, to: 8 * R, first: 0, last: 0 });
    // The paste is a clip; the one beneath is trimmed to its edges (owner's notes, 2026-12-21).
    expect([...q.tracks[0]!.clips].sort((x, y) => x.start - y.start).map((x) => [x.start / R, x.length / R])).toEqual([[0, 2], [2, 4], [6, 2], [8, 2]]);
  });
  it("a multi-channel copy keeps its spacing and refuses when it would run off the channels", () => {
    const p = setup();
    const c = copyArea(p, 0, 1, 0, 2 * R);
    if (!c.ok) throw new Error(c.reason);
    expect(c.clipboard.rows.map((r) => r.length)).toEqual([1, 1]);
    expect(c.clipboard.rows[1]![0]).toMatchObject({ start: R, sourceStart: 0, length: R });
    const q = ok(pasteAt(p, c.clipboard, 1, 4 * R));
    expect(q.tracks[1]!.clips.some((x) => x.start === 4 * R && x.length === 2 * R)).toBe(true);
    expect(q.tracks[2]!.clips[0]).toMatchObject({ start: 5 * R, length: R });
    const no = pasteAt(p, c.clipboard, 2, 0);
    expect(no.ok).toBe(false);
  });
  it("copying a pasted span copies the pasted clip alone, not the crossfade tails of what it covers", () => {
    const p = setup();
    const c = copyArea(p, 0, 0, R, 2 * R);
    if (!c.ok) throw new Error(c.reason);
    const q = ok(pasteAt(p, c.clipboard, 0, 5 * R));
    const again = copyArea(q, 0, 0, 5 * R, 6 * R);
    if (!again.ok) throw new Error(again.reason);
    expect(again.clipboard.rows[0]).toHaveLength(1);
    expect(again.clipboard.rows[0]![0]).toMatchObject({ sourceStart: R, length: R });
  });
  it("refuses an empty span and says why", () => {
    const p = setup();
    const c = copyArea(p, 2, 2, 0, R);
    expect(c).toEqual({ ok: false, reason: "There is no audio there to copy." });
  });
  it("the extent of selected clips spans their channels and times", () => {
    const p = setup();
    expect(clipsExtent(p, [p.tracks[0]!.clips[0]!.id, p.tracks[1]!.clips[0]!.id])).toEqual({ first: 0, last: 1, from: 0, to: 11 * R });
  });
});

describe("a paste keeps the copy's place against the grid (owner's notes, 2026-12-10)", () => {
  // 100 bpm at 48 kHz: a beat is 28 800 samples, an eighth 14 400.
  const E = 14_400;
  it("lands as far from an eighth as the copy was from its own, at the eighth nearest the playhead", () => {
    const p = createProject(R);
    const cb = { offset: 576 }; // 12 ms after an eighth
    expect(pastePoint(p, cb, 40 * E + 3_000)).toBe(40 * E + 576);
    // Nearer the next eighth: that one.
    expect(pastePoint(p, cb, 40 * E + 10_000)).toBe(41 * E + 576);
    // A copy that started 20 ms before its eighth lands 20 ms before one.
    expect(pastePoint(p, { offset: -960 }, 40 * E + 2_000)).toBe(40 * E - 960);
    // On the grid stays on the grid.
    expect(pastePoint(p, { offset: 0 }, 40 * E + 7_100)).toBe(40 * E);
    expect(pastePoint(p, { offset: 0 }, 40 * E + 7_300)).toBe(41 * E);
  });
  it("follows a swung grid's off-beat eighth", () => {
    const base = createProject(R);
    const p = { ...base, grid: { ...base.grid, swing: 2 / 3 } };
    const beat = 2 * E;
    // The off-beat eighth sits two thirds into the beat.
    expect(pastePoint(p, { offset: 100 }, 10 * beat + Math.round((2 / 3) * beat) + 500)).toBe(10 * beat + Math.round((2 / 3) * beat) + 100);
  });
  it("copyArea records the offset, and never pastes before the start", () => {
    const p = setup();
    const from = 3 * E + 700;
    const c = copyArea(p, 0, 0, from, from + R);
    if (!c.ok) throw new Error(c.reason);
    expect(c.clipboard.offset).toBe(700);
    expect(pastePoint(p, { offset: -960 }, 100)).toBe(E - 960);
  });
});
