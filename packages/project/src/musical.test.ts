// The shared musical lanes (owner's notes, 2026-12-10): tempo nodes (K, ⌘K), time signatures,
// keys, the swing curve and melody lanes, and what they do to the grid everything reads.
import { describe, expect, it } from "vitest";
import { barBeat, barOfBeat, barStart, beatAt, beatTime, eighthLine, keyAt, keyBlocks, STRAIGHT_GRID, swingAt, swingCurve, tempoAt, tempoCurve, type Grid } from "./grid.ts";
import { addMelodyLane, countedPos, melodyFromMidi, meterBlocks, posName, removeKeyFrom, removeMelodyLane, removeMeterFrom, removeSwingNode, removeTempoNode, renameMelodyLane, setKeyFrom, setMelodyNotes, setMeterFrom, setSwingNode, setTempoNode } from "./musical.ts";
import { barAt, typeChords } from "./chords.ts";
import { moveBeat } from "./beats.ts";
import { rippleCut } from "./ripple.ts";
import { parseProject, parseProjectFile, projectFile } from "./file.ts";
import { addTrack } from "./edits.ts";
import { createProject, type Edit, type Project } from "./model.ts";

const RATE = 48_000;
const BEAT = 28_800; // the straight 100 bpm grid's beat at 48 kHz

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

function why(e: Edit): string {
  if (e.ok) throw new Error("expected a refusal");
  return e.reason;
}

const base = createProject(RATE);
// Bar 1 starts on beat 8 (two bars of pre-roll), at 230 400.
const ONE = 8;

describe("tempo nodes", () => {
  it("one node shifts the grid so its beat falls on the hit, at the same tempo", () => {
    // Bar 3's first beat (position 8) is heard 3 000 samples late.
    const at = beatTime(base, ONE + 8) + 3_000;
    const p = ok(setTempoNode(base, 8, at));
    expect(beatTime(p, ONE + 8)).toBeCloseTo(at, 6);
    expect(beatTime(p, ONE + 9) - beatTime(p, ONE + 8)).toBeCloseTo(BEAT, 6);
    expect(beatTime(p, 0)).toBeCloseTo(3_000, 6);
    expect(tempoAt(p, at + 10)).toBeCloseTo(100, 9);
    expect(posName(p, 8)).toBe("3.1");
  });

  it("two nodes stretch it evenly between them and on either side", () => {
    // Bar 1.1 at 240 000 and bar 5.1 (16 beats on) at 240 000 + 16 × 24 000: 120 bpm.
    const p = ok(setTempoNode(ok(setTempoNode(base, 0, 240_000)), 16, 240_000 + 16 * 24_000));
    expect(beatTime(p, ONE)).toBeCloseTo(240_000, 6);
    expect(beatTime(p, ONE + 16)).toBeCloseTo(624_000, 6);
    for (const k of [ONE - 4, ONE + 3, ONE + 20]) expect(beatTime(p, k + 1) - beatTime(p, k)).toBeCloseTo(24_000, 6);
    expect(tempoCurve(p, 400_000)).toBeCloseTo(120, 6);
    expect(barBeat(p, 624_000 + 5)).toBe("5.1");
  });

  it("more nodes bend it smoothly: exact at each, no tempo jump, never running back", () => {
    let p = ok(setTempoNode(base, 0, 240_000));
    p = ok(setTempoNode(p, 8, 240_000 + 8 * 26_000));
    p = ok(setTempoNode(p, 20, 240_000 + 8 * 26_000 + 12 * 30_000));
    for (const n of p.grid.nodes!) expect(beatTime(p, ONE + n.pos)).toBeCloseTo(n.at, 4);
    // Just either side of the middle node the tempo is the same to a hundredth of a bpm.
    const mid = p.grid.nodes![1]!.at;
    expect(Math.abs(tempoCurve(p, mid - 24) - tempoCurve(p, mid + 24))).toBeLessThan(0.01);
    let last = -Infinity;
    for (let b = -4; b < 40; b += 0.05) {
      const t = beatTime(p, b);
      expect(t).toBeGreaterThan(last);
      last = t;
      expect(beatAt(p, t)).toBeCloseTo(b, 6);
    }
  });

  it("holds a subdivision or a tuplet on its hit", () => {
    // ⌘K: bar 2, the seventh sixteenth from beat 1 (a beat and a half in).
    const pos = countedPos(base, { bar: 2, note: 16, tuplet: 0, which: 7 });
    expect(pos).toBe(4 + 1.5);
    const p = ok(setTempoNode(ok(setTempoNode(base, 0, 230_400)), pos as number, 230_400 + 150_000));
    expect(beatTime(p, ONE + 5.5)).toBeCloseTo(230_400 + 150_000, 4);
    expect(posName(p, 5.5)).toBe("2.2 + 1/2");
    // Triplet eighths: the fourth is beat 2.
    expect(countedPos(base, { bar: 2, note: 8, tuplet: 3, which: 4 })).toBeCloseTo(4 + 1, 12);
    expect(countedPos(base, { bar: 2, note: 8, tuplet: 3, which: 13 })).toMatch(/holds 12 3-tuplet eighths: note 13 is past its end/);
    expect(countedPos(base, { bar: 2, note: 2, tuplet: 0, which: 1 })).toMatch(/longer than this bar's beat/);
  });

  it("refuses nodes out of order, too close or too fast, and changes nothing", () => {
    const p = ok(setTempoNode(base, 8, 500_000));
    expect(why(setTempoNode(p, 12, 499_000))).toMatch(/would come before 3\.1: a later beat falls on a later hit/);
    expect(why(setTempoNode(p, 9, 501_000))).toMatch(/nodes stay at least 60 ms apart/);
    expect(why(setTempoNode(p, 16, 500_000 + 8 * 4_000))).toMatch(/would make the tempo 720 bpm .* the grid takes 30 to 300 bpm/);
    expect(why(setTempoNode(p, 8, 500_000))).toMatch(/already falls on that hit/);
    expect(p.grid.nodes).toEqual([{ pos: 8, at: 500_000 }]);
  });

  it("taking a node away gives back the grid the others make", () => {
    const one = ok(setTempoNode(base, 0, 240_000));
    const two = ok(setTempoNode(one, 16, 640_000));
    const back = ok(removeTempoNode(two, 16));
    for (const b of [0, 5.5, 30]) expect(beatTime(back, b)).toBeCloseTo(beatTime(one, b), 6);
    const none = ok(removeTempoNode(back, 0));
    expect(none.grid.nodes).toBeUndefined();
    expect(beatTime(none, 12)).toBe(beatTime(base, 12));
  });

  it("a dragged beat writes the nodes into the beat list, their beats pinned", () => {
    const p = ok(setTempoNode(ok(setTempoNode(base, 0, 240_000)), 16, 624_000));
    const before = beatTime(p, ONE + 30);
    const q = ok(moveBeat(p, ONE + 4, Math.round(beatTime(p, ONE + 4)) + 2_000));
    expect(q.grid.nodes).toBeUndefined();
    expect(q.grid.pins).toEqual(expect.arrayContaining([ONE, ONE + 4, ONE + 16]));
    expect(beatTime(q, ONE)).toBe(240_000);
    expect(beatTime(q, ONE + 16)).toBe(624_000);
    expect(beatTime(q, ONE + 30)).toBeCloseTo(before, 0);
  });
});

describe("the tempo curve", () => {
  it("is the typed tempo on a straight grid", () => {
    expect(tempoCurve(base, 10_000)).toBeCloseTo(100, 9);
    expect(tempoCurve({ rate: RATE, grid: { ...STRAIGHT_GRID, bpm: 132 } }, 999_999)).toBeCloseTo(132, 9);
  });

  it("follows the band's beats smoothly, without steps", () => {
    // A band drifting from 83 to 85 bpm over 64 beats, each beat a few ms early or late.
    const beats: number[] = [];
    let t = 10_000;
    for (let i = 0; i < 64; i++) {
      beats.push(Math.round(t + (i % 3 === 0 ? 120 : i % 3 === 1 ? -150 : 40)));
      t += (60 / (83 + (2 * i) / 63)) * RATE;
    }
    const g: Grid = { ...STRAIGHT_GRID, beats, conformed: true, follows: "Drums", bar1: 0 };
    const p = { rate: RATE, grid: g };
    // Sampled every 10 ms: never a jump of more than a twentieth of a bpm from one to the next.
    let prev = tempoCurve(p, beats[2]!);
    let worst = 0;
    for (let x = beats[2]! + 480; x < beats[60]!; x += 480) {
      const v = tempoCurve(p, x);
      worst = Math.max(worst, Math.abs(v - prev));
      prev = v;
    }
    expect(worst).toBeLessThan(0.05);
    // Within half a bpm of the band's tempo, start and end.
    expect(Math.abs(tempoCurve(p, beats[8]!) - (83 + 16 / 63))).toBeLessThan(0.5);
    expect(Math.abs(tempoCurve(p, beats[56]!) - (83 + 112 / 63))).toBeLessThan(0.5);
  });
});

describe("time signatures", () => {
  it("count each block's bars in its own metre", () => {
    const p = ok(setMeterFrom(base, 5, 3, 4));
    expect(barStart(p, 5)).toBe(ONE + 16);
    expect(barStart(p, 6)).toBe(ONE + 19);
    expect(barOfBeat(p, ONE + 18)).toEqual({ bar: 5, beat: 3 });
    expect(barOfBeat(p, ONE + 19)).toEqual({ bar: 6, beat: 1 });
    expect(barOfBeat(p, ONE - 1)).toEqual({ bar: 0, beat: 4 });
    // A bar in 3/4 is three beats long, and typed chords take one bar each.
    expect(barAt(p, beatTime(p, ONE + 17)).length).toBe(3 * BEAT);
    const c = ok(typeChords(p, beatTime(p, ONE + 16), "C F"));
    expect(c.chords!.map((x) => x.length)).toEqual([3 * BEAT, 3 * BEAT]);
    const blocks = meterBlocks(p, 2_000_000);
    expect(blocks.map((b) => `${b.bar}:${b.beats}/${b.unit}`)).toEqual(["1:4/4", "5:3/4"]);
    expect(blocks[1]!.at).toBe(Math.round(beatTime(p, ONE + 16)));
  });

  it("retypes, takes away and tidies blocks, and refuses what changes nothing", () => {
    const p = ok(setMeterFrom(base, 5, 3, 4));
    expect(ok(setMeterFrom(p, 5, 6, 8)).grid.meters).toEqual([{ bar: 5, beats: 6, unit: 8 }]);
    // Bar 9 back to 4/4, then bar 5 retyped to 4/4: both say what the block before says, and go.
    const q = ok(setMeterFrom(p, 9, 4, 4));
    expect(ok(setMeterFrom(q, 5, 4, 4)).grid.meters).toBeUndefined();
    expect(why(setMeterFrom(base, 5, 4, 4))).toBe("Bar 5 is already in 4/4.");
    expect(why(setMeterFrom(p, 5, 17, 4))).toMatch(/1 to 16 beats/);
    expect(ok(removeMeterFrom(p, 5)).grid.meters).toBeUndefined();
    expect(why(removeMeterFrom(p, 1))).toMatch(/first time signature stays/);
    // The first block is the grid's own metre.
    expect(ok(setMeterFrom(p, 1, 3, 4)).grid.meter).toEqual({ beats: 3, unit: 4 });
  });
});

describe("keys", () => {
  it("are blocks: the key from the start, then each change until the next", () => {
    let p = ok(setKeyFrom(base, 0, "A minor"));
    p = ok(setKeyFrom(p, 500_000, "C major"));
    expect(keyAt(p, 10)).toBe("A minor");
    expect(keyAt(p, 500_000)).toBe("C major");
    expect(keyBlocks(p, 900_000)).toEqual([{ at: 0, end: 500_000, key: "A minor", first: true }, { at: 500_000, end: 900_000, key: "C major", first: false }]);
    expect(why(setKeyFrom(p, 700_000, "C major"))).toBe("The key is already C major there.");
    expect(why(setKeyFrom(p, 700_000, "H minor"))).toMatch(/not a key the lane names/);
    expect(ok(removeKeyFrom(p, 500_000)).grid.keys).toBeUndefined();
    // A change that repeats the key before it goes.
    expect(ok(setKeyFrom(p, 0, "C major")).grid.keys).toBeUndefined();
  });
});

describe("the swing curve", () => {
  const swung: Grid = { ...STRAIGHT_GRID, beats: Array.from({ length: 16 }, (_, i) => 10_000 + i * 24_000), conformed: true, follows: "Drums", bar1: 0, swing: 0.55, swings: [...Array(8).fill(0.5), ...Array(8).fill(0.66)] };
  const p = { ...base, grid: swung };

  it("reads Grid to beat's swing beat by beat, and puts each beat's eighth at its own swing", () => {
    expect(swingAt(p, 2)).toBeCloseTo(0.5, 9);
    expect(swingAt(p, 12)).toBeCloseTo(0.66, 9);
    expect(eighthLine(p, beatTime(p, 2.5))).toBe(Math.round(beatTime(p, 2.5)));
    expect(eighthLine(p, beatTime(p, 12.66))).toBe(Math.round(beatTime(p, 12.66)));
    // Between the two halves it moves without a step.
    expect(swingCurve(p, beatTime(p, 8))).toBeCloseTo(0.58, 9);
  });

  it("passes through every swing node, held beyond the first and last", () => {
    // One node sets the whole straight curve to it, as an automation lane's only point does.
    const one = ok(setSwingNode(base, null, 300_000, 0.6));
    expect(swingCurve(one, 10)).toBeCloseTo(0.6, 9);
    expect(swingAt(one, 30)).toBeCloseTo(0.6, 9);
    const two = ok(setSwingNode(one, null, 600_000, 0.7));
    expect(swingCurve(two, 300_000)).toBeCloseTo(0.6, 9);
    expect(swingCurve(two, 600_000)).toBeCloseTo(0.7, 9);
    expect(swingCurve(two, 450_000)).toBeGreaterThan(0.6);
    expect(swingCurve(two, 450_000)).toBeLessThan(0.7);
    expect(swingCurve(two, 2_000_000)).toBeCloseTo(0.7, 9);
    // On the found swing a node bends the curve through it and keeps its shape elsewhere.
    const bent = ok(setSwingNode(p, null, Math.round(beatTime(p, 12.5)), 0.7));
    expect(swingCurve(bent, Math.round(beatTime(p, 12.5)))).toBeCloseTo(0.7, 9);
    expect(swingAt(bent, 2)).toBeCloseTo(0.54, 9);
    // Moved and taken away.
    expect(ok(setSwingNode(two, 1, 700_000, 0.65)).grid.swingNodes).toEqual([{ at: 300_000, swing: 0.6 }, { at: 700_000, swing: 0.65 }]);
    expect(ok(removeSwingNode(ok(removeSwingNode(two, 0)), 0)).grid.swingNodes).toBeUndefined();
    expect(why(setSwingNode(two, null, 300_100, 0.6))).toMatch(/at least 20 ms apart/);
    expect(why(setSwingNode(two, null, 900_000, 0.8))).toMatch(/50 % \(straight\) to 75 %/);
  });
});

describe("melody lanes", () => {
  it("are added, labelled, filled from a MIDI file's seconds and taken away, each one step", () => {
    const a = addMelodyLane(base);
    expect(a.ok && a.id).toBe("ml1");
    let p = ok(a);
    expect(p.melodies).toEqual([{ id: "ml1", name: "Melody 1", notes: [] }]);
    p = ok(renameMelodyLane(p, "ml1", "Lead vocal"));
    const notes = melodyFromMidi([{ on: 0, off: 0.5, key: 64 }, { on: 0.5, off: 1.25, key: 67 }], RATE, 230_400);
    expect(notes).toEqual([{ key: 64, start: 230_400, length: 24_000 }, { key: 67, start: 254_400, length: 36_000 }]);
    p = ok(setMelodyNotes(p, "ml1", notes));
    expect(p.melodies![0]!.notes).toHaveLength(2);
    expect(ok(addMelodyLane(p)).melodies!.map((m) => m.name)).toEqual(["Lead vocal", "Melody 2"]);
    expect(why(renameMelodyLane(p, "ml1", "  "))).toBe("A melody lane needs a label.");
    expect(ok(removeMelodyLane(p, "ml1")).melodies).toEqual([]);
  });
});

describe("the project file", () => {
  it("opens a format 37 project with its grid reading as before", () => {
    const old = { ...JSON.parse(JSON.stringify(createProject(RATE))), format: 37 };
    const r = parseProject(old);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.migrated).toEqual([37, 38, 39, 40, 41, 42, 43, 44]);
    expect(r.value.grid).toEqual(STRAIGHT_GRID);
    expect(beatTime(r.value, 10)).toBe(10 * BEAT);
  });

  it("keeps nodes, time signatures, keys, the swing curve and melody lanes, and refuses them out of order", () => {
    let p = ok(addTrack(base, "Drums"));
    p = ok(setTempoNode(p, 0, 240_000));
    p = ok(setTempoNode(p, 2.5, 312_000));
    p = ok(setMeterFrom(p, 5, 7, 8));
    p = ok(setKeyFrom(ok(setKeyFrom(p, 0, "E♭ major")), 480_000, null));
    p = ok(setSwingNode(p, null, 300_000, 0.62));
    p = { ...p, grid: { ...p.grid, swings: [0.5, 0.52, 0.6] } };
    const lane = addMelodyLane(p, "Lead");
    p = ok(setMelodyNotes(ok(lane), lane.ok ? lane.id! : "", [{ key: 60, start: 1_000, length: 2_000 }]));
    const text = JSON.stringify(projectFile("Song", 1, "", 0, p));
    const r = parseProjectFile(text);
    expect(r.ok && r.value.project).toEqual(p);
    const bad = (grid: object) => parseProject(JSON.parse(JSON.stringify({ ...p, grid: { ...p.grid, ...grid } }))).ok;
    expect(bad({ nodes: [{ pos: 3, at: 5 }, { pos: 1, at: 9 }] })).toBe(false);
    expect(bad({ meters: [{ bar: 1, beats: 3, unit: 4 }] })).toBe(false);
    expect(bad({ keys: [{ at: 10, key: "Q major" }] })).toBe(false);
    expect(bad({ swingNodes: [{ at: 10, swing: 0.9 }] })).toBe(false);
  });
});

describe("a ripple cut", () => {
  it("moves key changes, swing nodes, chords and melody notes with the audio", () => {
    let p = ok(addTrack(base, "Drums"));
    p = ok(setKeyFrom(ok(setKeyFrom(p, 0, "A minor")), 400_000, "C major"));
    p = ok(setSwingNode(p, null, 400_000, 0.6));
    p = ok(typeChords(p, 400_000, "F"));
    const lane = addMelodyLane(p);
    p = ok(setMelodyNotes(ok(lane), lane.ok ? lane.id! : "", [{ key: 60, start: 400_000, length: 1_000 }]));
    // Cut beats 4 to 8 (115 200 to 230 400): everything after moves up by 115 200.
    const r = rippleCut(p, 4 * BEAT, 8 * BEAT);
    const q = ok(r);
    expect(q.grid.keys).toEqual([{ at: 400_000 - 115_200, key: "C major" }]);
    expect(q.grid.swingNodes).toEqual([{ at: 400_000 - 115_200, swing: 0.6 }]);
    expect(q.chords![0]!.start).toBe(p.chords![0]!.start - 115_200);
    expect(q.melodies![0]!.notes[0]!.start).toBe(400_000 - 115_200);
  });
});

describe("melody notes moved by the Pitch guide's keys (owner's notes, 2026-12-19)", () => {
  const R = 48_000;
  it("carries pitch between key and fine pitch, stops at a note that stays, and keeps or drops glides", async () => {
    const { moveMelodyNotes, melodyNoteName, newGlide } = await import("./musical.ts");
    const a = { key: 60, start: 0, length: 24_000 };
    const b = { key: 62, start: 26_400, length: 24_000 };
    const notes: import("./model.ts").MelodyNote[] = [{ ...a, glide: newGlide(a, b, R) }, b];
    // 10 cents at a time: 60 +40¢, then over the middle to C♯4 −50¢ … C♯4 −40¢.
    let r = moveMelodyNotes(notes, [0], 40, 0, R);
    if ("why" in r) throw new Error(r.why);
    expect(melodyNoteName(r.notes[0]!)).toBe("C4 +40¢");
    r = moveMelodyNotes(r.notes, [0], 20, 0, R);
    if ("why" in r) throw new Error(r.why);
    expect(r.notes[0]).toMatchObject({ key: 61, fine: -40 });
    expect(melodyNoteName(r.notes[0]!)).toBe("C♯4 −40¢");
    // Still 1.4 semitones from D: the glide stays.
    expect(r.notes[0]!.glide).toBeDefined();
    // Up to D −20¢: the two are less than half a semitone apart, so the glide goes.
    r = moveMelodyNotes(r.notes, [0], 120, 0, R);
    if ("why" in r) throw new Error(r.why);
    expect(r.notes[0]!.glide).toBeUndefined();
    // In time, the first note stops at the second.
    const t = moveMelodyNotes(notes, [0], 0, 10_000, R);
    if ("why" in t) throw new Error(t.why);
    expect(t.notes[0]!.start).toBe(2_400);
    const no = moveMelodyNotes(t.notes, [0], 0, 100, R);
    expect("why" in no && no.why).toBe("The next note is in the way.");
    // Both together move freely.
    const both = moveMelodyNotes(notes, [0, 1], 0, 4_800, R);
    if ("why" in both) throw new Error(both.why);
    expect(both.notes.map((n) => n.start)).toEqual([4_800, 31_200]);
    expect(both.notes[0]!.glide).toEqual(notes[0]!.glide);
  });
});
