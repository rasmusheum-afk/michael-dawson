import { describe, expect, it } from "vitest";
import { makeClick, measureRoundTrip } from "./calibrate.ts";

function loopback(sent: Float32Array, delay: number, gain: number, noise: number): Float32Array {
  const out = new Float32Array(sent.length + delay);
  let seed = 7;
  for (let i = 0; i < out.length; i++) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    out[i] = (seed / 2147483648 - 0.5) * noise;
  }
  for (let i = 0; i < sent.length; i++) out[i + delay]! += sent[i]! * gain;
  return out;
}

describe("loopback calibration", () => {
  for (const delay of [0, 137, 480, 2_205]) {
    it(`measures a ${delay}-sample round trip exactly through noise`, () => {
      const r = measureRoundTrip(1_000, loopback(makeClick(8_000, 1_000), delay, 0.4, 0.02));
      expect(r).toEqual({ ok: true, roundTrip: delay });
    });
  }

  it("says what to do when nothing comes back", () => {
    const r = measureRoundTrip(1_000, loopback(makeClick(8_000, 1_000), 100, 0, 0.01));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/Connect the interface's output to the chosen input.*Output line names the interface/);
  });
});
