import { describe, expect, it } from "vitest";
import { bandDb, dbAt, posOf } from "./taper.ts";

describe("the fader taper", () => {
  it("puts 0 dB four-fifths up and round-trips", () => {
    expect(posOf(0)).toBeCloseTo(0.8, 10);
    for (const db of [-60, -24, -6, -1.5, 0, 3, 6]) expect(dbAt(posOf(db))).toBeCloseTo(db, 9);
  });

  it("draws a peaking band with its gain at the centre", () => {
    expect(bandDb({ kind: "peaking", freq: 1000, q: 1, gainDb: 6 }, 1000, 48_000)).toBeCloseTo(6, 6);
  });
});
