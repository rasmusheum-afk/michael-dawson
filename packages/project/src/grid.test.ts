import { describe, expect, it } from "vitest";
import { barBeat, barBeatAt, barOneTime, beatAt, tempoAround, beatTime, eighthLine, STRAIGHT_GRID, subdivisions, tempoAt, type Grid } from "./grid.ts";
import { createProject } from "./model.ts";
import { parseProject } from "./file.ts";

const RATE = 48_000;
const straight = { rate: RATE, grid: STRAIGHT_GRID };
// A followed grid: 0.6 s, then 0.5 s, then 0.75 s beats, starting at 0.06 s, swinging at 60 %.
const followed: Grid = { ...STRAIGHT_GRID, beats: [2_880, 31_680, 55_680, 91_680], swing: 0.6, conformed: true, follows: "Drums", bar1: 0 };
const f = { rate: RATE, grid: followed };

describe("the grid", () => {
  it("is straight at 100 bpm until it follows the music", () => {
    expect(beatTime(straight, 3)).toBe(86_400);
    expect(eighthLine(straight, 15_000)).toBe(14_400);
    // Two bars of pre-roll: bar 1 starts on beat 8; the bars before it are 0 and −1.
    expect(barBeat(straight, 8 * 28_800 + 10)).toBe("1.1");
    expect(barBeat(straight, 4 * 28_800 + 10)).toBe("0.1");
    expect(barBeat(straight, 10)).toBe("−1.1");
    expect(barOneTime(straight)).toBe(8 * 28_800);
  });

  it("takes a typed tempo, a metre and where bar 1 starts", () => {
    const g = { rate: RATE, grid: { ...STRAIGHT_GRID, bpm: 120, meter: { beats: 3, unit: 4 as const }, bar1: 3 } };
    expect(beatTime(g, 1)).toBe(24_000);
    expect(barBeat(g, 3 * 24_000)).toBe("1.1");
    expect(barBeat(g, 7 * 24_000)).toBe("2.2");
    // A place past the beat's line (the and of a beat) says so, as the lanes do: the bug scan of
    // revision 8 found a clip nudged onto an off-beat said "to 1.1".
    expect(barBeatAt(g, 3 * 24_000)).toBe("1.1");
    expect(barBeatAt(g, 3 * 24_000 + 12_000)).toBe("1.1+");
    expect(barBeat(g, 0)).toBe("0.1");
    expect(tempoAround(g, 50_000)).toBe(120);
  });

  it("maps time linearly inside each beat and extends the last interval outside", () => {
    expect(beatTime(f, 1.5)).toBe(43_680);
    expect(beatAt(f, 43_680)).toBeCloseTo(1.5, 12);
    expect(beatTime(f, 4)).toBe(91_680 + 36_000);
    expect(beatTime(f, -1)).toBe(2_880 - 28_800);
    for (const t of [0, 2_880, 40_000, 91_679, 200_000]) expect(beatTime(f, beatAt(f, t))).toBeCloseTo(t, 6);
    expect(tempoAt(f, 40_000)).toBeCloseTo(120, 9);
  });

  it("puts the off-beat eighth at the swing, sixteenths around it", () => {
    expect(subdivisions(0.6, 2)).toEqual([0, 0.6]);
    expect(subdivisions(0.6, 4)).toEqual([0, 0.3, 0.6, 0.8]);
    // Beat 1 runs 31 680 to 55 680; its eighth is 60 % in.
    expect(eighthLine(f, 46_000)).toBe(46_080);
    expect(eighthLine(f, 46_100, "earlier")).toBe(46_080);
    expect(eighthLine(f, 46_100, "later")).toBe(55_680);
    // Nothing lies before zero, so the earliest line is the first one.
    expect(eighthLine(f, 0, "earlier")).toBe(2_880);
  });

  it("names bars from the first followed beat", () => {
    expect(barBeat(f, 2_880)).toBe("1.1");
    expect(barBeat(f, 60_000)).toBe("1.3");
  });

  it("is saved and opened with the project, and refuses a damaged one", () => {
    const p = { ...createProject(RATE), grid: followed };
    const r = parseProject(JSON.parse(JSON.stringify(p)));
    expect(r.ok && r.value.grid).toEqual(followed);
    const bad = parseProject(JSON.parse(JSON.stringify({ ...p, grid: { ...followed, beats: [5, 3] } })));
    expect(bad.ok).toBe(false);
    const wild = parseProject(JSON.parse(JSON.stringify({ ...p, grid: { ...followed, swing: 0.9 } })));
    expect(wild.ok).toBe(false);
  });
});
