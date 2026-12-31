import { describe, expect, it } from "vitest";
import { COST, quality, usualOf, type Sound } from "./quality.ts";

/** Levels as measured on real recordings (docs/king-ledley/spec.md). */
const CLEAN: Sound = { clip: 0, mid: -60, air: -65, top: -60, veiled: false, wall: null, under: null, crest: 13, breaks: 0 };
const file = (sound: Partial<Sound> = {}, more: { level?: number; floor?: number | null } = {}) => ({ level: -20, floor: -77, ...more, sound: { ...CLEAN, ...sound } });
const part = (...bad: ReturnType<typeof file>[]) => usualOf([...Array.from({ length: 8 }, (_, i) => file({ mid: -60 + (i % 3), air: -65 + (i % 4), top: -60 + (i % 4) })), ...bad]);
const score = (f: ReturnType<typeof file>, u = part(f)) => quality(f, u).audio;
const worst = (f: ReturnType<typeof file>, u = part(f)) => quality(f, u).faults[0]?.fault;

describe("the audio score", () => {
  it("only takes off: loud, bright and dense earn nothing", () => {
    expect(score(file())).toBe(1);
    expect(score(file({}, { level: -6, floor: -63 }))).toBe(1);
    expect(score(file({ crest: 17, air: -61, top: -56 }))).toBe(1);
  });

  it("puts a quiet clean take over a loud crunchy one", () => {
    const [quiet, loud] = [file({}, { level: -41, floor: -96 }), file({ clip: 0.4, mid: -45, air: -46, top: -40, crest: 7 }, { level: -9, floor: -66 })];
    expect(score(quiet)).toBeGreaterThan(0.95);
    expect(score(loud)).toBeLessThan(0.15);
    expect(worst(loud)).toBe("clip");
  });

  it("falls far for one bad fault, and hardly for a drop-out", () => {
    expect(score(file({ clip: 0.5 }))).toBeLessThan(0.15);
    expect(score(file({ wall: 11_000, under: -50 }))).toBeLessThan(0.3);
    expect(score(file({}, { level: -20, floor: -45 }))).toBeLessThan(0.35);
    expect(score(file({ mid: -36, air: -36, top: -36 }))).toBeLessThan(0.2);
    expect(score(file({ breaks: 200 }))).toBeCloseTo(1 - COST.breaks, 2);
    // Two faults: the second takes its share of what the first left.
    const two = quality(file({ clip: 0.1, breaks: 200 }), part());
    expect(two.audio).toBeCloseTo((1 - two.faults[0]!.cost) * 0.75, 6);
  });

  it("tells a hard cut-off by where it is and whether there is anything under it", () => {
    const at = (wall: number, under = -50) => score(file({ wall, under }));
    expect(at(20_300)).toBe(1);
    expect(at(19_000)).toBeGreaterThan(0.8);
    expect(at(16_000)).toBeLessThan(0.62);
    expect(at(11_000)).toBeLessThan(at(16_000));
    expect(at(16_000, -95)).toBeGreaterThan(at(16_000));
    expect(quality(file({ wall: 16_040, under: -50 }), part()).faults[0]!.name).toBe("Cut off at 16.0 kHz");
  });

  it("leaves a distorted guitar alone, whose noise lies under the air", () => {
    // Measured on real guitars through a loudspeaker: 30 dB more from 5 to 9 kHz, 10 above.
    expect(score(file({ mid: -28, air: -57, top: -52 }))).toBeGreaterThan(0.95);
    expect(worst(file({ mid: -28, air: -38, top: -34 }))).toBe("fizz");
  });

  it("judges an instrument by its own kind", () => {
    // A violin's bow is as noisy as a fizzy piano.
    const violins = Array.from({ length: 8 }, (_, i) => file({ mid: -39, air: -42 + (i % 3), top: -31 + (i % 3) }));
    expect(quality(violins[2]!, usualOf(violins)).audio).toBe(1);
    expect(score(file({ mid: -39, air: -40, top: -29 }))).toBeLessThan(0.5);
    // Alone, it is not said to be fizzy, while what no instrument has still is.
    expect(quality(violins[0]!, usualOf(violins.slice(0, 1))).audio).toBe(1);
    expect(quality(file({ air: -24, top: -20 }), usualOf([])).faults[0]!.fault).toBe("fizz");
  });

  it("still finds fizz where most recordings have it", () => {
    const bad = Array.from({ length: 30 }, () => file({ mid: -36, air: -36, top: -36 }));
    expect(score(bad[0]!, part(...bad))).toBeLessThan(0.75);
    // A few dull recordings, or some that end at 8 kHz, do not make fizz of a singer's breath.
    const breathy = Array.from({ length: 30 }, (_, i) => file({ mid: -44, air: -50 + (i % 10), top: -46 + (i % 10) }));
    const dull = Array.from({ length: 6 }, (_, i) => file({ mid: -66, air: i % 2 ? -66 : -90, top: -62, wall: i % 2 ? null : 8_000 }));
    const usual = usualOf([...breathy, ...dull]);
    for (const b of breathy) expect(quality(b, usual).audio).toBeGreaterThan(0.95);
  });

  it("takes noise once: hidden highs and rests that never come say nothing more", () => {
    const hiss = file({ mid: -36, air: -36, top: -36, veiled: true }, { floor: -48 });
    expect(quality(hiss, part()).faults.map((f) => f.fault)).toEqual(["noise"]);
    const [never, usual] = [file({}, { floor: null }), usualOf(Array.from({ length: 5 }, () => file({}, { floor: -56 })))];
    expect(quality(never, usual).audio).toBeCloseTo(quality(file({}, { floor: -56 }), usual).audio, 6);
    // Digital silence between the notes is no noise, and does not make a part's usual one lower.
    expect(quality(file({}, { floor: -200 }), usual).audio).toBe(1);
    expect(usualOf([file({}, { floor: -200 }), file({}, { floor: -56 })]).quiet).toBe(36);
  });
});
