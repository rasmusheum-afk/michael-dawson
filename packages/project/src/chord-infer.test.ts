import { describe, expect, it } from "vitest";
import { chordsOnGrid, readMidi, type MidiGrid, type MidiNote } from "./midi.ts";
import { chordsOf, setChords, typeChords } from "./chords.ts";
import { createProject } from "./index.ts";
import { beatTime } from "./grid.ts";

// Owner's list, 2026-12-20: "infer chords from stacks and arpeggios (prefer triads, extensions
// when clear, inversions for symmetrical sets, infer starts and ends from strong beats, inflection,
// note length); in doubt leave a gap."
const grid = (bars: number, perBar = 4, beatS = 0.5): MidiGrid => ({ beats: Array.from({ length: bars * perBar + 1 }, (_, i) => i * beatS), perBar });
const R = 48_000;
const held = (keys: number[], on: number, off: number): MidiNote[] => keys.map((key) => ({ key, on, off }));
const arp = (keys: number[], on: number, step: number, count: number): MidiNote[] => Array.from({ length: count }, (_, i) => ({ key: keys[i % keys.length]!, on: on + i * step, off: on + (i + 1) * step }));
const names = (b: { symbol: string }[]) => b.map((x) => x.symbol);

describe("chords from MIDI on the beat grid", () => {
  it("names block chords bar by bar, with an inversion as a slash", () => {
    const notes = [...held([48, 64, 67, 72], 0, 2), ...held([57, 60, 64, 67], 2, 4), ...held([57, 60, 65], 4, 6), ...held([43, 59, 62, 65], 6, 8)];
    const b = chordsOnGrid(notes, grid(4), R);
    expect(names(b)).toEqual(["C", "Am7", "F/A", "G7"]);
    expect(b[1]).toMatchObject({ start: 2 * R, length: 2 * R });
  });

  it("adds arpeggios up as chords", () => {
    // Eighth notes: C E G E over bar 1, A C E C over bar 2.
    const notes = [...arp([48, 52, 55, 52], 0, 0.25, 8), ...arp([45, 48, 52, 48], 2, 0.25, 8)];
    expect(names(chordsOnGrid(notes, grid(2), R))).toEqual(["C", "Am"]);
  });

  it("prefers the triad over a passing note, and names the seventh only when it is plainly there", () => {
    // C major held, a melody C D E with a short D.
    const passing = [...held([48, 55, 64], 0, 2), { key: 72, on: 0, off: 0.9 }, { key: 74, on: 0.9, off: 1.1 }, { key: 76, on: 1.1, off: 2 }];
    expect(names(chordsOnGrid(passing, grid(1), R))).toEqual(["C"]);
    const seventh = held([48, 52, 55, 58], 0, 2);
    expect(names(chordsOnGrid(seventh, grid(1), R))).toEqual(["C7"]);
  });

  it("lets the bass name a symmetrical chord", () => {
    // C E G♯ with E in the bass: an augmented triad named from its bass.
    expect(names(chordsOnGrid(held([40, 48, 56], 0, 2), grid(1), R))).toEqual(["Eaug"]);
  });

  it("changes chord on the bar's middle beat when the notes change there, and not on a weak beat for a moment's colour", () => {
    const half = [...held([48, 52, 55], 0, 1), ...held([53, 57, 60], 1, 2)];
    const b = chordsOnGrid(half, grid(1), R);
    expect(names(b)).toEqual(["C", "F"]);
    expect(b[1]!.start).toBe(R);
  });

  it("leaves a gap where it is in doubt", () => {
    // An open fifth, then a cluster: neither is named.
    const notes = [...held([48, 55], 0, 2), ...held([60, 61, 62, 63], 2, 4), ...held([48, 52, 55], 4, 6)];
    const b = chordsOnGrid(notes, grid(3), R);
    expect(names(b)).toEqual(["C"]);
    expect(b[0]!.start).toBe(4 * R);
  });

  it("reads the file's own beats and time signature", () => {
    // Header, a tempo of 120 bpm and 3/4 in the first track.
    const chunk = (t: string, d: number[]) => [...t].map((c) => c.charCodeAt(0)).concat([0, 0, d.length >> 8, d.length & 255], d);
    const t0 = [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, 0, 0xff, 0x58, 4, 3, 2, 24, 8, 0, 0xff, 0x2f, 0];
    const t1 = [0, 0x90, 60, 100, 0x83, 0x60, 0x80, 60, 0, 0, 0xff, 0x2f, 0];
    const r = readMidi(new Uint8Array([...chunk("MThd", [0, 1, 0, 2, 0x01, 0xe0]), ...chunk("MTrk", t0), ...chunk("MTrk", t1)]));
    expect(r.ok && r.grid?.perBar).toBe(3);
    expect(r.ok && r.grid?.beats.slice(0, 3)).toEqual([0, 0.5, 1]);
  });
});

describe("typing chords from a click on the lane", () => {
  it("starts on the beat nearest the click and stops before the next chord, so it masks none", () => {
    let p = createProject(R);
    const two = Math.round(beatTime(p, 2));
    const r0 = setChords(p, [{ start: Math.round(beatTime(p, 3)), length: Math.round(beatTime(p, 4) - beatTime(p, 3)), symbol: "G" }]);
    if (!r0.ok) throw new Error(r0.reason);
    p = r0.project;
    const r = typeChords(p, two + 100, "Am", { fromBeat: true });
    if (!r.ok) throw new Error(r.reason);
    const lane = chordsOf(r.project);
    expect(lane.map((b) => b.symbol)).toEqual(["Am", "G"]);
    expect(lane[0]!.start).toBe(two);
    expect(lane[0]!.start + lane[0]!.length).toBe(lane[1]!.start);
  });
});
