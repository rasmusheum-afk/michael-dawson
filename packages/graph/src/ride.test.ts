// Phase 6 proofs for Smart-rider (game plan, P6): a live module upstream of a rendered one works;
// pinned regions survive re-analysis; ridden and analysed data share one lane; and dry minus
// ridden is what Hold D plays.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addFaderLane, addModule, addSource, addTrack, createProject, CURVE_MAX, CURVE_MIN, findStrip, placeClip, samples, setCurve, setEventDepth, setLanePoints, setRider, type Edit, type Project, type RiderModule } from "@md/project";
import { renderMix, type SourceAudio } from "./mix.ts";
import { analyseRide, rideKey, ridesOf } from "./ride.ts";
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

function setup(withComp: boolean) {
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
    // A hard curve: everything above −30 LUFS comes out at about −30.
    p = ok(setCurve(p, strip, comp, [{ in: CURVE_MIN, out: CURVE_MIN }, { in: -30, out: -30 }, { in: CURVE_MAX, out: -28 }]));
  }
  const r = addModule(p, strip, "rider");
  p = ok(r);
  const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(voice())] }]]);
  return { p, strip, comp, rider: r.ok ? r.id! : "", sources };
}

const loudCut = (ev: ReturnType<typeof analyseRide>) => ev.find((e) => e.kind === "phrase" && Math.abs(e.start / RATE - 2.5) < 0.05)?.depthDb ?? 0;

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
    const edited = ok(setCurve(squashed.p, squashed.strip, squashed.comp, [{ in: CURVE_MIN, out: CURVE_MIN }, { in: CURVE_MAX, out: CURVE_MAX }]));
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
    const loud = ev.find((e) => e.kind === "phrase" && Math.abs(e.start / RATE - 2.5) < 0.05)!;
    const m = findStrip(p, strip)!.strip.modules[0] as RiderModule;
    const q = ok(setEventDepth(p, strip, m, ev, loud, -8));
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
