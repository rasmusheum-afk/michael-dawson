import { describe, expect, it } from "vitest";
import { addModule, addTrack, createProject, findStrip, samples, type Project, type RiderModule } from "./index.ts";
import { acceptEvent, dismissEvent, LEVELER_NEW, pinnedDepth, restorePin, RIDER_BALANCE_DB, RIDER_TAIL_LIFT_DB, rideCurve, rideStats, rideSum, setEventDepth, setRider, shownEvents, type RideEvent } from "./rider.ts";

function withRider(): { p: Project; strip: string; m: RiderModule } {
  let p = createProject(48_000);
  const t = addTrack(p, "Lead");
  if (!t.ok) throw new Error(t.reason);
  p = t.project;
  const strip = p.tracks[0]!.id;
  const r = addModule(p, strip, "rider");
  if (!r.ok) throw new Error(r.reason);
  // As a Smart-rider from before revision 7 holds it (pops and clicks on, no Balance, no
  // Tail-lift), so these tests read the events' own depths.
  p = { ...r.project, tracks: r.project.tracks.map((tr) => ({ ...tr, modules: tr.modules.map((x) => (x.kind === "rider" ? (({ smart: _s, fit: _f, balanceDb: _b, tailLiftDb: _t, ...rest }) => ({ ...rest, transients: { ...rest.transients, on: true } }))(x) : x)) })) };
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

  it("a hand edit keeps the ride within Range: a depth that would take it past is refused with the depths that fit", () => {
    const { p, strip, m } = withRider();
    // The phrase rides −2 dB under the pop; Range ±6 dB leaves the pop's own ride −4 to +6 dB.
    const narrow = { ...m, rangeDb: 6 };
    const q = { ...p, tracks: p.tracks.map((t) => ({ ...t, modules: t.modules.map((x) => (x.id === m.id ? narrow : x)) })) };
    const bad = setEventDepth(q, strip, narrow, [phrase, pop], pop, -5);
    expect(bad.ok ? "" : bad.reason).toBe("With the rest of the ride here at −2.0 dB, this event's own ride goes from −4.0 to +6.0 dB (Range ±6 dB).");
    const ok = setEventDepth(q, strip, narrow, [phrase, pop], pop, -4);
    if (!ok.ok) throw new Error(ok.reason);
    const mp = findStrip(ok.project, strip)!.strip.modules[0] as RiderModule;
    const pinned = rideCurve(mp, [phrase, pop], 48_000);
    expect(at(pinned, 1500)).toBe(-6);
    expect(Math.min(...pinned.map((x) => x.db))).toBe(-6);
    // The window reads the depth back as it was given.
    expect(pinnedDepth(mp, pop, rideSum(mp, [phrase, pop]), pinned)).toBeCloseTo(-4, 9);
    // Also where the ride without the pin goes past Range: at ±5 dB the phrase and the pop add to
    // −6 dB, held at −5; a pop pinned at −3 dB reads back −3, not −4.
    const five = { ...m, rangeDb: 5 };
    const q5 = { ...p, tracks: p.tracks.map((t) => ({ ...t, modules: t.modules.map((x) => (x.id === m.id ? five : x)) })) };
    const in5 = setEventDepth(q5, strip, five, [phrase, pop], pop, -3);
    if (!in5.ok) throw new Error(in5.reason);
    const m5 = findStrip(in5.project, strip)!.strip.modules[0] as RiderModule;
    expect(pinnedDepth(m5, pop, rideSum(m5, [phrase, pop]), rideCurve(m5, [phrase, pop], 48_000))).toBeCloseTo(-3, 9);
    // And so for a depth that leaves the ride inside Range.
    const lift = setEventDepth(q, strip, narrow, [phrase, pop], pop, 3);
    if (!lift.ok) throw new Error(lift.reason);
    const ml = findStrip(lift.project, strip)!.strip.modules[0] as RiderModule;
    expect(pinnedDepth(ml, pop, rideSum(ml, [phrase, pop]), rideCurve(ml, [phrase, pop], 48_000))).toBeCloseTo(3, 9);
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
    // A Leveler's ride has a point every millisecond: five minutes of them are read in one go.
    const long = Array.from({ length: 300_001 }, (_, i) => ({ at: samples(i * 48), db: i === 150_000 ? -7 : i === 200_000 ? 5 : 0 }));
    expect(rideStats(long, 300_000 * 48)).toMatchObject({ cut: -7, lift: 5 });
  });
});

describe("Smart-rider after the owner's list (2026-12-20)", () => {
  it("starts slower, with pops and clicks off, Balance at 10 dB and Tail-lift at 2 dB", () => {
    let p = createProject(48_000);
    const t = addTrack(p, "Lead");
    if (!t.ok) throw new Error(t.reason);
    p = t.project;
    const r = addModule(p, p.tracks[0]!.id, "rider");
    if (!r.ok) throw new Error(r.reason);
    const m = r.project.tracks[0]!.modules[0] as RiderModule;
    expect(m.transients.on).toBe(false);
    expect(m.leveler).toEqual(LEVELER_NEW);
    expect(m.leveler!.spacingMs).toBeGreaterThan(10);
    expect(m.balanceDb).toBe(RIDER_BALANCE_DB);
    expect(m.tailLiftDb).toBe(RIDER_TAIL_LIFT_DB);
  });

  it("Balance turns a sibilant's level against the singing into its dip, and leaves a quiet one alone; Tail-lift caps a tail's lift", () => {
    const { m } = withRider();
    const b = { ...m, balanceDb: 10, tailLiftDb: 2 };
    const loud: RideEvent = { kind: "sibilant", lead: 0, start: 100, end: 200, tail: 300, depthDb: -2 };
    const quiet: RideEvent = { kind: "sibilant", lead: 400, start: 500, end: 600, tail: 700, depthDb: -14 };
    const breath: RideEvent = { kind: "breath", lead: 800, start: 900, end: 1000, tail: 1100, depthDb: -12 };
    const tail: RideEvent = { kind: "tail", lead: 1200, start: 1300, end: 1400, tail: 1500, depthDb: 5 };
    const out = shownEvents(b, [loud, quiet, breath, tail]);
    // 2 dB under the singing, held 10 under: an 8 dB dip. 14 under already: none. A breath 12
    // under, held 16 under: 4 dB. A tail 5 dB short: lifted 2.
    expect(out.map((e) => [e.kind, e.depthDb])).toEqual([["sibilant", -8], ["breath", -4], ["tail", 2]]);
    // Shown events pass through again unchanged, so the window and the mix agree.
    expect(shownEvents(b, out)).toEqual(out);
    // Without Tail-lift a tail rides nothing; an older rider reads depths as they are.
    expect(shownEvents({ ...b, tailLiftDb: 0 }, [tail])).toEqual([]);
    expect(shownEvents(m, [loud])[0]!.depthDb).toBe(-2);
  });

  it("refuses Balance and Tail-lift out of range in words and changes nothing", () => {
    const { p, strip, m } = withRider();
    const a = setRider(p, strip, m.id, { balanceDb: 30 });
    expect(a.ok).toBe(false);
    if (!a.ok) expect(a.reason).toContain("Balance goes from 0 to 24 dB");
    const c = setRider(p, strip, m.id, { tailLiftDb: -1 });
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.reason).toContain("Tail-lift goes from 0 to 6 dB");
  });
});

describe("Smart-rider in three jobs (owner's list for version 8)", () => {
  it("a new one levels slowly with long look-ahead, drops sibilance in 10 ms reached as it starts, and an older one keeps 20 ms", () => {
    let p = createProject(48_000);
    const t = addTrack(p, "Lead");
    if (!t.ok) throw new Error(t.reason);
    const r = addModule(t.project, t.project.tracks[0]!.id, "rider");
    if (!r.ok) throw new Error(r.reason);
    p = r.project;
    const m = p.tracks[0]!.modules[0] as RiderModule;
    expect(m.leveler).toMatchObject({ spacingMs: 100, lookaheadMs: 100 });
    expect(m.dropMs).toBe(10);
    // The engine reports a sibilant with 20 ms ramps (960 samples at 48 kHz) and 4 dB over the singing.
    const sib: RideEvent = { kind: "sibilant", lead: 9040, start: 10_000, end: 12_000, tail: 12_960, depthDb: -6 };
    const [fast] = shownEvents(m, [sib]);
    expect(fast).toMatchObject({ lead: 9520, start: 10_000, end: 12_000, tail: 12_480 });
    const c = rideCurve(m, [sib], 48_000);
    expect(at(c, 9520)).toBe(0);
    expect(at(c, 10_000)).toBeLessThan(-3);
    const { dropMs: _d, ...older } = m;
    expect(shownEvents(older, [sib])[0]).toMatchObject({ lead: 9040, tail: 12_960 });
    const bad = setRider(p, p.tracks[0]!.id, m.id, { dropMs: 30 });
    expect(bad.ok ? "" : bad.reason).toBe("The drop for sibilance and breaths goes from 2 to 20 ms, in whole milliseconds.");
  });
});
