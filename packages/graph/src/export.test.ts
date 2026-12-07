import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addAux, addModule, addSource, addTrack, createProject, placeClip, setCurve, setSend, type Edit, type Project } from "@md/project";
import { exportEnd, interleave, renderAllAuxes, renderRange } from "./export.ts";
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
const id = (e: Edit) => (e.ok ? e.id! : "");

function session() {
  let p = createProject(RATE);
  const s = addSource(p, { name: "Tone", fingerprint: "f", length: RATE as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Tone");
  p = ok(t);
  p = ok(placeClip(p, id(t), id(s), 0));
  const c = addModule(p, id(t), "comp");
  p = ok(c);
  p = ok(setCurve(p, id(t), id(c), [{ in: -60, out: -60 }, { in: -30, out: -30 }, { in: 0, out: -20 }]));
  const a = addAux(p);
  p = ok(a);
  p = ok(addModule(p, id(a), "reverb"));
  p = ok(setSend(p, id(t), id(a), -6));
  const x = new Float32Array(RATE);
  for (let i = 0; i < RATE; i++) x[i] = 0.5 * engine.sine(i, 330, RATE);
  return { p, sources: new Map<string, SourceAudio>([[id(s), { channels: [engine.load(x)] }]]) };
}

describe("the Mix export", () => {
  it("renders in chunks to the same bits as the master render, reverb tail included", async () => {
    const { p, sources } = session();
    const auxes = renderAllAuxes(engine, p, sources);
    const end = exportEnd(p, auxes);
    expect(end).toBeGreaterThan(RATE); // the tail
    const steps: number[] = [];
    const out = (await renderRange(engine, p, sources, auxes, 0, end, async (done) => (steps.push(done), true)))!;
    const master = renderMix(engine, p, sources, 0, end, { auxes });
    expect(engine.hash(interleave(out.l, out.r))).toBe(engine.hash(interleave(master.l, master.r)));
    expect(steps[steps.length - 1]).toBe(end);
    expect(steps.length).toBeGreaterThan(3);
  });

  it("a cancelled render stops and returns nothing", async () => {
    const { p, sources } = session();
    const auxes = renderAllAuxes(engine, p, sources);
    let calls = 0;
    const out = await renderRange(engine, p, sources, auxes, 0, exportEnd(p, auxes), async () => ++calls < 2);
    expect(out).toBeNull();
    expect(calls).toBe(2);
  });

  it("reads loudness and true peak for the range", async () => {
    const { p, sources } = session();
    const auxes = renderAllAuxes(engine, p, sources);
    const out = (await renderRange(engine, p, sources, auxes, 0, RATE))!;
    const l = engine.load(out.l);
    const r = engine.load(out.r);
    const lufs = engine.integratedLoudness(l, r, RATE);
    expect(lufs).toBeGreaterThan(-40);
    expect(lufs).toBeLessThan(-5);
    expect(engine.truePeak(l)).toBeLessThan(0);
    engine.free(l);
    engine.free(r);
  });
});
