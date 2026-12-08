// Phase 7 proofs for the master chain and the Maximizer (game plan: "True peak stays under the
// ceiling"; draft pp. 75–76).
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addMasterModule, addSource, addTrack, createProject, placeClip, setFormat, setMasterGainDb, setMaximizer, type Edit, type Project } from "@md/project";
import { applyMasterChain, masterKey } from "./master.ts";
import { renderRange } from "./export.ts";
import { renderMix, type SourceAudio } from "./mix.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});
const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};

function setup(rate: number, push: number) {
  let p = createProject(rate);
  const n = rate * 2;
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = 0.7 * engine.sine(i, 997, rate) + 0.25 * engine.sine(i, rate * 0.249, rate) * (i % 9000 < 400 ? 3 : 1);
  const s = addSource(p, { name: "Loud", fingerprint: "l", length: n as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Loud");
  p = ok(t);
  p = ok(placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0));
  const m = addMasterModule(p, "maximizer");
  p = ok(m);
  p = ok(setMaximizer(p, m.ok ? m.id! : "", { pushDb: push, liftDb: 3, squeezeDb: 2 }));
  const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(a)] }]]);
  return { p, sources, n };
}

async function master(p: Project, sources: Map<string, SourceAudio>, n: number) {
  const pre = await renderRange(engine, p, sources, new Map(), 0, n, undefined, undefined, undefined, undefined, { premaster: true });
  return applyMasterChain(engine, p, pre!.l, pre!.r);
}

const tp = (x: Float32Array) => {
  const b = engine.load(x);
  try {
    return engine.truePeak(b);
  } finally {
    engine.free(b);
  }
};

describe.each([44_100, 48_000])("the master chain at %i Hz", (rate) => {
  it("keeps the true peak under the ceiling, in stereo and in mono, and renders the same bits twice", async () => {
    for (const push of [0, 12]) {
      const { p, sources, n } = setup(rate, push);
      for (const q of [p, ok(setFormat(p, "mono"))]) {
        const a = await master(q, sources, n);
        expect(Math.max(tp(a.l), tp(a.r))).toBeLessThanOrEqual(-1 + 1e-9);
        expect(a.report!.outTp).toBeLessThanOrEqual(-1 + 1e-9);
        const b = await master(q, sources, n);
        expect(engine.hash(b.l)).toBe(engine.hash(a.l));
        expect(engine.hash(b.r)).toBe(engine.hash(a.r));
      }
    }
  });
  it("playback reads the render in place of the sum, then the master fader", async () => {
    const { p, sources, n } = setup(rate, 6);
    const a = await master(p, sources, n);
    const m = renderMix(engine, p, sources, 1000, 4800, { master: a });
    expect(m.l).toEqual(a.l.subarray(1000, 5800));
    const q = ok(setMasterGainDb(p, -6));
    const g = renderMix(engine, q, sources, 1000, 4800, { master: a });
    expect(g.l[100]! / a.l[1100]!).toBeCloseTo(Math.pow(10, -6 / 20), 4);
    // The fader is not part of what the chain is made from.
    expect(masterKey(q, 1)).toBe(masterKey(p, 1));
  });
});
