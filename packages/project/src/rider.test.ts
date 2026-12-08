import { describe, expect, it } from "vitest";
import { addModule, addTrack, createProject, findStrip, samples, type Project, type RiderModule } from "./index.ts";
import { acceptEvent, dismissEvent, restorePin, rideCurve, rideStats, setEventDepth, setRider, type RideEvent } from "./rider.ts";

function withRider(): { p: Project; strip: string; m: RiderModule } {
  let p = createProject(48_000);
  const t = addTrack(p, "Lead");
  if (!t.ok) throw new Error(t.reason);
  p = t.project;
  const strip = p.tracks[0]!.id;
  const r = addModule(p, strip, "rider");
  if (!r.ok) throw new Error(r.reason);
  p = r.project;
  const m = findStrip(p, strip)!.strip.modules[0] as RiderModule;
  return { p, strip, m };
}

import { laneDbAt } from "./lanes.ts";

const at = (pts: readonly { at: number; db: number }[], t: number) => laneDbAt(pts as never, t) ?? 0;

const pop: RideEvent = { kind: "pop", lead: 1000, start: 1500, end: 2000, tail: 2500, depthDb: -4 };
const phrase: RideEvent = { kind: "phrase", lead: 0, start: 500, end: 8000, tail: 9000, depthDb: -2 };

describe("Smart-rider's ride", () => {
  it("adds the events' rides, scaled by Intensity and each detector's trim, held within Range", () => {
    const { m } = withRider();
    const c = rideCurve(m, [phrase, pop], 48_000);
    expect(at(c, 1500)).toBe(-6);
    expect(at(c, 9000)).toBe(0);
    const half = rideCurve({ ...m, intensity: 0.5 }, [phrase, pop], 48_000);
    expect(at(half, 1500)).toBe(-3);
    const noPops = rideCurve({ ...m, transients: { ...m.transients, trim: 0 } }, [phrase, pop], 48_000);
    expect(at(noPops, 1500)).toBe(-2);
    const limited = rideCurve({ ...m, intensity: 2, rangeDb: 5 }, [phrase, pop], 48_000);
    expect(at(limited, 1500)).toBe(-5);
  });

  it("a hand edit in a pinned region survives re-analysis and Intensity (p. 68)", () => {
    const { p, strip, m } = withRider();
    const e = setEventDepth(p, strip, m, [phrase, pop], pop, -9);
    expect(e.ok).toBe(true);
    if (!e.ok) return;
    const m2 = findStrip(e.project, strip)!.strip.modules[0] as RiderModule;
    expect(m2.pins).toHaveLength(1);
    const pinned = rideCurve(m2, [phrase, pop], 48_000).filter((q) => q.at >= 1000 && q.at <= 2500);
    // Re-analysis finds the pop differently and the phrase deeper; Intensity doubles: the pin stays.
    const again: RideEvent[] = [{ ...phrase, depthDb: -5 }, { ...pop, depthDb: -1, start: 1400 }];
    const louder = rideCurve({ ...m2, intensity: 2 }, again, 48_000).filter((q) => q.at >= 1000 && q.at <= 2500);
    expect(louder).toEqual(pinned);
    expect(at(pinned, 1500)).toBe(-11);
    // Outside the pin the new analysis plays.
    expect(at(rideCurve({ ...m2, intensity: 2 }, again, 48_000), 8000)).toBe(-10);
  });

  it("a pinned region joins the ride around it with a line, never a step", () => {
    const { p, strip, m } = withRider();
    const d = dismissEvent(p, strip, m, [phrase, pop], pop);
    if (!d.ok) throw new Error(d.reason);
    const md = findStrip(d.project, strip)!.strip.modules[0] as RiderModule;
    // Twice the Intensity outside; the pin keeps the −2 dB it was left at.
    const c = rideCurve({ ...md, intensity: 2 }, [phrase, pop], 48_000);
    const ramp = 960; // 20 ms at 48 kHz
    expect(at(c, 1000 - ramp)).toBeCloseTo(-0.32, 6); // the phrase gliding in, at twice the Intensity
    expect(at(c, 1000)).toBe(-2);
    // Over the join the gain moves in a line, never a step.
    for (let t = 1000 - ramp; t < 1000; t += 10) expect(Math.abs(at(c, t + 10) - at(c, t))).toBeLessThan(0.03);
  });

  it("Enter pins a ride as it is, Delete pins it flat, ⌥-click gives it back; each is one step", () => {
    const { p, strip, m } = withRider();
    const a = acceptEvent(p, strip, m, [pop], pop);
    expect(a.ok && (findStrip(a.project, strip)!.strip.modules[0] as RiderModule).pins[0]!.points.some((q) => q.db === -4)).toBe(true);
    const d = dismissEvent(p, strip, m, [pop], pop);
    if (!d.ok) throw new Error(d.reason);
    const md = findStrip(d.project, strip)!.strip.modules[0] as RiderModule;
    expect(rideCurve(md, [pop], 48_000).every((q) => q.db === 0)).toBe(true);
    expect(dismissEvent(d.project, strip, md, [pop], pop).ok).toBe(false);
    const back = restorePin(d.project, strip, m.id, 1500);
    if (!back.ok) throw new Error(back.reason);
    expect((findStrip(back.project, strip)!.strip.modules[0] as RiderModule).pins).toHaveLength(0);
    expect(restorePin(back.project, strip, m.id, 1500).ok).toBe(false);
  });

  it("refuses settings out of range and an edit that changes nothing", () => {
    const { p, strip, m } = withRider();
    expect(setRider(p, strip, m.id, { intensity: 2.5 }).ok).toBe(false);
    expect(setRider(p, strip, m.id, { rangeDb: 0 }).ok).toBe(false);
    expect(setRider(p, strip, m.id, { intensity: 1 }).ok).toBe(false);
    expect(setRider(p, strip, m.id, { intensity: 1.5 }).ok).toBe(true);
  });

  it("reports how much of the time it rides, the deepest cut and the largest lift", () => {
    const s = rideStats([{ at: samples(0), db: 0 }, { at: samples(100), db: -3 }, { at: samples(200), db: 0 }, { at: samples(1000), db: 0 }], 1000);
    expect(s).toEqual({ share: 0.2, cut: -3, lift: 0 });
  });
});
