// The channel EQ's revision from the design chat (pp. 109–110, owner): complementary pairs,
// dynamic points and the Sweep, as project state.
import { describe, expect, it } from "vitest";
import { addChannel, addModule, commitSweep, createProject, parseProject, qOfOctaves, setEqBands, sweepPoint, withSweep, type Edit, type EqModule, type EqSweep, type Project } from "./index.ts";

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

function withEq() {
  const a = addChannel(createProject(48_000));
  const t = a.ok ? a.id! : "";
  const s = addModule(ok(a), t, "eq");
  return { p: ok(s), t, id: s.ok ? s.id! : "" };
}

const eq = (p: Project) => p.tracks[0]!.modules[0] as EqModule;

describe("Channel EQ pairs, dynamic points and the Sweep", () => {
  it("keeps a pair's place and a point's dynamics through a save, and an old point stays stereo", () => {
    const { p, t, id } = withEq();
    const q = ok(setEqBands(p, t, id, [
      { kind: "peaking", freq: 300, q: 1, gainDb: 3, on: true, place: "mid", dynamic: { dir: "louder", thresholdDb: -30, rangeDb: -5 } },
      { kind: "highpass", freq: 120, q: 0.71, gainDb: 0, on: true, place: "side" },
      { kind: "peaking", freq: 3_000, q: 2, gainDb: -2, on: true },
    ]));
    const back = parseProject(JSON.parse(JSON.stringify(q)));
    expect(back.ok).toBe(true);
    const bands = back.ok ? eq(back.value).bands : [];
    expect(bands[0]).toEqual(eq(q).bands[0]);
    expect(bands[1]!.place).toBe("side");
    expect(bands[2]!.place).toBeUndefined();
    expect(bands[2]!.dynamic).toBeUndefined();
  });

  it("refuses a dynamic cut and a range out of bounds, in words, changing nothing", () => {
    const { p, t, id } = withEq();
    const cut = setEqBands(p, t, id, [{ kind: "highpass", freq: 80, q: 0.71, gainDb: 0, on: true, dynamic: { dir: "louder", thresholdDb: -30, rangeDb: -3 } }]);
    expect(cut.ok).toBe(false);
    expect(!cut.ok && cut.reason).toMatch(/cut has no gain/);
    const far = setEqBands(p, t, id, [{ kind: "peaking", freq: 80, q: 1, gainDb: 0, on: true, dynamic: { dir: "louder", thresholdDb: -30, rangeDb: -30 } }]);
    expect(!far.ok && far.reason).toMatch(/range goes from/);
  });

  it("hears the sweep without keeping it, and makes it a static or dynamic cut of the width and depth heard", () => {
    const { p, t, id } = withEq();
    const s: EqSweep = { strip: t, module: id, freq: 2_500, widthOct: 0.15, depthDb: 9, mode: "difference" };
    const heard = withSweep(p, s);
    expect(eq(heard).bands).toHaveLength(1);
    expect(eq(heard).bands[0]!.gainDb).toBe(-9);
    expect(eq(heard).bands[0]!.q).toBeCloseTo(qOfOctaves(0.15), 9);
    expect(eq(p).bands).toHaveLength(0);
    // A bypassed EQ sweeps the original: the cut alone, switched in.
    const off = { ...p, tracks: p.tracks.map((x) => ({ ...x, modules: x.modules.map((m) => ({ ...m, bypass: true, ...(m.kind === "eq" ? { bands: [{ kind: "peaking" as const, freq: 100, q: 1, gainDb: 6, on: true }] } : {}) })) })) };
    expect(eq(withSweep(off, s)).bypass).toBe(false);
    expect(eq(withSweep(off, s)).bands).toHaveLength(1);
    const st = ok(commitSweep(p, s, "static"));
    expect(eq(st).bands[0]).toEqual(sweepPoint(s, "static"));
    expect(eq(st).bands[0]!.gainDb).toBe(-9);
    // The Graph EQ artifact's dynamic cut: RMS, 4 ms attack, 120 ms release, 3:1, a 6 dB knee,
    // at the threshold the window measured (−40 dB until it has one).
    const dy = ok(commitSweep(p, s, "dynamic"));
    expect(eq(dy).bands[0]!.dynamic).toEqual({ dir: "louder", thresholdDb: -40, rangeDb: -9, ratio: 3, kneeDb: 6, attackMs: 4, releaseMs: 120, detect: "rms" });
    expect(eq(ok(commitSweep(p, s, "dynamic", -27.5))).bands[0]!.dynamic?.thresholdDb).toBe(-27.5);
    expect(eq(dy).bands[0]!.gainDb).toBe(0);
  });
});
