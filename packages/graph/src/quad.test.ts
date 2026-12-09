// Reverb's four engines on the rendered path (chat pp. 55–63).
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { QUAD_DEFAULT, type ReverbModule } from "@md/project";
import { renderReverb, reverbTail } from "./reverb.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

const base: ReverbModule = { id: "r", kind: "reverb", bypass: false, decayS: 2, density: 0.7, predelayMs: 20, mix: 1, seed: 7, quad: QUAD_DEFAULT };

function run(m: ReverbModule, rate: number) {
  const x = new Float32Array(rate / 2);
  x[100] = 0.8;
  const l = engine.load(x);
  const r = engine.load(x);
  const [ol, or] = renderReverb(engine, m, l, r, rate);
  const out = { l: engine.read(ol), r: engine.read(or), hash: engine.hash(engine.read(ol)) };
  for (const b of [l, r, ol, or]) engine.free(b);
  return out;
}

describe("Reverb's four engines, rendered", () => {
  for (const rate of [44_100, 48_000]) {
    it(`renders the same bits twice at ${rate} Hz, input plus tail long, wide and ending quietly`, () => {
      const a = run(base, rate);
      const b = run({ ...base, quad: { ...QUAD_DEFAULT } }, rate);
      expect(a.hash).toBe(b.hash);
      expect(a.l.length).toBe(rate / 2 + reverbTail(engine, base, rate));
      expect(a.l.some((v, i) => v !== a.r[i])).toBe(true);
      const end = a.l.slice(-rate / 10).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      expect(end).toBeLessThan(1e-3);
    });
  }

  it("a Reverb from an older project renders as the Hall did, bit for bit", () => {
    const { quad: _q, ...hall } = base;
    const rate = 48_000;
    const x = new Float32Array(rate / 2);
    x[100] = 0.8;
    const l = engine.load(x);
    const n = x.length + engine.reverbTail(2, 20, rate);
    const ol = engine.alloc(n);
    const or = engine.alloc(n);
    engine.reverbRender(l, l, ol, or, rate, { decayS: 2, density: 0.7, predelayMs: 20, mix: 1, seed: 7 });
    expect(run(hall, rate).hash).toBe(engine.hash(engine.read(ol)));
    for (const b of [l, ol, or]) engine.free(b);
  });

  it("the puck moves the tail: Room's corner is short, Space's corner long", () => {
    const rate = 48_000;
    const room = reverbTail(engine, { ...base, quad: { ...QUAD_DEFAULT, x: 0, y: 0 } }, rate);
    const space = reverbTail(engine, { ...base, quad: { ...QUAD_DEFAULT, x: 1, y: 1 } }, rate);
    expect(room).toBeLessThan(0.6 * rate);
    expect(space).toBeGreaterThan(3 * rate);
  });

  it("a negative pre-delay with Swell puts the reverb ahead of the note", () => {
    const rate = 48_000;
    const m: ReverbModule = { ...base, predelayMs: -150, quad: { ...QUAD_DEFAULT, x: 1, y: 1, space: { ...QUAD_DEFAULT.space, swell: 0.8 } } };
    const x = new Float32Array(rate * 2);
    x[rate] = 1;
    const l = engine.load(x);
    const [ol, or] = renderReverb(engine, m, l, l, rate);
    const y = engine.read(ol);
    const before = y.slice(0, rate).reduce((s, v) => s + v * v, 0);
    expect(before).toBeGreaterThan(0.01);
    for (const b of [l, ol, or]) engine.free(b);
  });

  it("refuses a rate that is not one a project can have, saying so", () => {
    const { quad: _q, ...hall } = base;
    void hall;
    for (const rate of [Infinity, Number.NaN, 0, 1e9]) expect(() => reverbTail(engine, { ...base, seed: 8 }, rate)).toThrow("Reverb's engine settings do not read.");
  });

  it("makes the response in reasonable time and keeps it for the render", () => {
    const m = { ...base, quad: { ...QUAD_DEFAULT, size: 0.3 } };
    const t0 = performance.now();
    reverbTail(engine, m, 48_000);
    const first = performance.now() - t0;
    const t1 = performance.now();
    reverbTail(engine, m, 48_000);
    expect(performance.now() - t1).toBeLessThan(first / 5);
    console.log(`four-engine response made in ${first.toFixed(0)} ms`);
  });
});
