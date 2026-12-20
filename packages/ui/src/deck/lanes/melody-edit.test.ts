import { describe, expect, it } from "vitest";
import type { MelodyNote } from "@md/project";
import { notesInBox, pullMelodyEdge } from "./MelodyLane.tsx";

// Owner's list, 2026-12-20: the melody lane edits by "drag-and-highlight and drag-and-pull".
const R = 48_000;
const notes: MelodyNote[] = [
  { key: 60, start: 0, length: R / 2 },
  { key: 64, start: R, length: R / 2 },
  { key: 67, start: 2 * R, length: R / 2 },
];

describe("melody lane drag edits", () => {
  it("pulls an end longer up to the next note and a start earlier down to the one before", () => {
    expect(pullMelodyEdge(notes, 0, "end", 0.8 * R, R)![0]).toEqual({ key: 60, start: 0, length: 0.8 * R });
    expect(pullMelodyEdge(notes, 0, "end", 5 * R, R)![0]!.length).toBe(R);
    expect(pullMelodyEdge(notes, 1, "start", 0, R)![1]).toEqual({ key: 64, start: R / 2, length: R });
    // Never shorter than 20 ms, and the end stays where it was when the start moves.
    const short = pullMelodyEdge(notes, 2, "start", 9 * R, R)![2]!;
    expect(short.length).toBe(0.02 * R);
    expect(short.start + short.length).toBe(2.5 * R);
    expect(pullMelodyEdge(notes, 0, "end", R / 2, R)).toBeNull();
  });

  it("picks the notes a box touches by time and pitch", () => {
    expect(notesInBox(notes, 0.4 * R, 1.2 * R, 5_900, 6_500)).toEqual([0, 1]);
    expect(notesInBox(notes, 1.2 * R, 0.4 * R, 6_500, 5_900)).toEqual([0, 1]);
    expect(notesInBox(notes, 0, 3 * R, 6_600, 7_000)).toEqual([2]);
    expect(notesInBox(notes, 0.6 * R, 0.9 * R, 0, 12_700)).toEqual([]);
  });
});
