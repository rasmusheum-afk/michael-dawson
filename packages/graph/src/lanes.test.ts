import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addAux, addLane, azOfP, DETAIL_TOLERANCE_PAN, lanePoints, PAN, pathOf, setLanePoints, setPan, setSend, addFaderLane, addSource, addTrack, createProject, History, keepRide, laneDbAt, placeClip, thin, type Edit, type LanePoint, type Project } from "@md/project";
import { renderMix, type SourceAudio } from "./mix.ts";
import { binauralPath } from "./binaural.ts";
import { renderAux } from "./aux.ts";
import { auxNode, ProjectGraph, sendNode } from "./project-graph.ts";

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

describe("pan and send lanes", () => {
  it("a pan lane held still renders the same bits as that pan, and moves the sound between its points", () => {
    const { p, ids, sources } = setup();
    const lane = addLane(p, ids[0]!, PAN);
    let q = ok(lane);
    q = ok(setLanePoints(q, ids[0]!, lane.ok ? lane.id! : "", [pt(0, -0.6), pt(48_000, -0.6), pt(72_000, 0.6)]));
    const fixed = ok(setPan(p, ids[0]!, -0.6));
    const a = renderMix(engine, q, sources, 0, 24_000);
    const b = renderMix(engine, fixed, sources, 0, 24_000);
    expect(engine.hash(a.l)).toBe(engine.hash(b.l));
    expect(engine.hash(a.r)).toBe(engine.hash(b.r));
    // At the lane's end the channel leans right (channel B stays centred).
    const late = renderMix(engine, q, sources, 80_000, 4_800);
    expect(late.r[100]!).toBeGreaterThan(late.l[100]! * 1.2);
    // A pan point out of range is refused, changing nothing.
    expect(setLanePoints(q, ids[0]!, lane.ok ? lane.id! : "", [pt(0, 1.5)]).ok).toBe(false);
  });

  it("a ridden pan is a take on the pan lane, thinned in pan units, gliding back to the pan", () => {
    const { p, ids } = setup();
    let q = ok(addLane(p, ids[0]!, PAN));
    const ride = Array.from({ length: 50 }, (_, i) => pt(24_000 + i * 480, Math.sin(i / 8)));
    q = ok(keepRide(q, ids[0]!, [{ points: ride }], "medium", PAN));
    const pts = lanePoints(q.tracks[0]!, PAN);
    expect(pts.length).toBeLessThan(ride.length);
    expect(pts[0]).toEqual(pt(23_999, 0));
    expect(pts[pts.length - 1]).toEqual(pt(24_000 + 49 * 480 + 4_800, 0));
    for (const x of ride) expect(Math.abs(x.db - lerp(pts, x.at))).toBeLessThanOrEqual(DETAIL_TOLERANCE_PAN.medium + 1e-9);
    // Linked, the binaural angle follows the pan lane within PAN+'s pan range (±60°), and the
    // render's path (the engine's maths) agrees with the window's.
    const want = pts.map((x) => azOfP(x.db, 60, 0));
    pathOf(q.tracks[0]!, q).forEach((x, i) => expect(x.az).toBeCloseTo(want[i]!, 9));
    binauralPath(engine, q, q.tracks[0]!).forEach((x, i) => expect(x.az).toBeCloseTo(want[i]!, 9));
    // An older channel's angle is its pan × 90°.
    const { panPlus: _pp, ...older } = q.tracks[0]!;
    expect(pathOf(older).map((x) => x.az)).toEqual(pts.map((x) => x.db * 90));
  });

  it("a send lane plays in the aux render and marks only that send out of date; a fader lane marks none", () => {
    const { p, ids, sources } = setup();
    const aux = addAux(p);
    let q = ok(aux);
    const auxId = aux.ok ? aux.id! : "";
    q = ok(setSend(q, ids[0]!, auxId, 0));
    expect(addLane(q, ids[1]!, { target: "send", aux: auxId }).ok).toBe(false); // B does not send
    const g = new ProjectGraph(engine.version);
    g.sync(q);
    g.rendered(auxId, g.key(auxNode(auxId)));
    const faded = ok(addFaderLane(q, ids[0]!));
    const fl = faded.tracks[0]!.lanes[0]!.id;
    const fader = ok(setLanePoints(faded, ids[0]!, fl, [pt(0, -12)]));
    expect(g.sync(fader)).toEqual([]);
    const sl = addLane(q, ids[0]!, { target: "send", aux: auxId });
    const withLane = ok(setLanePoints(ok(sl), ids[0]!, sl.ok ? sl.id! : "", [pt(0, -6)]));
    expect(g.sync(withLane)).toContain(sendNode(ids[0]!, auxId));
    // The lane takes the send level's place: −6 dB in the lane is −6 dB of send (to float
    // rounding: the lane's gain is applied per sample).
    const a = renderAux(engine, withLane, auxId, sources);
    const b = renderAux(engine, ok(setSend(q, ids[0]!, auxId, -6)), auxId, sources);
    expect(a.l.length).toBe(b.l.length);
    let worst = 0;
    for (let i = 0; i < a.l.length; i++) worst = Math.max(worst, Math.abs(a.l[i]! - b.l[i]!), Math.abs(a.r[i]! - b.r[i]!));
    expect(worst).toBeLessThan(1e-6);
    expect(Math.max(...a.l.subarray(0, 48_000))).toBeGreaterThan(0.01);
  });
});
