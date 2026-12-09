import { describe, expect, it } from "vitest";
import { noteOf, peaksOf } from "./EqBody.tsx";

describe("the EQ Sweep's peaks (Graph EQ demo)", () => {
  it("finds a row that stands out from its third of an octave, and names its note", () => {
    const n = 240;
    const db = new Float32Array(n).fill(-60);
    const at = (f: number) => Math.floor((Math.log(f / 20) / Math.log(1000)) * n);
    db[at(2500)] = -45;
    db[at(440)] = -58; // 2 dB: not a resonance
    const p = peaksOf({ fmin: 20, fmax: 20_000, db });
    expect(p).toHaveLength(1);
    expect(p[0]!.freq).toBeGreaterThan(2400);
    expect(p[0]!.freq).toBeLessThan(2600);
    expect(p[0]!.db).toBeCloseTo(15, 0);
    expect(noteOf(2489)).toBe("D♯7");
    expect(noteOf(440)).toBe("A4");
  });
});
