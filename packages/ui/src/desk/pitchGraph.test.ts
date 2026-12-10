import { describe, expect, it } from "vitest";
import { createProject, typeChords, type Edit, type Project } from "@md/project";
import { beatLines, chordTargets, colourTrace, curveAt, graphChords, nearestBeat, nearestTone, noteName, redRun, snapAt } from "./pitchGraph.ts";
import { pitchName } from "./PitchBody.tsx";

// Pitch's graph after the pitch graph artifact (owner's notes, 2026-12-10): the colours, the
// curve between its points, the snap to the sung pitch and the song's grid.

const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};

describe("the pitch graph's colours (the artifact's recolor)", () => {
  // 100 bpm: a bar is 115 200 samples at 48 kHz. C in bar 1, nothing after.
  const p = ok(typeChords(createProject(48_000), 0, "C"));
  const chords = graphChords(p, 0, 400_000);
  const frames = (ms: readonly number[]) => Float32Array.from(ms);

  it("measures against the nearest semitone where there is no chord", () => {
    const c = colourTrace(frames([57.3, 57.5, Number.NaN]), () => 200_000, chords, () => null, false);
    expect(c.err[0]).toBeCloseTo(30, 3);
    expect(c.err[1]).toBeCloseTo(50, 3);
    expect(Number.isNaN(c.err[2]!)).toBe(true);
    expect([...c.red, ...c.blue]).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it("measures against the chord's tones, red from 75 cents off, blue for a neutral third", () => {
    // E4 is a tone; 350 cents over C is a neutral third; D is off the chord; F 100 cents off E.
    const c = colourTrace(frames([64, 63.5, 62, 65]), () => 1_000, chords, () => null, false);
    expect(c.err[0]).toBeCloseTo(0, 3);
    expect([c.blue[1], c.red[1]]).toEqual([1, 0]);
    expect(c.err[2]).toBeCloseTo(200, 3);
    expect(c.red[2]).toBe(1);
    expect(c.err[3]).toBeCloseTo(100, 3);
    expect(c.red[3]).toBe(1);
    expect(redRun(c.red, 2)).toEqual([2, 3]);
  });

  it("names the chord tone the readout measures from", () => {
    // A 48¢ sharp is 248¢ over G and 252¢ under C: G. D sits as near to C as to E; C comes first.
    expect(nearestTone(948, chords[0]!, false)).toBe(7);
    expect(nearestTone(390, chords[0]!, false)).toBe(4);
    expect(nearestTone(200, chords[0]!, false)).toBe(0);
    // On the just grid E is 386¢ over C: 390 is nearer to it than 400 would suggest.
    expect(nearestTone(390, chords[0]!, true)).toBe(4);
  });

  it("measures just intervals from the chord's root on the just grid", () => {
    expect(chordTargets(chords[0]!, true).map((x) => Math.round(x * 100) / 100)).toEqual([0, 386.31, 701.96]);
    const c = colourTrace(frames([64]), () => 1_000, chords, () => null, true);
    expect(c.err[0]).toBeCloseTo(13.69, 2);
  });

  it("measures a named stretch against its note, when the note is a chord tone", () => {
    // Named E: 62.5 is 150 cents under it, red. Named D (not in C): the nearest semitone again.
    const e = colourTrace(frames([62.5]), () => 1_000, chords, () => 64, false);
    expect(e.err[0]).toBeCloseTo(150, 3);
    expect(e.red[0]).toBe(1);
    const d = colourTrace(frames([62.3]), () => 1_000, chords, () => 62, false);
    expect(d.err[0]).toBeCloseTo(30, 3);
    expect(d.red[0]).toBe(0);
  });
});

describe("the curve and the snap", () => {
  it("passes through its points and holds level between level neighbours", () => {
    const nd = [{ at: 0, m: 57.3 }, { at: 10, m: 57 }, { at: 20, m: 57 }, { at: 30, m: 57 }, { at: 40, m: 57 }, { at: 50, m: 57.3 }];
    for (const q of nd) expect(curveAt(nd, q.at)).toBeCloseTo(q.m, 9);
    expect(curveAt(nd, 25)).toBeCloseTo(57, 9);
    // Smooth: the curve dips no further than the cubic allows between two points.
    expect(curveAt(nd, 5)).toBeGreaterThan(56.9);
    expect(curveAt(nd, 5)).toBeLessThan(57.3);
  });

  it("snaps to the sung pitch within ten frames, or nowhere", () => {
    const s = Float32Array.from([Number.NaN, Number.NaN, 57.25, 57.3, Number.NaN]);
    expect(snapAt(s, 0)).toBeCloseTo(57.25, 5);
    expect(snapAt(s, 4)).toBeCloseTo(57.3, 5);
    expect(snapAt(Float32Array.from(new Array(30).fill(Number.NaN)), 15)).toBeNull();
  });

  it("names pitches as the artifact does, with cents between the keys", () => {
    expect(noteName(57)).toBe("A3");
    expect(noteName(61)).toBe("C♯4");
    expect(pitchName(57.14)).toBe("A3 +14¢");
    expect(pitchName(56.8)).toBe("A3 −20¢");
    expect(pitchName(60)).toBe("C4");
  });
});

describe("the song's grid on the graph", () => {
  it("draws bars and beats from the grid, named as the Deck names them, and places a chord on the nearest beat", () => {
    const p = createProject(48_000);
    // A new song starts with two bars of pre-roll before bar 1: −1 and 0.
    const lines = beatLines(p, 0, 230_400, 1);
    expect(lines.filter((l) => l.kind === "bar").map((l) => [l.t, l.bar])).toEqual([[0, "−1"], [115_200, "0"]]);
    expect(beatLines(p, 230_000, 240_000, 1).filter((l) => l.kind === "bar").map((l) => l.bar)).toEqual(["1"]);
    expect(lines.filter((l) => l.kind === "beat").map((l) => l.t)).toEqual([28_800, 57_600, 86_400, 144_000, 172_800, 201_600]);
    expect(beatLines(p, 0, 57_600, 2).filter((l) => l.kind === "sub").map((l) => l.t)).toEqual([14_400, 43_200]);
    expect(nearestBeat(p, 40_000)).toBe(28_800);
    expect(nearestBeat(p, 45_000)).toBe(57_600);
  });
});
