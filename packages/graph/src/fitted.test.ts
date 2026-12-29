// The fitted Smart-rider on the render graph (docs/spec/modules/smart-rider.md, "The fitted
// rider"): it plays at its place in the chain, the same samples whatever the block and the start,
// levels before it dips, plays what the hand set, and its key follows the audio and the Leveler.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addModule, addSource, addTrack, createProject, fittedOf, placeClip, samples, setFitDials, setFitPoints, setModuleBypass, type Edit, type Project } from "@md/project";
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
/** The same project with the Leveler at 0: the dips alone. */
const flat = (x: ReturnType<typeof setup>) => ({ ...x, p: ok(setFitDials(x.p, x.strip, x.id, { level: 0 })) });
const rides = () => new FitRides(engine);
const worst = (a: Float32Array, b: Float32Array, at = 0) => {
  let m = 0;
  for (let i = 0; i < b.length; i++) m = Math.max(m, Math.abs(a[i + at]! - b[i]!));
  return m;
};

describe("the fitted Smart-rider on the graph", () => {
  it("takes its dips out of the mix, and leaves the channel alone where there are none or when it is off", () => {
    const { p, dry, strip, id, sources } = flat(setup());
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

  it("evens the loudness out before the dips", () => {
    const { p, dry, sources } = setup();
    const f = rides();
    f.ensure(p, sources);
    const on = renderMix(engine, p, sources, 0, N).l;
    const off = renderMix(engine, dry, sources, 0, N).l;
    // A steady note in the middle of the first word: louder than the average, so it comes down.
    const power = (x: Float32Array, a: number, n: number) => 10 * Math.log10(x.subarray(a, a + n).reduce((q, v) => q + v * v, 0) / n);
    expect(power(on, 14_400, 9_600)).toBeLessThan(power(off, 14_400, 9_600) - 0.5);
  });

  it("makes the same samples from any start", () => {
    const { p, sources } = setup();
    const f = rides();
    f.ensure(p, sources);
    const whole = renderMix(engine, p, sources, 0, N).l;
    expect(worst(whole, renderMix(engine, p, sources, 0, N).l)).toBe(0);
    expect(worst(whole, renderMix(engine, p, sources, 60_000, 30_000).l, 60_000)).toBe(0);
  });

  it("plays exactly the gain set by hand, whatever the dials do, and its own outside it", () => {
    const { p, dry, strip, id, sources } = setup();
    const off = renderMix(engine, dry, sources, 0, N).l;
    const f = rides();
    const render = (q: Project) => {
      f.ensure(q, sources);
      return renderMix(engine, q, sources, 0, N).l;
    };
    const own = render(p);
    const hand = ok(setFitPoints(p, strip, id, [30_000, 0, 36_000, 600, 60_000, 600, 66_000, 0], 30_000, 66_000));
    const on = render(hand);
    const deep = render(ok(setFitDials(hand, strip, id, { depth: 1.6 })));
    const g = 10 ** (6 / 20);
    let far = 0;
    for (let i = 36_200; i < 59_800; i++) far = Math.max(far, Math.abs(on[i]! - off[i]! * g), Math.abs(deep[i]! - on[i]!));
    expect(far).toBeLessThan(1e-5);
    expect(worst(on.subarray(0, 29_900), own.subarray(0, 29_900))).toBe(0);
    expect(worst(on.subarray(66_100), own.subarray(66_100))).toBe(0);
  });

  it("is read again for other audio or another Leveler, not for the other dials or the hand", () => {
    const { p, strip, id } = setup();
    const key = (q: Project) => rideKey(q, q.tracks[0]!, engine.version);
    expect(key(ok(setFitDials(p, strip, id, { depth: 0.5, threshold: 4 })))).toBe(key(p));
    expect(key(ok(setFitPoints(p, strip, id, [36_000, 600], 30_000, 40_000)))).toBe(key(p));
    expect(key(ok(setFitDials(p, strip, id, { level: 0.2 })))).not.toBe(key(p));
  });
});
