// Phase 6 proofs for Smart-rider (game plan, P6): a live module upstream of a rendered one works;
// pinned regions survive re-analysis; ridden and analysed data share one lane; and dry minus
// ridden is what Hold D plays.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addFaderLane, addModule, addSource, addTrack, createProject, findStrip, placeClip, samples, setCompLoom, setEventDepth, setLanePoints, setRider, type Edit, type Project, type RiderModule } from "@md/project";
import { renderMix, type SourceAudio } from "./mix.ts";
import { analyseRide, renderRideInput, RideGlide, rideInputKey, rideKey, rideLanes, ridesOf, rideSwitch } from "./ride.ts";
import { ProjectGraph, rideNode } from "./project-graph.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

const RATE = 48_000;

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

/** A sung line through the engine's own sine: four phrases, the second 6 dB louder. */
function voice(): Float32Array {
  const n = RATE * 9;
  const a = new Float32Array(n);
  const phrases: [number, number, number][] = [[0.2, 2.0, 0.5], [2.5, 4.3, 1], [4.8, 6.6, 0.5], [7.1, 8.8, 0.5]];
  for (const [s, e, g] of phrases) {
    for (let i = Math.round(s * RATE); i < Math.round(e * RATE); i++) {
      a[i] = 0.3 * g * (engine.sine(i, 220, RATE) + 0.5 * engine.sine(i, 440, RATE) + 0.25 * engine.sine(i, 660, RATE));
    }
  }
  return a;
}

/** A strip with Smart-rider; `phrases` gives it the phrase Leveler of a project from before
 *  format 28, otherwise it has the loudness leveler artifact's Leveler, as a new one does. */
/** A held line that steps between levels every 2.25 s and never falls silent: 0.5, 0.25, 0.125,
 *  0.25 of the engine's sine (the Leveler's case: a performance, not gaps of digital silence). */
function steps(): Float32Array {
  const n = RATE * 9;
  const a = new Float32Array(n);
  const g = [0.5, 0.25, 0.125, 0.25];
  for (let i = 0; i < n; i++) a[i] = g[Math.floor(i / (2.25 * RATE))]! * (engine.sine(i, 220, RATE) + 0.5 * engine.sine(i, 440, RATE)) * 0.6;
  return a;
}

function setup(withComp: boolean, phrases = true) {
  let p = createProject(RATE);
  const s = addSource(p, { name: "Lead", fingerprint: "v", length: (RATE * 9) as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Lead");
  p = ok(t);
  const strip = t.ok ? t.id! : "";
  p = ok(placeClip(p, strip, s.ok ? s.id! : "", 0));
  let comp = "";
  if (withComp) {
    const c = addModule(p, strip, "comp");
    p = ok(c);
    comp = c.ok ? c.id! : "";
    // Hard: everything above −30 LUFS comes out at about −30.
    p = ok(setCompLoom(p, strip, comp, { threshold: -30, ratio: 15, knee: 0 }));
  }
  const r = addModule(p, strip, "rider");
  p = ok(r);
  // These prove the Smart-rider of revision 9 and earlier, which older projects keep (the new one:
  // smart.test.ts).
  p = { ...p, tracks: p.tracks.map((x) => ({ ...x, modules: x.modules.map((m) => (m.kind === "rider" ? (({ smart: _s, fit: _f, ...rest }) => rest)(m) : m)) })) };
  if (phrases) p = { ...p, tracks: p.tracks.map((x) => ({ ...x, modules: x.modules.map((m) => (m.kind === "rider" ? (({ leveler: _l, ...rest }) => rest)(m) : m)) })) };
  const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(phrases ? voice() : steps())] }]]);
  return { p, strip, comp, rider: r.ok ? r.id! : "", sources };
}

const loudCut = (a: ReturnType<typeof analyseRide>) => a.events.find((e) => e.kind === "phrase" && Math.abs(e.start / RATE - 2.5) < 0.05)?.depthDb ?? 0;

describe("Smart-rider on the graph", () => {
  it("reads the live Compressor's output: the analysis hears the compressed signal and a Compressor edit runs it again", () => {
    const plain = setup(false);
    const squashed = setup(true);
    const a = loudCut(analyseRide(engine, plain.p, plain.p.tracks[0]!, plain.sources));
    const b = loudCut(analyseRide(engine, squashed.p, squashed.p.tracks[0]!, squashed.sources));
    expect(a).toBeLessThan(-3);
    expect(b).toBeGreaterThan(a + 2); // the Compressor already evened the loud phrase out
    // The key follows the Compressor, not Intensity.
    const t = squashed.p.tracks[0]!;
    const k = rideKey(squashed.p, t, engine.version);
    const edited = ok(setCompLoom(squashed.p, squashed.strip, squashed.comp, { ratio: 1 }));
    expect(rideKey(edited, edited.tracks[0]!, engine.version)).not.toBe(k);
    const louder = ok(setRider(squashed.p, squashed.strip, squashed.rider, { intensity: 1.5 }));
    expect(rideKey(louder, louder.tracks[0]!, engine.version)).toBe(k);
    const g = new ProjectGraph(engine.version);
    g.sync(squashed.p);
    expect(g.state(rideNode(squashed.strip))).toBe("hatched");
    g.rideState(squashed.strip, g.key(rideNode(squashed.strip)), "solid");
    g.sync(louder);
    expect(g.state(rideNode(squashed.strip))).toBe("solid");
    g.sync(edited);
    expect(g.state(rideNode(squashed.strip))).toBe("hatched");
  });

  it("a pinned hand edit survives a new analysis", () => {
    const { p, strip, rider, sources } = setup(false);
    const ev = analyseRide(engine, p, p.tracks[0]!, sources);
    const loud = ev.events.find((e) => e.kind === "phrase" && Math.abs(e.start / RATE - 2.5) < 0.05)!;
    const m = findStrip(p, strip)!.strip.modules[0] as RiderModule;
    const q = ok(setEventDepth(p, strip, m, ev.events, loud, -8));
    const before = ridesOf(q, new Map([[strip, ev]])).get(strip)!.filter((x) => x.at >= loud.lead && x.at <= loud.tail);
    // A new analysis, more sensitive, finds different rides; the pinned region is untouched.
    const r = ok(setRider(q, strip, rider, { tonal: { on: true, sensitivity: 1, trim: 1 } }));
    const ev2 = analyseRide(engine, r, r.tracks[0]!, sources);
    expect(ev2).not.toEqual(ev);
    const after = ridesOf(r, new Map([[strip, ev2]])).get(strip)!.filter((x) => x.at >= loud.lead && x.at <= loud.tail);
    expect(after).toEqual(before);
    expect(Math.min(...after.map((x) => x.db))).toBe(-8);
  });

  it("ridden and analysed data share one lane: the mix hears the pass and the ride together", () => {
    const { p, strip, sources } = setup(false);
    const lane = addFaderLane(p, strip);
    let q = ok(lane);
    q = ok(setLanePoints(q, strip, lane.ok ? lane.id! : "", [{ at: samples(0), db: -6 }]));
    const ride = [{ at: samples(0), db: -3 }];
    const rides = new Map([[strip, ride]]);
    const from = Math.round(2.6 * RATE);
    const both = renderMix(engine, q, sources, from, 4800, { rides });
    const pass = renderMix(engine, q, sources, from, 4800);
    const g = 10 ** (-3 / 20);
    let worst = 0;
    for (let i = 0; i < 4800; i++) worst = Math.max(worst, Math.abs(both.l[i]! - pass.l[i]! * g));
    expect(worst).toBeLessThan(1e-6);
  });

  it("dry minus ridden is what Hold D plays: the channel times one minus the ride's gain", () => {
    const { p, strip, sources } = setup(false);
    const ev = analyseRide(engine, p, p.tracks[0]!, sources);
    const rides = ridesOf(p, new Map([[strip, ev]]));
    const from = Math.round(2.4 * RATE);
    const n = RATE;
    const dry = renderMix(engine, p, sources, from, n);
    // What Hold D plays: one pass through the chain, the strip as it is minus the strip ridden.
    const removed = renderMix(engine, p, sources, from, n, { rides, rideRemoved: strip }).l;
    const pts = rides.get(strip)!;
    const at = (t: number) => {
      let k = 0;
      while (k < pts.length && pts[k]!.at < t) k++;
      if (k === 0) return pts[0]!.db;
      if (k === pts.length) return pts[pts.length - 1]!.db;
      const a = pts[k - 1]!;
      const b = pts[k]!;
      return b.at > a.at ? a.db + ((b.db - a.db) * (t - a.at)) / (b.at - a.at) : b.db;
    };
    let worst = 0;
    let energy = 0;
    for (let i = 0; i < n; i++) {
      const want = dry.l[i]! * (1 - 10 ** (at(from + i) / 20));
      worst = Math.max(worst, Math.abs(removed[i]! - want));
      energy += removed[i]! ** 2;
    }
    expect(energy).toBeGreaterThan(1); // the loud phrase was cut, so something was removed
    expect(worst).toBeLessThan(1e-5);
  });
});

describe("Smart-rider's Leveler after the loudness leveler artifact (owner's notes, 2026-12-10)", () => {
  /** The ride's dB at sample t (straight lines between points, as the mix plays it). */
  const dbAt = (pts: readonly { at: number; db: number }[], t: number) => {
    let k = 0;
    while (k < pts.length && pts[k]!.at < t) k++;
    if (k === 0) return pts[0]!.db;
    if (k === pts.length) return pts[pts.length - 1]!.db;
    const a = pts[k - 1]!;
    const b = pts[k]!;
    return b.at > a.at ? a.db + ((b.db - a.db) * (t - a.at)) / (b.at - a.at) : b.db;
  };

  it("finds no phrases: the artifact's curve cuts the loud phrase and lifts the soft ones, and the mix plays it every millisecond", () => {
    const { p, strip, sources } = setup(false, false);
    const m = findStrip(p, strip)!.strip.modules[0] as RiderModule;
    expect(m.leveler).toEqual({ deviation: 3, spacingMs: 100, tension: 1, lookaheadMs: 100, windowMs: 400 });
    const a = analyseRide(engine, p, p.tracks[0]!, sources);
    expect(a.events.some((e) => e.kind === "phrase")).toBe(false);
    const lev = a.level!;
    expect(lev.gain.length).toBe(lev.level.length + 1);
    // The loudest step is cut, the softest lifted, and the deviation goes down by the third asked.
    expect(lev.gain[1500]!).toBeLessThan(-3);
    expect(lev.gain[5600]!).toBeGreaterThan(2);
    expect(lev.ratio).toBeCloseTo(1 / 3, 1);
    // The ride carries the curve at every millisecond (no events stand in the way here).
    const ride = ridesOf(p, new Map([[strip, a]])).get(strip)!;
    for (const ms of [500, 1500, 5600, 7900]) expect(dbAt(ride, (ms * RATE) / 1000)).toBeCloseTo(lev.gain[ms]!, 5);
    // Intensity scales it; its own switch takes it out.
    const half = ridesOf(ok(setRider(p, strip, m.id, { intensity: 0.5 })), new Map([[strip, a]])).get(strip)!;
    expect(dbAt(half, 1.5 * RATE)).toBeCloseTo(lev.gain[1500]! / 2, 5);
    const off = ridesOf(ok(setRider(p, strip, m.id, { tonal: { ...m.tonal, on: false } })), new Map([[strip, a]])).get(strip);
    expect(off === undefined || off.every((x) => Math.abs(x.db) < 1e-9)).toBe(true);
  });

  it("the channel ridden is the artifact's render: the dry channel times the curve, straight lines between milliseconds", () => {
    const { p, strip, sources } = setup(false, false);
    const a = analyseRide(engine, p, p.tracks[0]!, sources);
    const rides = ridesOf(p, new Map([[strip, a]]));
    const from = Math.round(2.3 * RATE);
    const n = RATE;
    const dry = renderMix(engine, p, sources, from, n).l;
    const ridden = renderMix(engine, p, sources, from, n, { rides }).l;
    const g = a.level!.gain;
    let worst = 0;
    for (let i = 0; i < n; i++) {
      // The artifact's apply: linear gains, a straight line between the milliseconds either side.
      const t = (from + i) / (RATE / 1000);
      const j = Math.floor(t);
      const f = t - j;
      const lin = (x: number) => 10 ** (x / 20);
      const want = dry[i]! * (lin(g[j]!) * (1 - f) + lin(g[Math.min(j + 1, g.length - 1)]!) * f);
      worst = Math.max(worst, Math.abs(ridden[i]! - want));
    }
    // dB against linear interpolation inside one millisecond, and 32-bit samples: under −80 dB.
    expect(worst).toBeLessThan(1e-4);
  });

  it("its settings run the analysis again, Intensity does not, and a Compressor before it changes what it hears", () => {
    const plain = setup(false, false);
    const squashed = setup(true, false);
    const cut = (s: ReturnType<typeof setup>) => analyseRide(engine, s.p, s.p.tracks[0]!, s.sources).level!.gain[1500]!;
    expect(cut(squashed)).toBeGreaterThan(cut(plain) + 1);
    const t = plain.p.tracks[0]!;
    const k = rideKey(plain.p, t, engine.version);
    const m = t.modules[0] as RiderModule;
    const more = ok(setRider(plain.p, plain.strip, plain.rider, { leveler: { ...m.leveler!, deviation: 6 } }));
    expect(rideKey(more, more.tracks[0]!, engine.version)).not.toBe(k);
    const louder = ok(setRider(plain.p, plain.strip, plain.rider, { intensity: 1.5 }));
    expect(rideKey(louder, louder.tracks[0]!, engine.version)).toBe(k);
    // Out of the artifact's ranges is refused in its words.
    const bad = setRider(plain.p, plain.strip, plain.rider, { leveler: { ...m.leveler!, spacingMs: 201 } });
    expect(bad.ok ? "" : bad.reason).toBe("Curve point spacing goes from 2 to 200 ms, in whole milliseconds.");
  });

  it("a pinned hand edit on an event keeps its place over the Leveler's curve, and a new analysis leaves it", () => {
    const { p, strip, rider, sources } = setup(false, false);
    const a = analyseRide(engine, p, p.tracks[0]!, sources);
    const m = findStrip(p, strip)!.strip.modules[0] as RiderModule;
    // A made-up pop in the softest step, where the Leveler lifts.
    const pop = { kind: "pop" as const, lead: 5.4 * RATE, start: 5.41 * RATE, end: 5.42 * RATE, tail: 5.45 * RATE, depthDb: -4 };
    const level = { gain: a.level!.gain, rate: RATE };
    const q = ok(setEventDepth(p, strip, m, [...a.events, pop], pop, -9, level));
    const pin = (findStrip(q, strip)!.strip.modules[0] as RiderModule).pins[0]!;
    // Its deepest point is the Leveler's lift there and the −9 dB asked for.
    expect(Math.min(...pin.points.map((x) => x.db))).toBeCloseTo(-9 + a.level!.gain[5415]!, 1);
    const before = ridesOf(q, new Map([[strip, { events: [...a.events, pop], level: a.level }]])).get(strip)!.filter((x) => x.at >= pin.from && x.at <= pin.to);
    const r = ok(setRider(q, strip, rider, { leveler: { ...m.leveler!, deviation: 5 } }));
    const b = analyseRide(engine, r, r.tracks[0]!, sources);
    expect(b.level!.gain[1500]).not.toBe(a.level!.gain[1500]);
    const after = ridesOf(r, new Map([[strip, { events: [...b.events, pop], level: b.level }]])).get(strip)!.filter((x) => x.at >= pin.from && x.at <= pin.to);
    expect(after).toEqual(before);
  });

  it("the window's lanes show the whole ride as the mix plays it: the Leveler alone reads as the artifact's render, Intensity and events change it", () => {
    const { p, strip, rider, sources } = setup(false, false);
    const t = p.tracks[0]!;
    const a = analyseRide(engine, p, t, sources);
    const lev = a.level!;
    const input = renderRideInput(engine, p, t, sources)!;
    // Only the Leveler: switch the other detectors off (their switches only scale the ride).
    const m0 = findStrip(p, strip)!.strip.modules[0] as RiderModule;
    const solo = ok(setRider(p, strip, rider, { transients: { ...m0.transients, on: false }, nontonal: { ...m0.nontonal, on: false } }));
    const m = findStrip(solo, strip)!.strip.modules[0] as RiderModule;
    const ride = ridesOf(solo, new Map([[strip, a]])).get(strip)!;
    const v = rideLanes(engine, input, RATE, ride, m);
    // Before the ride: the Leveler's own measure, number for number.
    expect(v.level).toEqual(lev.level);
    expect([v.mean, v.deviation]).toEqual([lev.mean, lev.deviation]);
    expect(v.inLo).toEqual(lev.inLo);
    // After: the artifact's render within the ride's 32-bit, dB-along-the-lane playback.
    let worst = 0;
    for (let i = 0; i < v.levelOut.length; i++) if (v.level[i]! > -70) worst = Math.max(worst, Math.abs(v.levelOut[i]! - lev.levelOut[i]!));
    expect(worst).toBeLessThan(0.01);
    expect(v.meanOut).toBeCloseTo(lev.meanOut, 2);
    expect(v.deviationOut).toBeCloseTo(lev.deviationOut, 2);
    expect(v.ratio).toBeCloseTo(lev.ratio, 3);
    expect(v.peakDb).toBeCloseTo(lev.peakDb, 2);
    // The ride per millisecond is the curve, and its extremes include 0, as the artifact counts.
    expect(v.gain.length).toBe(v.level.length + 1);
    for (const ms of [500, 1500, 5600]) expect(v.gain[ms]!).toBeCloseTo(lev.gain[ms]!, 4);
    expect([v.gainMin, v.gainMax]).toEqual([Math.min(0, ...v.gain), Math.max(0, ...v.gain)]);
    // Half the Intensity levels half as far: the deviation lands between before and the full ride.
    const half = ok(setRider(solo, strip, rider, { intensity: 0.5 }));
    const h = rideLanes(engine, input, RATE, ridesOf(half, new Map([[strip, a]])).get(strip)!, findStrip(half, strip)!.strip.modules[0] as RiderModule);
    expect(h.deviationOut).toBeGreaterThan(v.deviationOut + 0.3);
    expect(h.deviationOut).toBeLessThan(v.deviation - 0.3);
    // The input's key leaves the settings out: a Leveler setting keeps the rendered input.
    const more = ok(setRider(p, strip, rider, { leveler: { ...m0.leveler!, deviation: 6 }, intensity: 1.2 }));
    expect(rideInputKey(more, more.tracks[0]!, engine.version)).toBe(rideInputKey(p, t, engine.version));
    expect(rideKey(more, more.tracks[0]!, engine.version)).not.toBe(rideKey(p, t, engine.version));
  });

  it("a ride that changes while it plays glides from the old gain to the new one, never a step", () => {
    const at = (pts: readonly { at: number; db: number }[], t: number) => dbAt(pts, t);
    const old = [{ at: 0, db: -6 }, { at: 48_000, db: -6 }].map((q) => ({ ...q, at: q.at as never }));
    const next = [{ at: 0, db: 0 }, { at: 24_000, db: 3 }, { at: 48_000, db: 3 }].map((q) => ({ ...q, at: q.at as never }));
    const ramp = 960;
    const s = rideSwitch(old, next, 12_000, ramp);
    // It starts where the old ride was, reaches the new ride after the ramp, and follows it.
    expect(at(s, 12_000)).toBe(-6);
    expect(at(s, 12_000 + ramp)).toBeCloseTo(at(next, 12_000 + ramp), 9);
    for (const t of [20_000, 24_000, 40_000]) expect(at(s, t)).toBeCloseTo(at(next, t), 9);
    let worst = 0;
    for (let t = 12_000; t < 12_000 + ramp; t++) worst = Math.max(worst, Math.abs(at(s, t + 1) - at(s, t)));
    expect(worst).toBeLessThan(0.01);
    // A ride that goes (B held, or Smart-rider switched off) fades to 0 dB; one that comes fades in.
    const gone = rideSwitch(old, null, 12_000, ramp);
    expect([at(gone, 12_000), at(gone, 12_000 + ramp), at(gone, 40_000)]).toEqual([-6, 0, 0]);
    const come = rideSwitch(null, next, 12_000, ramp);
    expect(at(come, 12_000)).toBe(0);
    expect(at(come, 30_000)).toBeCloseTo(at(next, 30_000), 9);
  });

  it("while playing, each strip's ride glides only when it changes, and starts at once after a jump", () => {
    const lane = (pts: [number, number][]) => pts.map(([t, db]) => ({ at: t as never, db }));
    const a = lane([[0, -6], [96_000, -6]]);
    const b = lane([[0, 2], [96_000, 2]]);
    const ramp = 960;
    const g = new RideGlide(ramp);
    const block = 128;
    // The first block plays the ride as it is.
    let out = g.next(new Map([["v", a]]), 0, block);
    expect(out.get("v")).toBe(a);
    // The same ride in the next block is the same lane: nothing is made again.
    out = g.next(new Map([["v", a]]), block, block);
    expect(out.get("v")).toBe(a);
    // A new ride at the next block glides from -6 to +2 over the ramp, then follows the new ride.
    out = g.next(new Map([["v", b]]), 2 * block, block);
    const s = out.get("v")!;
    expect(dbAt(s, 2 * block)).toBe(-6);
    expect(dbAt(s, 2 * block + ramp)).toBe(2);
    expect(dbAt(s, 2 * block + ramp / 2)).toBeCloseTo(-2, 9);
    // It keeps that glide in later blocks until the ride changes again.
    expect(g.next(new Map([["v", b]]), 3 * block, block).get("v")).toBe(s);
    // B held: the ride goes, fading to 0 dB from where the glide had got to.
    out = g.next(new Map(), 4 * block, block);
    const gone = out.get("v")!;
    expect(dbAt(gone, 4 * block)).toBeCloseTo(dbAt(s, 4 * block), 9);
    expect(dbAt(gone, 4 * block + ramp)).toBe(0);
    // Once the fade is over the strip has no ride left to apply.
    let t = 5 * block;
    while (t < 4 * block + ramp) out = g.next(new Map(), (t += block) - block, block);
    expect(g.next(new Map(), t, block).has("v")).toBe(false);
    // B let go: the ride comes back from 0 dB.
    const back = g.next(new Map([["v", b]]), t + block, block).get("v")!;
    expect(dbAt(back, t + block)).toBe(0);
    expect(dbAt(back, t + block + ramp)).toBe(2);
    // After a jump in time (a seek) the ride starts as it is: there is nothing to glide from.
    expect(g.next(new Map([["v", a]]), 48_000, block).get("v")).toBe(a);
  });
});
