import { describe, expect, it } from "vitest";
import { createProject, done, type Edit, type Project } from "./model.ts";
import { setChords } from "./chords.ts";
import { readMidi } from "./midi.ts";
import { handoffMidi, tickOfBeat } from "./midiwrite.ts";
import { barOneTime, beatTime } from "./grid.ts";

// The handoff MIDI file (owner's list for version 8): tempo, metre and chord lanes, from bar 1.

const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};

describe("handoff MIDI", () => {
  it("carries the tempo and metre from bar 1 and each chord as its notes, read back by the app's own reader", () => {
    const base = createProject(48_000);
    // 120 bpm, 3/4, bar 1 one beat in (a pickup), and two chords.
    let p = ok(done({ ...base, grid: { ...base.grid, bpm: 120, meter: { beats: 3, unit: 4 }, bar1: 1 } }));
    const b = (k: number) => Math.round(beatTime(p, k));
    p = ok(setChords(p, [{ start: b(1), length: b(4) - b(1), symbol: "Am" }, { start: b(4), length: b(7) - b(4), symbol: "G/B" }]));
    expect(barOneTime(p)).toBe(24_000);
    const bytes = handoffMidi(p, "Song");
    const r = readMidi(bytes);
    if (!r.ok) throw new Error(r.reason);
    expect(r.grid!.perBar).toBe(3);
    // Quarter notes half a second apart: 120 bpm from time 0 (bar 1).
    expect(r.grid!.beats[1]! - r.grid!.beats[0]!).toBeCloseTo(0.5, 6);
    // Am: A1-ish bass and A C E; G/B: B bass and G B D, each for one bar of 3/4 (1.5 s).
    const at = (s: number) => r.notes.filter((n) => Math.abs(n.on - s) < 1e-6).map((n) => n.key).sort((x, y) => x - y);
    expect(at(0)).toEqual([45, 69, 72, 76]);
    expect(at(1.5)).toEqual([47, 67, 71, 74]);
    expect(r.notes.every((n) => Math.abs(n.off - n.on - 1.5) < 1e-6)).toBe(true);
    expect(tickOfBeat(p, 1)).toBe(0);
    expect(tickOfBeat(p, 4)).toBe(1440);
  });

  it("a beat of 6/8 is an eighth", () => {
    const base = createProject(48_000);
    const p = ok(done({ ...base, grid: { ...base.grid, bpm: 120, meter: { beats: 6, unit: 8 } } }));
    expect(tickOfBeat(p, (p.grid.bar1 ?? 0) + 6)).toBe(1440);
    const r = readMidi(handoffMidi(p, "x"));
    if (!r.ok) throw new Error(r.reason);
    // The reader counts quarter notes to the bar: 6/8 is three.
    expect(r.grid!.perBar).toBe(3);
  });
});
