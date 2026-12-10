// The channel EQ's pairs reach the live chain (design chat p. 109): a Mid point at +6 dB on a
// stereo channel lifts the Mid and cuts the Side by the same amount, through the mix.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addModule, addSource, addTrack, createProject, placeClip, setEqBands, setModuleAutoGain, withSweep, type Edit, type EqPlace, type Project } from "@md/project";
import { renderMix, type SourceAudio } from "./mix.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

function tone(rate: number, amp: number): Float32Array {
  const a = new Float32Array(rate * 2);
  for (let i = 0; i < a.length; i++) a[i] = amp * engine.sine(i, 1_000, rate);
  return a;
}

let sweptAt = 0;

function mixWith(place: EqPlace | null) {
  const rate = 48_000;
  let p = createProject(rate);
  const s = addSource(p, { name: "Pad", fingerprint: "p", length: (rate * 2) as never, channels: 2 });
  p = ok(s);
  const t = addTrack(p, "Pad");
  p = ok(t);
  const strip = t.ok ? t.id! : "";
  p = ok(placeClip(p, strip, s.ok ? s.id! : "", 0));
  if (place) {
    const m = addModule(p, strip, "eq");
    p = ok(m);
    p = ok(setEqBands(p, strip, m.ok ? m.id! : "", [{ kind: "peaking", freq: 1_000, q: 1, gainDb: 6, on: true, ...(place === "stereo" ? {} : { place }) }]));
    // The pair's own gains, with auto-gain off.
    p = ok(setModuleAutoGain(p, strip, m.ok ? m.id! : "", false));
  }
  // Mid 0.3, Side 0.1: left 0.4, right 0.2.
  const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(tone(rate, 0.4)), engine.load(tone(rate, 0.2))] }]]);
  const out = renderMix(engine, p, sources, rate, rate / 2);
  if (place === "stereo") {
    // The Sweep's difference: the mix without the imagined cut minus the mix with it. At the
    // tone's own frequency it carries most of the tone; two octaves away, next to nothing.
    const id = p.tracks[0]!.modules[0]!.id;
    const diff = (freq: number) => {
      const cut = renderMix(engine, withSweep(p, { strip, module: id, freq, widthOct: 0.15, depthDb: 9, mode: "difference" }), sources, rate, rate / 2);
      let e = 0;
      for (let i = 0; i < out.l.length; i++) e += (out.l[i]! - cut.l[i]!) ** 2;
      return e;
    };
    sweptAt = diff(1_000) / diff(4_000);
  }
  let m2 = 0;
  let s2 = 0;
  for (let i = 0; i < out.l.length; i++) {
    const m = (out.l[i]! + out.r[i]!) / 2;
    const d = (out.l[i]! - out.r[i]!) / 2;
    m2 += m * m;
    s2 += d * d;
  }
  return { mid: m2, side: s2 };
}

describe("Channel EQ pairs through the mix", () => {
  it("a Mid point lifts the Mid and cuts the Side by the same amount", () => {
    const dry = mixWith(null);
    const mid = mixWith("mid");
    expect(10 * Math.log10(mid.mid / dry.mid)).toBeCloseTo(6, 1);
    expect(10 * Math.log10(mid.side / dry.side)).toBeCloseTo(-6, 1);
    const st = mixWith("stereo");
    expect(10 * Math.log10(st.side / dry.side)).toBeCloseTo(6, 1);
    expect(10 * Math.log10(sweptAt)).toBeGreaterThan(20); // measured 26.8 dB
  });
});
