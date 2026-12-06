import { describe, expect, it } from "vitest";
import { placeTake, takeName } from "./takes.ts";

describe("placing a recorded take", () => {
  it("places the take earlier by the measured round trip", () => {
    const t = placeTake(96_000, 48_000, 480, 48_000);
    expect(t.start).toBe(95_520);
    expect(t.sourceStart).toBe(0);
    expect(t.length).toBe(48_000);
    expect(t.synced).toBe(true);
  });

  it("gives a 5 ms fade at each end, rescaled per rate", () => {
    expect(placeTake(0, 48_000, 0, 48_000).fadeIn).toBe(240);
    expect(placeTake(0, 44_100, 0, 44_100).fadeOut).toBe(221);
  });

  it("trims the start instead of placing before time zero", () => {
    const t = placeTake(100, 1_000, 300, 48_000);
    expect(t.start).toBe(0);
    expect(t.sourceStart).toBe(200);
    expect(t.length).toBe(800);
  });

  it("keeps fades inside a very short take", () => {
    const t = placeTake(0, 100, 0, 48_000);
    expect(t.fadeIn + t.fadeOut).toBeLessThanOrEqual(100);
  });

  it("refuses fractional positions with a plain message", () => {
    expect(() => placeTake(1.5, 10, 0, 48_000)).toThrow(/whole number of samples/);
  });

  it("names takes as the draft does", () => {
    expect(takeName(3, 5, 2)).toBe("Take 3 (punch 5.2)");
  });
});
