import { describe, expect, it } from "vitest";
import { addTrack, createProject, STRAIGHT_GRID, type Edit, type Project } from "@md/project";
import { conformGrid, followChannel, cannotFollow, nextDoubt, resetGrid } from "./follow.ts";

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

const found = { beats: [2_880, 31_680, 60_000, 88_000], conf: [1, 0.9, 0.1, 0.8], doubt: [2], swing: 0.585 };

describe("Follow the music", () => {
  it("replaces the grid with the beats found, as one edit, and clears the pins", () => {
    const p = { ...createProject(48_000), grid: { ...STRAIGHT_GRID, pins: [3] } };
    const q = ok(addTrack(p, "Drums"));
    const r = ok(conformGrid(q, 0, found));
    expect(r.grid).toEqual({ beats: found.beats, swing: 0.585, conformed: true, follows: "Drums", doubt: [2], conf: found.conf, pins: [] });
    expect(r.version).toBe(q.version + 1);
  });

  it("follows channel 0, or the selected channel with Shift", () => {
    const p = ok(addTrack(ok(addTrack(createProject(48_000), "Drums")), "Bass"));
    expect(followChannel(p, p.tracks[1]!.id, false)).toBe(0);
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
    expect(ok(resetGrid(p)).grid).toEqual(STRAIGHT_GRID);
    expect(resetGrid(ok(resetGrid(p))).ok).toBe(false);
  });

  it("visits the doubtful beats in turn", () => {
    const p = ok(conformGrid(ok(addTrack(createProject(48_000), "Drums")), 0, { ...found, doubt: [1, 3] }));
    expect(nextDoubt(p, null)).toBe(1);
    expect(nextDoubt(p, 1)).toBe(3);
    expect(nextDoubt(p, 3)).toBe(1);
  });
});
