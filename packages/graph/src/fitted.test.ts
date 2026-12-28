// The fitted Smart-rider on the render graph (docs/spec/modules/smart-rider.md, "The fitted
// rider"): it plays at its place in the chain, the same samples whatever the block and the start,
// and its key follows the audio and the chain, not the dials.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addModule, addSource, addTrack, createProject, fittedOf, heardModules, placeClip, samples, setFitDials, setFitNote, setFitStrip, setModuleBypass, type Edit, type Project } from "@md/project";
import { renderMix, type SourceAudio } from "./mix.ts";
import { rideKey } from "./ride.ts";
import { FitRides } from "./fitted.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});
const RATE = 48_000;
const N = 3 * RATE;
const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};
function voice(): Float32Array {
  const x = new Float32Array(N);
  let s = 11;
  let ph = 0;
  let last = 0;
  for (let i = 0; i < N; i++) {
    s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0;
    const noise = (s >>> 8) / 8_388_608 - 1;
    const u = (i / RATE) % 1.4;
    ph += (2 * Math.PI * 190) / RATE;
    let v = 0.0004 * noise;
    if (u < 0.6) for (let k = 1; k < 14; k++) v += (0.2 * Math.sin(ph * k)) / k ** 1.2;
    if (u > 0.55 && u < 0.7) v += 0.16 * (noise - last);
    if (u > 0.9 && u < 1.2) v += 0.05 * noise;
    last = noise;
    x[i] = v;
  }
  return x;
}
function setup() {
  const s = addSource(createProject(RATE), { name: "Vox", fingerprint: "f1", length: samples(N), channels: 1 });
  let p = ok(addTrack(ok(s), "Vox"));
  const strip = p.tracks[0]!.id;
  const src = s.ok ? s.id! : "";
  p = ok(placeClip(p, strip, src, samples(4_800)));
  const dry = p;
  p = ok(addModule(p, strip, "rider"));
  const x = voice();
  const sources = new Map<string, SourceAudio>([[src, { channels: [engine.load(x)], length: N } as unknown as SourceAudio]]);
  return { p, dry, strip, id: fittedOf(p.tracks[0]!)!.id, sources };
}
const rides = () => new FitRides(engine);
const worst = (a: Float32Array, b: Float32Array, at = 0) => {
  let m = 0;
  for (let i = 0; i < b.length; i++) m = Math.max(m, Math.abs(a[i + at]! - b[i]!));
  return m;
};

describe("the fitted Smart-rider on the graph", () => {
  it("takes its dips out of the mix, and leaves the channel alone where there are none or when it is off", () => {
    const { p, dry, strip, id, sources } = setup();
    const f = rides();
    f.ensure(p, sources);
    const on = renderMix(engine, p, sources, 0, N).l;
    const off = renderMix(engine, dry, sources, 0, N).l;
    let less = 0;
    let more = 0;
    for (let i = 0; i < N; i++) {
      if (Math.abs(on[i]!) < Math.abs(off[i]!) * 0.7) less++;
      if (Math.abs(on[i]!) > Math.abs(off[i]!) * 1.0001 + 1e-6) more++;
    }
    expect(less).toBeGreaterThan(4_000);
    expect(more).toBe(0);
    const by = ok(setModuleBypass(p, strip, id, true));
    f.ensure(by, sources);
    expect(worst(renderMix(engine, by, sources, 0, N).l, off)).toBe(0);
  });

  it("makes the same samples from any start, on every chain", () => {
    const { p, strip, id, sources } = setup();
    for (const c of [0, 1] as const) {
      const f = rides();
      const q = c ? ok(setFitStrip(p, strip, id, c)) : p;
      f.ensure(q, sources);
      const whole = renderMix(engine, q, sources, 0, N).l;
      const again = renderMix(engine, q, sources, 0, N).l;
      expect(worst(whole, again)).toBe(0);
      const part = renderMix(engine, q, sources, 60_000, 30_000).l;
      // A chain's equaliser starts from rest, as every live one does, and settles within 0.1 s; the
      // gains are the song's own from the first sample.
      expect(worst(whole, part.subarray(5_000), 65_000)).toBe(0);
      if (c === 0) expect(worst(whole, part, 60_000)).toBe(0);
      f.clear();
    }
  });

  it("a note, and flags that are not heard, put no render out of date", () => {
    const { p, strip, id } = setup();
    const q: Project = { ...p, master: { ...p.master!, gain: 1 } };
    const noted = ok(setFitNote(q, strip, id, p.pool[0]!.id, "a word", 3));
    expect(noted).not.toEqual(q);
    expect(heardModules(noted.tracks[0]!.modules)).toEqual(heardModules(q.tracks[0]!.modules));
    expect(heardModules(ok(setFitDials(q, strip, id, { depth: 0.5 })).tracks[0]!.modules)).not.toEqual(heardModules(q.tracks[0]!.modules));
  });

  it("is read again for other audio or another chain, not for a dial", () => {
    const { p, strip, id } = setup();
    const key = (q: Project) => rideKey(q, q.tracks[0]!, engine.version);
    expect(key(ok(setFitDials(p, strip, id, { depth: 0.5, threshold: 4 })))).toBe(key(p));
    expect(key(ok(setFitStrip(p, strip, id, 2)))).not.toBe(key(p));
  });
});
