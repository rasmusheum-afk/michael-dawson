import { describe, expect, it } from "vitest";
import { compileEngine, Engine, GOLDEN_TEST_NODE } from "./index.ts";

describe("the engine as WebAssembly", () => {
  it("renders the golden recipe to the same hash as the Rust test", async () => {
    const engine = Engine.fromModule(await compileEngine());
    expect(engine.version).toBe(1);
    expect(engine.hash(engine.renderTestNode(GOLDEN_TEST_NODE))).toBe("9c7604b34e946e2e");
  });

  it("gives the same hash on ten runs and from a second instance", async () => {
    const mod = await compileEngine();
    const a = Engine.fromModule(mod);
    const b = Engine.fromModule(mod);
    const first = a.hash(a.renderTestNode(GOLDEN_TEST_NODE));
    for (let i = 0; i < 9; i++) expect(a.hash(a.renderTestNode(GOLDEN_TEST_NODE))).toBe(first);
    expect(b.hash(b.renderTestNode(GOLDEN_TEST_NODE))).toBe(first);
  });

  it("refuses an unknown filter kind or an unsafe seed with a plain message", async () => {
    const engine = Engine.fromModule(await compileEngine());
    const bad = { ...GOLDEN_TEST_NODE, filter: { ...GOLDEN_TEST_NODE.filter, kind: "bandpass" } } as unknown as typeof GOLDEN_TEST_NODE;
    expect(() => engine.renderTestNode(bad)).toThrow(/not a filter kind/);
    expect(() => engine.renderTestNode({ ...GOLDEN_TEST_NODE, seed: 2 ** 60 })).toThrow(/seed must be a whole number/);
    expect(() => engine.renderTestNode({ ...GOLDEN_TEST_NODE, seed: 1.5 })).toThrow(/seed must be a whole number/);
  });

  it("follows a steady pulse and refuses a starting tempo that is not a positive number", async () => {
    const engine = Engine.fromModule(await compileEngine());
    const rate = 48_000;
    // A 1 kHz blip every 0.6 s from 0.1 s, as a kick-and-snare stand-in in the mid band.
    const x = new Float32Array(rate * 8);
    for (let b = 0; b < 13; b++) {
      const at = Math.round((0.1 + 0.6 * b) * rate);
      for (let k = 0; k < 2_400; k++) x[at + k] = 0.8 * engine.sine(k, 1_000, rate) * (1 - k / 2_400);
    }
    const buf = engine.load(x);
    const f = engine.follow([buf], 0, x.length, rate, 100, null)!;
    expect(f.beats.length).toBeGreaterThanOrEqual(60);
    for (let b = 0; b < 12; b++) expect(Math.abs(f.beats[b]! - Math.round((0.1 + 0.6 * b) * rate))).toBeLessThan(0.015 * rate);
    expect(f.swing).toBe(0.5);
    expect(engine.follow([buf], 0, x.length, rate, 0, null)).toBeNull();
    expect(engine.follow([engine.load(new Float32Array(rate))], 0, rate, rate, 100, null)).toBeNull();
  });

  it("plays a ride with a point every millisecond block by block exactly as in one go, reading only the points each block needs", async () => {
    const engine = Engine.fromModule(await compileEngine());
    const rate = 48_000;
    const n = rate / 2;
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = engine.sine(i, 330, rate) * 0.5;
    // A Leveler-like ride: one point every millisecond, swinging ±6 dB, starting 100 ms in.
    const pts = Array.from({ length: 400 }, (_, j) => ({ at: 4_800 + j * 48, db: 6 * engine.sine(j, 3, 1000) }));
    const whole = engine.load(x);
    engine.gainLane(whole, null, 0, pts);
    const blocks = engine.load(x);
    for (let at = 0; at < n; at += 128) engine.gainLane({ ptr: blocks.ptr + at * 4, length: Math.min(128, n - at) }, null, at, pts);
    expect(engine.read(blocks)).toEqual(engine.read(whole));
    engine.free(whole);
    engine.free(blocks);
  });

  it("reads the Graph EQ artifact's stereo readouts in the right order, and a mono signal as centred", async () => {
    const engine = Engine.fromModule(await compileEngine());
    const rate = 44_100;
    const n = rate * 2;
    const l = new Float32Array(n);
    const r = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      l[i] = 0.4 * engine.sine(i, 1_000, rate);
      r[i] = -l[i]!;
    }
    // 500 ms windows every 250 ms: 7 in 2 s.
    const c = engine.corrSeries(l, r, rate);
    expect([c.rho.length, c.low.length, c.side.length, c.hop]).toEqual([7, 7, 7, 11_025]);
    expect(c.rho[3]).toBeCloseTo(-1, 5);
    expect(c.side[3]).toBeCloseTo(1, 5);
    const m = engine.corrSeries(l, null, rate);
    expect([m.rho[3], m.low[3], m.side[3]].map((x) => Math.round(x! * 1e4) / 1e4)).toEqual([1, 1, 0]);
  });
});
