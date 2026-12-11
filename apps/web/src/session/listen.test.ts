// The EQ window's Listen plays what the Graph EQ artifact's deriveBuf plays (reference/demos/
// graph-eq.html): Mid and Mono (L + R) / 2, Side (L − R) / 2, Left or Right alone, on both speakers,
// and a change crossfades over one block, so it never clicks.
import { describe, expect, it } from "vitest";
import { deltaAdds, deltaOf, listenTo, type ListenMode } from "./listen.ts";

const block = (frames: readonly (readonly [number, number])[]) => Float32Array.from(frames.flat());

describe("the EQ window's Listen", () => {
  it("plays each image as the artifact does", () => {
    const cases: readonly [ListenMode, number, number][] = [
      ["out", 0.5, -0.25],
      ["mid", 0.125, 0.125],
      ["mono", 0.125, 0.125],
      ["side", 0.375, 0.375],
      ["left", 0.5, 0.5],
      ["right", -0.25, -0.25],
    ];
    for (const [mode, l, r] of cases) {
      const b = block([[0.5, -0.25]]);
      listenTo(b, 1, mode, mode);
      expect([b[0], b[1]], mode).toEqual([l, r]);
    }
  });

  it("crossfades a change over the block, ending exactly on the new image", () => {
    const n = 128;
    const b = block(Array.from({ length: n }, () => [0.5, -0.25] as const));
    listenTo(b, n, "out", "side");
    // The first frame is still almost the output; the last is the Side.
    expect(b[0]).toBeCloseTo(0.5 + (0.375 - 0.5) / n, 6);
    expect(b[1]).toBeCloseTo(-0.25 + (0.375 + 0.25) / n, 6);
    expect(b[(n - 1) * 2]).toBeCloseTo(0.375, 6);
    expect(b[(n - 1) * 2 + 1]).toBeCloseTo(0.375, 6);
    // Every step is small: no click.
    for (let i = 1; i < n; i++) expect(Math.abs(b[i * 2]! - b[(i - 1) * 2]!)).toBeLessThan(0.01);
  });
});

describe("Delta", () => {
  const proc = { l: [0.5, -0.2], r: [0.25, 0.1] };
  const orig = { l: [0.4, -0.5], r: [0.25, 0.3] };
  it("plays what Saturation adds, the processed sound minus the original (the Saturator demo's)", () => {
    expect(deltaAdds("sat")).toBe(true);
    const d = deltaOf(proc, orig, 2, true);
    expect([...d].map((x) => Math.round(x * 1e6) / 1e6)).toEqual([0.1, 0, 0.3, -0.2]);
  });
  it("plays what every other module takes out, the original minus the processed sound", () => {
    for (const kind of ["comp", "eq", "rider", "noise", "pitch", undefined]) expect(deltaAdds(kind)).toBe(false);
    const d = deltaOf(proc, orig, 2, false);
    expect([...d].map((x) => Math.round(x * 1e6) / 1e6)).toEqual([-0.1, 0, -0.3, 0.2]);
  });
});
