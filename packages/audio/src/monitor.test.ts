import { describe, expect, it } from "vitest";
import { ROOMS, roomImpulse, SPEAKER_BANDS } from "./monitor.ts";

// The listening setups (owner's list and monitoring notes, 2026-12-19).
describe("listening setups", () => {
  it("builds each room the same way every time, unit energy, decaying by its RT60", () => {
    for (const room of Object.values(ROOMS)) {
      const a = roomImpulse(room, 48_000);
      const b = roomImpulse(room, 48_000);
      expect(a[0]).toEqual(b[0]);
      expect(a[0]).not.toEqual(a[1]);
      let e = 0;
      for (const v of a[0]!) e += v * v;
      expect(e).toBeCloseTo(1, 5);
      // Energy in the first and the last tenth: the tail is far quieter.
      const n = a[0]!.length;
      const part = (from: number, to: number) => {
        let s = 0;
        for (let i = from; i < to; i++) s += a[0]![i]! ** 2;
        return s;
      };
      expect(part(Math.floor(n * 0.9), n)).toBeLessThan(part(0, Math.floor(n * 0.1)) / 100);
    }
    expect(ROOMS.bedroom.rt60).toBeLessThan(ROOMS.kitchen.rt60);
    expect(ROOMS.kitchen.rt60).toBeLessThan(ROOMS.stairwell.rt60);
  });

  it("gives the speakers the notes' corners: the NS10 −3 dB at 70 Hz, the Cube from 90 Hz to 17 kHz", () => {
    expect(SPEAKER_BANDS.ns10[0]).toMatchObject({ type: "highpass", f: 70 });
    expect(SPEAKER_BANDS.cubes.filter((b) => b.type === "highpass").every((b) => b.f === 90)).toBe(true);
    expect(SPEAKER_BANDS.cubes.some((b) => b.type === "lowpass" && b.f === 17_000)).toBe(true);
  });
});
