import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addFaderLane, addSource, addTrack, createProject, History, keepRide, laneDbAt, placeClip, thin, type Edit, type LanePoint, type Project } from "@md/project";
import { renderMix, type SourceAudio } from "./mix.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

const RATE = 48_000;
const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};
const pt = (at: number, db: number) => ({ at, db }) as LanePoint;
const lerp = (ps: readonly LanePoint[], at: number) => laneDbAt(ps, at)!;

function setup() {
  let p = createProject(RATE);
  const s = addSource(p, { name: "Tone", fingerprint: "f", length: (RATE * 2) as never, channels: 1 });
  p = ok(s);
  const ids: string[] = [];
  for (const n of ["A", "B"]) {
    const t = addTrack(p, n);
    p = ok(t);
    ids.push(t.ok ? t.id! : "");
    p = ok(placeClip(p, ids[ids.length - 1]!, s.ok ? s.id! : "", 0));
  }
  const x = new Float32Array(RATE * 2).fill(0.25);
  return { p, ids, sources: new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(x)] }]]) };
}

describe("the ridden fader lane", () => {
  it("thins a ride by Detail and keeps the shape", () => {
    const ride = Array.from({ length: 200 }, (_, i) => pt(i * 100, -6 + 6 * Math.sin(i / 20)));
    const coarse = thin(ride, 1.5);
    const fine = thin(ride, 0.1);
    expect(coarse.length).toBeLessThan(fine.length);
    expect(coarse[0]).toEqual(ride[0]);
    expect(coarse[coarse.length - 1]).toEqual(ride[ride.length - 1]);
    for (const x of ride) expect(Math.abs(x.db - (coarse.length ? lerp(coarse, x.at) : 0))).toBeLessThanOrEqual(1.5 + 1e-9);
  });

  it("a kept pass is a take, one step on that channel only, gliding back to what was there", () => {
    const { p, ids } = setup();
    const h = new History(p);
    h.apply("Lane · Fader · A", (q) => addFaderLane(q, ids[0]!), 0);
    const ride = [pt(24_000, -6), pt(30_000, -12), pt(36_000, -12)];
    expect(h.apply("Ride · Fader · A", (q) => keepRide(q, ids[0]!, [{ points: ride }]), 0).ok).toBe(true);
    expect(h.entries[h.entries.length - 1]!.channels).toEqual([ids[0]]);
    const lane = h.project.tracks[0]!.lanes[0]!;
    expect(lane.passes).toHaveLength(1);
    expect(lane.active).toBe(0);
    const pts = lane.passes[0]!;
    expect(pts[0]).toEqual(pt(23_999, 0)); // the fader's own value just before
    expect(pts[pts.length - 1]).toEqual(pt(36_000 + 4_800, 0)); // glides back in 100 ms
    // A second pass keeps the first outside its span.
    h.apply("Ride · Fader · A", (q) => keepRide(q, ids[0]!, [{ points: [pt(60_000, -3), pt(62_000, -3)] }]), 0);
    const two = h.project.tracks[0]!.lanes[0]!;
    expect(two.passes).toHaveLength(2);
    expect(two.passes[1]!.filter((x) => x.at <= 40_800)).toEqual(pts);
    expect(keepRide(h.project, ids[1]!, [{ points: ride }]).ok).toBe(false); // no lane there
  });

  it("the lane plays in place of the fader, the same in blocks as in one render", () => {
    const { p, ids, sources } = setup();
    const q = ok(keepRide(ok(addFaderLane(p, ids[0]!)), ids[0]!, [{ points: [pt(10_000, 0), pt(20_000, -20), pt(40_000, -20)] }]));
    const whole = renderMix(engine, q, sources, 0, RATE);
    const parts = new Float32Array(RATE);
    for (let at = 0; at < RATE; at += 4_000) parts.set(renderMix(engine, q, sources, at, 4_000).l, at);
    expect(engine.hash(parts)).toBe(engine.hash(whole.l));
    const flat = renderMix(engine, p, sources, 0, RATE);
    // Before the ride the level is unchanged; at −20 dB channel A is a tenth.
    expect(whole.l[5_000]).toBeCloseTo(flat.l[5_000]!, 6);
    const b = flat.l[30_000]! / 2; // B alone
    expect((whole.l[30_000]! - b) / b).toBeCloseTo(0.1, 4);
  });
});
