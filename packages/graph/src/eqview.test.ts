// The EQ window's measures read what the EQ hears (the owner's Graph EQ artifact; the engine
// review of the window, 2026-12-11): the channel's clips through Utility and the live modules
// before it, as the live chain feeds the EQ. Utility at −6 dB moves a point's level, and so its
// automatic threshold, by 6 dB; the EQ's own settings leave what it hears, and its key, alone.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addModule, addSource, addTrack, autoThreshold, createProject, placeClip, setEqBands, setUtility, type Edit, type EqBand, type Project } from "@md/project";
import { eqInputKey, eqLevelsOf, eqReadoutOf, eqReadoutStart, eqSpectrumOf, renderEqInput } from "./eqview.ts";
import { autoGainSig, LiveChains } from "./chains.ts";
import { gainsBefore, type InputGains } from "./compview.ts";
import type { SourceAudio } from "./mix.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

const RATE = 48_000;
const BELL: EqBand = { kind: "peaking", freq: 1_000, q: 1, gainDb: 6, on: true };

/** A stereo channel playing a 1 kHz tone (left 0.4, right 0.2) for 3 s into one EQ. */
function setup(utilityDb: number | null, gainDb = 6) {
  let p = createProject(RATE);
  const s = addSource(p, { name: "Tone", fingerprint: "t", length: (RATE * 3) as never, channels: 2 });
  p = ok(s);
  const t = addTrack(p, "Tone");
  p = ok(t);
  const strip = t.ok ? t.id! : "";
  p = ok(placeClip(p, strip, s.ok ? s.id! : "", 0));
  const m = addModule(p, strip, "eq");
  p = ok(m);
  const id = m.ok ? m.id! : "";
  p = ok(setEqBands(p, strip, id, [{ ...BELL, gainDb }]));
  if (utilityDb !== null) p = ok(setUtility(p, strip, { db: utilityDb }));
  const tone = (amp: number) => {
    const a = new Float32Array(RATE * 3);
    for (let i = 0; i < a.length; i++) a[i] = amp * engine.sine(i, 1_000, RATE);
    return a;
  };
  const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(tone(0.4)), engine.load(tone(0.2))] }]]);
  return { p, t: p.tracks[0]!, id, sources };
}

function median(a: Float32Array): number {
  const s = Float32Array.from(a).sort();
  return s[Math.floor(s.length / 2)]!;
}

describe("the EQ window's measures read what the EQ hears", () => {
  it("Utility's gain moves a point's level and its automatic threshold by as much", () => {
    const flat = setup(null);
    const down = setup(-6);
    const a = renderEqInput(engine, flat.p, flat.t, flat.id, flat.sources)!;
    const b = renderEqInput(engine, down.p, down.t, down.id, down.sources)!;
    expect(a.r).not.toBeNull();
    // The input itself: half the amplitude, sample for sample (−6 dB is 0.501).
    expect(b.l[RATE]! / a.l[RATE]!).toBeCloseTo(10 ** (-6 / 20), 3);
    const [la] = eqLevelsOf(engine, a, RATE, [BELL]);
    const [lb] = eqLevelsOf(engine, b, RATE, [BELL]);
    expect(la && lb).toBeTruthy();
    expect(median(lb!.levels) - median(la!.levels)).toBeCloseTo(-6, 1);
    expect(autoThreshold(lb!.levels)! - autoThreshold(la!.levels)!).toBeCloseTo(-6, 0);
  });

  it("the EQ's own settings leave its input key alone; Utility changes it", () => {
    const a = setup(null, 6);
    const b = setup(null, -9);
    const c = setup(-3, 6);
    const ka = eqInputKey(a.p, a.t, a.id, engine.version);
    expect(ka).not.toBeNull();
    expect(eqInputKey(b.p, b.t, b.id, engine.version)).toBe(ka);
    expect(eqInputKey(c.p, c.t, c.id, engine.version)).not.toBe(ka);
    expect(eqInputKey(a.p, a.t, "no-such-module", engine.version)).toBeNull();
  });

  it("a module before it with auto-gain on is heard at the gain playback uses, whatever the last job left", () => {
    // The engine review of the window (2026-12-11): the input was rendered with whatever
    // measured gains the worker's last job had set, and its key left them out.
    const x = setup(null);
    const added = addModule(x.p, x.t.id, "eq");
    const p = ok(added);
    const id2 = added.ok ? added.id! : "";
    const t = p.tracks[0]!;
    const first = t.modules[0]!;
    expect(first.kind === "eq" && first.autoGain).toBe(true);
    expect(t.modules[1]!.id).toBe(id2);
    const at = (db: number): InputGains => [[first.id, { db, sig: autoGainSig(first) }]];
    // Playback's values, the first EQ's picked out.
    const held = new Map([[first.id, { db: -6, sig: autoGainSig(first) }], ["elsewhere", { db: 3, sig: "" }]]);
    expect(gainsBefore(t, 1, held)).toEqual(at(-6));
    expect(gainsBefore(t, 0, held)).toEqual([]);
    const key = eqInputKey(p, t, id2, engine.version, at(-6));
    expect(eqInputKey(p, t, id2, engine.version, at(-3))).not.toBe(key);
    expect(eqInputKey(p, t, id2, engine.version, at(-6))).toBe(key);
    const left = LiveChains.autoGains;
    try {
      // What another job left behind is never heard.
      LiveChains.autoGains = new Map([[first.id, { db: 12, sig: autoGainSig(first) }]]);
      const a = renderEqInput(engine, p, t, id2, x.sources, at(-6))!;
      const b = renderEqInput(engine, p, t, id2, x.sources, at(0))!;
      expect(a.l[RATE]! / b.l[RATE]!).toBeCloseTo(10 ** (-6 / 20), 4);
      expect(a.r![RATE + 7]! / b.r![RATE + 7]!).toBeCloseTo(10 ** (-6 / 20), 4);
    } finally {
      LiveChains.autoGains = left;
    }
  });

  it("the readouts too hear the auto-gains playback uses, whatever the last job left", () => {
    // A pair whose sides differ (a 1 kHz tone on the left that drops after 1.2 s, 300 Hz on the
    // right), an auto-gained EQ with a +6 dB bell before the EQ read: a gain measured as it goes
    // moves the readouts, a fixed one does not.
    let p = createProject(RATE);
    const s = addSource(p, { name: "Pair", fingerprint: "pair", length: (RATE * 3) as never, channels: 2 });
    p = ok(s);
    const tr = addTrack(p, "Pair");
    p = ok(tr);
    const strip = tr.ok ? tr.id! : "";
    p = ok(placeClip(p, strip, s.ok ? s.id! : "", 0));
    const m1 = addModule(p, strip, "eq");
    p = ok(m1);
    p = ok(setEqBands(p, strip, m1.ok ? m1.id! : "", [BELL]));
    const m2 = addModule(p, strip, "eq");
    p = ok(m2);
    const id2 = m2.ok ? m2.id! : "";
    const t = p.tracks[0]!;
    const first = t.modules[0]!;
    const left = new Float32Array(RATE * 3);
    const right = new Float32Array(RATE * 3);
    for (let i = 0; i < left.length; i++) {
      left[i] = (i < RATE * 1.2 ? 0.4 : 0.05) * engine.sine(i, 1_000, RATE);
      right[i] = 0.3 * engine.sine(i, 300, RATE);
    }
    const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(left), engine.load(right)] }]]);
    const gains: InputGains = [[first.id, { db: -3, sig: autoGainSig(first) }]];
    expect(gainsBefore(t, 2, new Map(gains))).toEqual(gains);
    const w0 = RATE;
    const was = LiveChains.autoGains;
    try {
      LiveChains.autoGains = new Map();
      const a = eqReadoutOf(engine, p, t, id2, sources, w0, gains)!;
      LiveChains.autoGains = new Map([[first.id, { db: 12, sig: autoGainSig(first) }]]);
      const b = eqReadoutOf(engine, p, t, id2, sources, w0, gains)!;
      expect(b).toEqual(a);
      // Measured as it goes, the readouts move: what the window read before depended on it.
      const c = eqReadoutOf(engine, p, t, id2, sources, w0, [])!;
      expect(Math.abs(c.side - a.side) + Math.abs(c.rho - a.rho)).toBeGreaterThan(1e-6);
    } finally {
      LiveChains.autoGains = was;
    }
  });

  it("the analyser and the readouts come from the same input", () => {
    const x = setup(null);
    const input = renderEqInput(engine, x.p, x.t, x.id, x.sources)!;
    const sp = eqSpectrumOf(engine, input, RATE)!;
    expect(sp.cols).toBeGreaterThanOrEqual(96);
    expect(sp.cols).toBeLessThanOrEqual(480);
    expect(sp.mid.length).toBe(sp.cols * 360);
    expect(sp.side).not.toBeNull();
    // The loudest row is the tone's.
    let top = 0;
    for (let r = 1; r < sp.db.length; r++) if (sp.db[r]! > sp.db[top]!) top = r;
    const f = sp.fmin * (sp.fmax / sp.fmin) ** ((top + 0.5) / sp.db.length);
    expect(Math.abs(Math.log2(f / 1_000))).toBeLessThan(0.05);
    // Left and right in phase: correlated; the Side holds (0.1 / 0.3)² of the Mid's power.
    const w0 = eqReadoutStart(x.p, RATE);
    const r = eqReadoutOf(engine, x.p, x.t, x.id, x.sources, w0)!;
    expect(r.rho).toBeGreaterThan(0.99);
    expect(r.rho0).toBeGreaterThan(0.99);
    expect(r.side).toBeGreaterThan(0.05);
    expect(r.side).toBeLessThan(0.2);
  });
});
