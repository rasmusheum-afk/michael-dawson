import { describe, expect, it } from "vitest";
import { addTrack, barOneTime, createProject, STRAIGHT_GRID, type Edit, type Project } from "@md/project";
import { setBarOne, setKey, setMeter, setSwing, setTempo, conformGrid, followChannel, cannotFollow, nextDoubt, resetGrid } from "./follow.ts";

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

const found = { beats: [2_880, 31_680, 60_000, 88_000], conf: [1, 0.9, 0.1, 0.8], doubt: [2], swing: 0.585 };

describe("Grid to beat", () => {
  it("replaces the grid with the beats found, as one edit, and clears the pins", () => {
    const p = { ...createProject(48_000), grid: { ...STRAIGHT_GRID, pins: [3] } };
    const q = ok(addTrack(p, "Drums"));
    const r = ok(conformGrid(q, 0, found));
    expect(r.grid).toEqual({ beats: found.beats, swing: 0.585, conformed: true, follows: "Drums", doubt: [2], conf: found.conf, pins: [], bar1: 0 });
    expect(r.version).toBe(q.version + 1);
  });

  it("follows channel 0, or the selected channel with Shift", () => {
    const p = ok(addTrack(ok(addTrack(createProject(48_000), "Drums")), "Bass"));
    expect(followChannel(p, p.tracks[1]!.id, false)).toBe(1);
    expect(followChannel(p, null, false)).toBe(0);
    expect(followChannel(p, p.tracks[1]!.id, true)).toBe(1);
    expect(followChannel(createProject(48_000), null, false)).toBe(-1);
  });

  it("refuses an empty channel in plain words and changes nothing", () => {
    const p = ok(addTrack(createProject(48_000), "Drums"));
    expect(cannotFollow(p, 0)).toBe("That channel has no audio to follow. Pick Drums.");
    const e = conformGrid(p, 0, null);
    expect(e.ok).toBe(false);
  });

  it("resets to the straight grid, and says so when it already is", () => {
    const p = ok(conformGrid(ok(addTrack(createProject(48_000), "Drums")), 0, found));
    // Straight at 100 bpm, bar 1 kept exactly where it was (the first hit, 0.06 s).
    expect(ok(resetGrid(p)).grid).toEqual({ ...STRAIGHT_GRID, bpm: 100, bar1: 0, origin: 2_880 });
    expect(resetGrid(ok(resetGrid(p))).ok).toBe(false);
  });

  it("visits the doubtful beats in turn", () => {
    const p = ok(conformGrid(ok(addTrack(createProject(48_000), "Drums")), 0, { ...found, doubt: [1, 3] }));
    expect(nextDoubt(p, null)).toBe(1);
    expect(nextDoubt(p, 1)).toBe(3);
    expect(nextDoubt(p, 3)).toBe(1);
  });

  it("takes a typed tempo, metre, key, swing and bar 1, each refusing what it cannot take", () => {
    const p = ok(addTrack(createProject(48_000), "Drums"));
    const t = ok(setTempo(p, 119));
    expect(t.grid.bpm).toBe(119);
    // Bar 1 stays on its sample (4.8 s), still two bars of pre-roll before it.
    expect(barOneTime(t)).toBe(230_400);
    expect(t.grid.bar1).toBe(8);
    expect(ok(setTempo(t, 60)).grid.origin).toBe(230_400 - 8 * 48_000);
    expect(setTempo(p, 10).ok).toBe(false);
    const f = ok(conformGrid(p, 0, found));
    expect(ok(setTempo(f, 90)).grid.beats).toBeNull();
    expect(ok(setMeter(p, 6, 8)).grid.meter).toEqual({ beats: 6, unit: 8 });
    const bad = setMeter(p, 4, 3);
    expect(bad.ok ? "" : bad.reason).toBe("A beat is a half note (2), a quarter (4) or an eighth (8).");
    expect(ok(setKey(p, "A minor")).grid.key).toBe("A minor");
    expect(setKey(p, "H dur").ok).toBe(false);
    expect(ok(setSwing(p, 58)).grid.swing).toBeCloseTo(0.58, 9);
    expect(setSwing(p, 80).ok).toBe(false);
    const b = ok(setBarOne(p, 28_800 * 3 + 100));
    expect(b.grid.bar1).toBe(3);
    expect(setBarOne(b, 28_800 * 3).ok).toBe(false);
  });
});
