// The Pitch guide window's arithmetic (the owner's Pitch guide, 2026-12-20): links that can take
// a glide, Match melody to audio, the panel's lines and the melody bank's round trip.
import { describe, expect, it } from "vitest";
import type { MelodyNote } from "@md/project";
import { alignMelody, linksOf, loudText, matchVerdict, refAt, speedText, vibText } from "./pitchRoll.ts";
import { bankFileText, cleanMelody, fromBank, readBankFile, toBank } from "./melodyBank.ts";

const R = 48_000;
const line: MelodyNote[] = [
  { key: 57, start: 24_000, length: 38_400 },
  { key: 60, start: 76_800, length: 38_400, fine: -20 },
  { key: 60, start: 120_000, length: 24_000 },
];

describe("the Pitch guide's roll", () => {
  it("offers a + only between neighbours close in time and half a semitone apart", () => {
    // A3 → C4 −20¢ (0.3 s apart, 280 ¢): yes; C4 −20¢ → C4 (20 ¢): no.
    expect(linksOf(line, R)).toEqual([{ a: 0, b: 1 }]);
    expect(linksOf([{ ...line[0]!, glide: { offset: -6000, length: 4800, x1: 0.45, y1: 0, x2: 0.55, y2: 1 } }, line[1]!], R)).toEqual([]);
  });

  it("reads the melody's pitch, a glide winning over the note under it", () => {
    expect(refAt(line, 30_000)).toBe(57);
    expect(refAt(line, 70_000)).toBeNaN();
    expect(refAt(line, 80_000)).toBeCloseTo(59.8, 6);
    const g: MelodyNote[] = [{ ...line[0]!, glide: { offset: -4_800, length: 9_600, x1: 0.45, y1: 0, x2: 0.55, y2: 1 } }, line[1]!];
    expect(refAt(g, 76_800)).toBeCloseTo((57 + 59.8) / 2, 1);
  });

  it("matches a melody sung 0.25 s later, and leaves one already in place", () => {
    const hop = 480;
    const n = 400;
    const sung = new Float64Array(n).fill(NaN);
    const weight = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const s = i * hop - 12_000; // the voice sings the line 0.25 s late
      const m = refAt(line, s);
      if (!Number.isNaN(m)) {
        sung[i] = m * 100 + 8;
        weight[i] = 1;
      }
    }
    const al = alignMelody(line, { origin: 0, hop, sung, weight }, R, 4 * R);
    expect(al).not.toBeNull();
    expect(Math.abs(al!.offset - 12_000)).toBeLessThanOrEqual(240);
    const v = matchVerdict(al, R, false);
    expect(v.said).toMatch(/^Moved 0\.2[45] s later to match the audio\.$/);
    const same = alignMelody(line, { origin: -12_000, hop, sung, weight }, R, 4 * R);
    expect(matchVerdict(same, R, false)).toEqual({ offset: 0, said: "It already lines up with the audio." });
    expect(matchVerdict(null, R, false).said).toBe("The audio has too little clear pitch to match against.");
    // The render gives no weight where it had no melody to read against: a melody moved 1 s
    // away still finds the voice, since a voiced reading there counts fully.
    const far = line.map((x) => ({ ...x, start: x.start + R }));
    const w0 = new Float64Array(n);
    const ref = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const r = refAt(far, i * hop - 12_000);
      ref[i] = r;
      w0[i] = Number.isNaN(r) || Number.isNaN(sung[i]!) ? 0 : 1;
    }
    const back = alignMelody(far, { origin: 0, hop, sung, weight: w0, reference: ref }, R, 4 * R);
    expect(Math.abs(back!.offset - (12_000 - R))).toBeLessThanOrEqual(240);
  });

  it("says the panel's lines in the guide's words", () => {
    expect(speedText(0.7)).toMatch(/^100 ¢ off: ~\d+ ms$/);
    expect(vibText(0.7)).toBe("Vibrato is left as sung. Past 70% speed it is pulled toward the note.");
    expect(vibText(1)).toBe("Vibrato kept at about 18%. Lower the speed to keep all of it.");
    expect(loudText(1, 0, 100)).toBe("A voice 50 ¢ off gets 24 dB quieter. At 75 ¢ off, 41 dB.");
  });
});

describe("the melody bank", () => {
  it("keeps notes, fine pitch and glides from the clip's start, in the guide's file format", () => {
    const from = 12_000;
    const ns: MelodyNote[] = [{ ...line[0]!, glide: { offset: -4_800, length: 9_600, x1: 0.4, y1: 0.1, x2: 0.6, y2: 0.9 } }, line[1]!];
    const b = toBank(ns, R, from);
    expect(b.notes).toEqual([{ id: 1, t: 0.25, d: 0.8, m: 57, f: 0 }, { id: 2, t: 1.35, d: 0.8, m: 60, f: -20 }]);
    expect(b.glides).toEqual([{ a: 1, b: 2, t0: 1.25, t1: 1.45, c: [0.4, 0.1, 0.6, 0.9] }]);
    const text = bankFileText([{ id: "x", name: "Verse", created: 1, updated: 2, audio: "Voice", ...b }]);
    expect(JSON.parse(text)).toMatchObject({ format: "pitch-guide-melody-bank", version: 1 });
    const back = readBankFile(text)[0]!;
    expect(back.name).toBe("Verse");
    expect(fromBank(back, R, from)).toEqual(ns);
    // Under another clip, at its start.
    expect(fromBank(back, R, 96_000)[0]!.start).toBe(96_000 + 12_000);
    expect(() => readBankFile("{}")).toThrow("That file is not a melody bank.");
  });

  it("checks what it reads: overlaps shortened, bad glides dropped", () => {
    const m = cleanMelody({ notes: [{ id: 1, t: 0, d: 2, m: 60 }, { id: 2, t: 1, d: 1, m: 200, f: 99 }], glides: [{ a: 1, b: 3, t0: 0.5, t1: 1 }] });
    expect(m).toEqual({ notes: [{ id: 1, t: 0, d: 1, m: 60, f: 0 }, { id: 2, t: 1, d: 1, m: 127, f: 50 }], glides: [] });
    expect(cleanMelody({ notes: [] })).toBeNull();
  });
});
