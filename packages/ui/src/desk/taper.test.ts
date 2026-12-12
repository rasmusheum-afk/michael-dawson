import { describe, expect, it } from "vitest";
import { bandDb, dbAt, masterDbAt, masterPosOf, meterPos, posOf } from "./taper.ts";

describe("the fader taper", () => {
  it("puts 0 dB four-fifths up and round-trips", () => {
    expect(posOf(0)).toBeCloseTo(0.8, 10);
    for (const db of [-60, -24, -6, -1.5, 0, 3, 6]) expect(dbAt(posOf(db))).toBeCloseTo(db, 9);
  });

  it("gives the master the same taper to 0 dB and all of its +12 dB at the top", () => {
    for (const db of [-60, -24, -6, -1.5, 0]) expect(masterPosOf(db)).toBeCloseTo(posOf(db), 12);
    expect(masterPosOf(6)).toBeCloseTo(0.9, 12);
    expect(masterPosOf(12)).toBe(1);
    for (const db of [-48, 0, 3, 6, 9, 12]) expect(masterDbAt(masterPosOf(db))).toBeCloseTo(db, 9);
    expect(masterDbAt(1)).toBe(12);
    expect(dbAt(1)).toBe(6);
  });

  it("holds a meter at its scale's top", () => {
    expect(meterPos(0)).toBe(0);
    expect(meterPos(1)).toBeCloseTo(0.8, 12);
    expect(meterPos(10)).toBe(1);
    expect(meterPos(2, masterPosOf)).toBeCloseTo(masterPosOf(20 * Math.log10(2)), 12);
    expect(meterPos(10, masterPosOf)).toBe(1);
  });

  it("draws a peaking band with its gain at the centre", () => {
    expect(bandDb({ kind: "peaking", freq: 1000, q: 1, gainDb: 6 }, 1000, 48_000)).toBeCloseTo(6, 6);
  });
});
