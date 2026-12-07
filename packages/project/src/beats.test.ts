import { describe, expect, it } from "vitest";
import { beatList, moveBeat, BEAT_FOLLOW_SPREAD } from "./beats.ts";
import { createProject, type Edit, type Project } from "./model.ts";

const R = 48_000;
const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};

describe("moving a beat by hand (p. 25)", () => {
  it("a plain drag moves the line and lets its neighbours follow by a Gaussian of 2.2 beats", () => {
    const p = createProject(R);
    const before = beatList(p);
    const q = ok(moveBeat(p, 10, before[10]! + 2400));
    const b = q.grid.beats!;
    expect(b[10]).toBe(before[10]! + 2400);
    for (const j of [8, 9, 11, 12]) {
      const z = (j - 10) / BEAT_FOLLOW_SPREAD;
      expect(b[j]! - before[j]!).toBe(Math.round(2400 * Math.exp(-0.5 * z * z)));
    }
    expect(b[0]).toBe(before[0]);
    expect(b[30]).toBe(before[30]);
    expect(q.grid.pins).toEqual([10]);
  });

  it("⇧ moves every later line; ⌥ moves only that line", () => {
    const p = createProject(R);
    const before = beatList(p);
    const later = ok(moveBeat(p, 5, before[5]! - 1000, "later")).grid.beats!;
    expect(later.slice(0, 5)).toEqual(before.slice(0, 5));
    expect(later.slice(5, 20).every((t, k) => t === before[5 + k]! - 1000)).toBe(true);
    const only = ok(moveBeat(p, 5, before[5]! + 1000, "only")).grid.beats!;
    expect(only.filter((t, k) => t !== before[k]).length).toBe(1);
  });

  it("pins hold still, and lines stay at least 120 ms apart", () => {
    const p = createProject(R);
    const before = beatList(p);
    const q = ok(moveBeat(p, 10, before[10]! + 3000, "only"));
    // Beat 11 follows a plain drag of beat 12, beat 10 (pinned) does not.
    const r = ok(moveBeat(q, 12, before[12]! - 6000)).grid.beats!;
    expect(r[10]).toBe(q.grid.beats![10]);
    // Pulled far past its neighbour, a beat stops 120 ms short of it.
    const s = ok(moveBeat(p, 3, before[2]!, "only")).grid.beats!;
    expect(s[3]! - s[2]!).toBeGreaterThanOrEqual(0.12 * R);
    expect(s[3]! - s[2]!).toBeLessThan(0.12 * R + 10);
  });

  it("a move that cannot go anywhere is refused and changes nothing", () => {
    const p = createProject(R);
    const before = beatList(p);
    const q = ok(moveBeat(p, 4, before[3]! + 0.12 * R, "only"));
    const e = moveBeat(q, 4, before[3]!, "only");
    expect(e.ok).toBe(false);
    expect(!e.ok && e.reason).toMatch(/120 ms apart/);
  });
});
