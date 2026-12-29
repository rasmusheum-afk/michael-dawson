// The owner's Smart-Rider on the render graph (docs/spec/modules/smart-rider.md; its plug-in
// description, 2026-12-23): its gains play at its place in the chain; every block size and start
// makes the same samples; Read of an untouched lane is Write to the sample; an edited point moves
// every band by what the lane moved; Off is the channel as it was.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addModule, addSource, addTrack, createProject, curveTicks, moveClips, placeClip, setFaderDb, setModuleBypass, setSmartDial, setSmartStage, SMART_NEW, smartOf, smartParams, smartRead, type Edit, type Project } from "@md/project";
import { autoGainSig, LiveChains } from "./chains.ts";
import { renderMix, type SourceAudio } from "./mix.ts";
import { rideKey, ridesOf } from "./ride.ts";
import { smartInput, SmartRides, smartStale, writtenOf } from "./smart.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

const RATE = 48_000;
const N = RATE * 8;
const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};

/** Sung words at changing levels, each with an "s" after it, over a soft noise floor. */
function voice(): Float32Array {
  const x = new Float32Array(N);
  let s = 5;
  let last = 0;
  for (let i = 0; i < N; i++) {
    s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0;
    const noise = (s >>> 8) / 8_388_608 - 1;
    const bright = noise - last;
    last = noise;
    const u = (i / RATE) % 2;
    const level = [0.3, 0.08, 0.2, 0.05][Math.floor(i / RATE / 2)]!;
    x[i] = 0.0003 * noise + (u < 1.2 ? level * (engine.sine(i, 200, RATE) + 0.5 * engine.sine(i, 400, RATE) + 0.25 * engine.sine(i, 800, RATE)) : u < 1.35 ? 0.12 * bright : 0);
  }
  return x;
}

/** The plug-in description's Smart-rider, as a project from before the fitted one holds it. */
const older = (p: Project): Project => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, modules: t.modules.map((m) => (m.kind === "rider" ? (({ fit: _f, ...rest }) => ({ ...rest, smart: SMART_NEW }))(m) : m)) })) });

function setup() {
  let p = createProject(RATE);
  const s = addSource(p, { name: "Vox", fingerprint: "v", length: N as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Vox");
  p = ok(t);
  const strip = t.ok ? t.id! : "";
  p = ok(placeClip(p, strip, s.ok ? s.id! : "", 0));
  const dry = p;
  p = older(ok(addModule(p, strip, "rider")));
  const x = voice();
  const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(x)] }]]);
  return { p, dry, strip, id: smartOf(p.tracks[0]!)!.id, sources, clip: p.tracks[0]!.clips[0]!.id };
}

const db = (a: number) => 20 * Math.log10(a);
const rms = (x: Float32Array, from: number, to: number) => {
  let e = 0;
  for (let i = from; i < to; i++) e += x[i]! * x[i]!;
  return Math.sqrt(e / (to - from));
};

describe("Smart-rider on the graph", () => {
  it("evens the words out and plays the same samples whatever the blocks and the start", () => {
    const { p, dry, sources } = setup();
    const rides = new SmartRides(engine);
    rides.ensure(p, sources);
    const whole = renderMix(engine, p, sources, 0, N).l;
    const was = renderMix(engine, dry, sources, 0, N).l;
    const swing = (x: Float32Array) => db(rms(x, 0.3 * RATE, RATE)) - db(rms(x, 6.3 * RATE, 7 * RATE));
    expect(swing(was)).toBeGreaterThan(14);
    expect(swing(whole)).toBeLessThan(swing(was) - 5);
    // The "s" after a word is under where it was against its word.
    expect(rms(whole, 1.24 * RATE, 1.33 * RATE) / rms(whole, 0.5 * RATE, RATE)).toBeLessThan(0.85 * (rms(was, 1.24 * RATE, 1.33 * RATE) / rms(was, 0.5 * RATE, RATE)));
    // In blocks of 128, as the worklet asks for them.
    const chains = new LiveChains(engine, RATE);
    let worst = 0;
    for (let at = 0; at < RATE; at += 128) {
      const b = renderMix(engine, p, sources, at, 128, { chains }).l;
      for (let i = 0; i < 128; i++) worst = Math.max(worst, Math.abs(b[i]! - whole[at + i]!));
    }
    expect(worst).toBeLessThan(1e-6);
    chains.dispose();
    // It is not a ride at the fader.
    expect(ridesOf(p, new Map()).size).toBe(0);
    rides.clear();
  });

  it("Read of what was just written is Write to the sample, and a moved point moves the sound by as much", () => {
    const { p, strip, id, sources } = setup();
    const rides = new SmartRides(engine);
    rides.ensure(p, sources);
    const t = p.tracks[0]!;
    const m = smartOf(t)!;
    const run = rides.find(p, t, sources)!;
    const w = writtenOf(engine, p, t, run, smartParams(m.smart.set, m.smart.on));
    const out = renderMix(engine, p, sources, 0, N).l.slice();
    const read = ok(smartRead(p, strip, id, w));
    rides.ensure(read, sources);
    expect(renderMix(engine, read, sources, 0, N).l).toEqual(out);
    // Thinned, the lane still says what the engine did, and holds far fewer points than ticks.
    const net = curveTicks(w.net, run.net.length, run.tick);
    // (Points stay 1 ms apart, so a jump inside a millisecond is a tick late.)
    let off = 0;
    for (let i = 0; i < net.length; i++) if (Math.abs(net[i]! - run.net[i]!) > 0.52) off++;
    expect(off / net.length).toBeLessThan(0.001);
    expect(w.net.length / 2).toBeLessThan(run.net.length / 20);
    // The whole lane 6 dB down: half the level, in every band.
    const low = ok(smartRead(p, strip, id, { ...w, lane: w.net.map((v, i) => (i % 2 ? v - 600 : v)) }));
    rides.ensure(low, sources);
    const y = renderMix(engine, low, sources, 0, N).l;
    let worst = 0;
    for (let i = 4_800; i < N; i++) worst = Math.max(worst, Math.abs(y[i]! - out[i]! * 0.501187));
    expect(worst).toBeLessThan(2e-4);
    rides.clear();
  });

  it("the key follows the audio and the settings in Write, and in Read a moved clip takes its lane along", () => {
    const { p, strip, id, sources, clip } = setup();
    const v = engine.version;
    const rides = new SmartRides(engine);
    const t = p.tracks[0]!;
    const m = smartOf(t)!;
    expect(rideKey(ok(setSmartDial(p, strip, id, "ride", 0.3)), ok(setSmartDial(p, strip, id, "ride", 0.3)).tracks[0]!, v)).not.toBe(rideKey(p, t, v));
    expect(rideKey(ok(setFaderDb(p, strip, -6)), ok(setFaderDb(p, strip, -6)).tracks[0]!, v)).toBe(rideKey(p, t, v));
    const w = writtenOf(engine, p, t, rides.find(p, t, sources)!, smartParams(m.smart.set, m.smart.on));
    const read = ok(smartRead(p, strip, id, w));
    expect(smartStale(read, read.tracks[0]!, v)).toBe(false);
    rides.ensure(read, sources);
    const was = renderMix(engine, read, sources, 0, N).l.slice();
    const moved = ok(moveClips(read, [clip], RATE, 0));
    rides.ensure(moved, sources);
    const now = renderMix(engine, moved, sources, RATE, N - RATE).l;
    // From the thinned curves, so within what thinning may leave (a quarter of a dB a stage).
    let diff = 0;
    let all = 0;
    for (let i = RATE / 10; i < now.length; i++) {
      diff += (now[i]! - was[i]!) ** 2;
      all += was[i]! ** 2;
    }
    expect(db(Math.sqrt(diff / all))).toBeLessThan(-26);
    rides.clear();
  });

  it("the signal it reads depends on the project alone: not on what auto-gain was measured before, nor on another channel's length", () => {
    const { p, dry, strip, sources } = setup();
    const withComp = older(ok(addModule(ok(addModule(dry, strip, "comp")), strip, "rider")));
    const comp = withComp.tracks[0]!.modules[0]!;
    expect(comp.kind === "comp" && comp.autoGain).toBe(true);
    const read = (q: Project) => {
      const bufs = smartInput(engine, q, q.tracks[0]!, sources)!;
      const out = engine.read(bufs[0]!).slice();
      for (const b of bufs) engine.free(b);
      return out;
    };
    const first = read(withComp);
    LiveChains.autoGains = new Map([[comp.id, { db: 9, sig: autoGainSig(comp) }]]);
    try {
      expect(read(withComp)).toEqual(first);
    } finally {
      LiveChains.autoGains = new Map();
    }
    const t = addTrack(p, "Longer");
    const longer = ok(placeClip(ok(t), t.ok ? t.id! : "", p.pool[0]!.id, RATE * 20));
    expect(read(longer)).toEqual(read(p));
    expect(rideKey(longer, longer.tracks[0]!, engine.version)).toBe(rideKey(p, p.tracks[0]!, engine.version));
  });

  it("Off and every stage switched off leave the channel as it was", () => {
    const { p, dry, strip, id, sources } = setup();
    const rides = new SmartRides(engine);
    const was = renderMix(engine, dry, sources, 0, N).l.slice();
    const off = ok(setModuleBypass(p, strip, id, true));
    rides.ensure(off, sources);
    expect(renderMix(engine, off, sources, 0, N).l).toEqual(was);
    let q = p;
    for (const k of ["ride", "ess", "breath", "click", "pop"] as const) q = ok(setSmartStage(q, strip, id, k, false));
    rides.ensure(q, sources);
    const y = renderMix(engine, q, sources, 0, N).l;
    let worst = 0;
    for (let i = 0; i < N; i++) worst = Math.max(worst, Math.abs(y[i]! - was[i]!));
    expect(worst).toBeLessThan(1e-5);
    rides.clear();
    expect(LiveChains.smart.size).toBe(0);
  });
});
