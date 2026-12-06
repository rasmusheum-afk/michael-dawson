import { describe, expect, it } from "vitest";
import { piece, samples } from "./samples.ts";

describe("integer samples (engine rules 1 and 3)", () => {
  it("rejects fractional sample counts", () => {
    expect(() => samples(1.5)).toThrow(RangeError);
  });

  it("makes adjacent pieces touch exactly at 44.1 and 48 kHz", () => {
    for (const rate of [44_100, 48_000]) {
      const cuts = [0, 0.1234567, 0.5, 1.000001, 2.71828];
      for (let i = 0; i + 1 < cuts.length - 1; i++) {
        const a = piece(cuts[i]!, cuts[i + 1]!, rate);
        const b = piece(cuts[i + 1]!, cuts[i + 2]!, rate);
        expect(a.start + a.length).toBe(b.start);
      }
    }
  });
});
