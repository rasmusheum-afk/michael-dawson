import { describe, expect, it } from "vitest";
import { fadeTail, Ring } from "./player.worklet.js";

describe("the worklet's ring buffer", () => {
  for (const mode of ["shared", "transfer"] as const) {
    const make = (cap: number) => {
      const bytes = Ring.bytes(cap);
      return new Ring(mode === "shared" ? new SharedArrayBuffer(bytes) : new ArrayBuffer(bytes), cap);
    };

    it(`passes samples through in order across the wrap (${mode})`, () => {
      const r = make(300);
      const got: number[] = [];
      let next = 0;
      const block = new Float32Array(128);
      for (let round = 0; round < 20; round++) {
        const chunk = Float32Array.from({ length: 100 }, () => next++);
        expect(r.write(chunk)).toBe(100);
        while (r.available() >= 128) {
          r.readInto(block);
          got.push(...block);
        }
      }
      expect(got).toEqual(Array.from({ length: got.length }, (_, i) => i));
      expect(r.underruns).toBe(0);
    });

    it(`counts an underrun only before the end (${mode})`, () => {
      const r = make(256);
      r.write(new Float32Array(100).fill(0.5));
      const block = new Float32Array(128);
      r.readInto(block);
      expect(r.underruns).toBe(1);
      expect(block[99]).toBe(0.5);
      expect(block[100]).toBe(0);
      r.end();
      r.readInto(block);
      expect(r.underruns).toBe(1);
    });

    it(`never overwrites unread samples (${mode})`, () => {
      const r = make(64);
      expect(r.write(new Float32Array(100))).toBe(63);
      expect(r.free()).toBe(0);
    });

    it(`resets on the consumer side so a new play starts clean (${mode})`, () => {
      const r = make(256);
      r.write(new Float32Array(50).fill(1));
      r.end();
      r.reset();
      expect(r.available()).toBe(0);
      expect(r.ended).toBe(false);
      r.readInto(new Float32Array(128));
      expect(r.underruns).toBe(1);
    });
  }

  it("fades a short block's tail to silence", () => {
    const out = new Float32Array(128).fill(1);
    fadeTail(out, 100, 10);
    expect(out[89]).toBe(1);
    expect(out[90]).toBeCloseTo(0.9);
    expect(out[99]).toBe(0);
  });
});
