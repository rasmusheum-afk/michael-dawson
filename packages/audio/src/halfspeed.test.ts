import { describe, expect, it } from "vitest";
import { halfSpeed } from "./halfspeed.ts";

const RATE = 48_000;
const tone = (hz: number) => (from: number, n: number) => {
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    out[i * 2] = Math.sin((2 * Math.PI * hz * (from + i)) / RATE);
    out[i * 2 + 1] = -out[i * 2]!;
  }
  return out;
};

describe("half-speed playback (owner's notes, 2026-12-21)", () => {
  it("plays a tone twice as long and an octave lower, on both sides", () => {
    const play = halfSpeed(tone(1_000));
    const got = play(0, 4_800);
    // Past the first frames, where the silence before the start is still inside the filter.
    for (let i = 200; i < 4_800; i++) {
      const want = Math.sin((2 * Math.PI * 500 * i) / RATE);
      expect(Math.abs(got[i * 2]! - want)).toBeLessThan(2e-3);
      expect(got[i * 2 + 1]).toBeCloseTo(-got[i * 2]!, 6);
    }
  });
  it("gives the same samples whatever sizes it is read in, odd ones included", () => {
    const whole = halfSpeed(tone(3_000))(0, 6_615);
    const parts = halfSpeed(tone(3_000));
    const joined: number[] = [];
    for (let at = 0; at < 6_615; at += 2_205) joined.push(...parts(at, 2_205));
    expect(joined).toEqual([...whole]);
  });
});
