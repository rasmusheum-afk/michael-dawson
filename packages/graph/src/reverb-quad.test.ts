// Reverb after the owner's Quad Reverb artifact on the rendered path (docs/spec/modules/reverb.md;
// reference/demos/quad-reverb.html; owner's notes, 2026-12-10): the same bits twice at 44.1 and
// 48 kHz, the input back exactly at no mix, the older settings beside it unused, each engine's
// response made once and the output stage applied at the render, an impulse response from the
// Library, and an aux rendering through it.
import { beforeAll, describe, expect, it, vi } from "vitest";
import { compileEngine, Engine, REVERB_Q_FILE, REVERB_Q_PARAMS, REVERB_Q_STAGE_BANDS, reverbQuadValues } from "@md/engine-wasm";
import { addAux, addEffect, addModule, addSource, addTrack, createProject, impulseSourceId, placeClip, QUAD_DEFAULT, QUAD_REVERB_DEFAULTS, setQuadReverb, setSend, type Edit, type Project, type QuadReverb, type ReverbModule } from "@md/project";
import { prepareQuadReverb, quadReverbParams, renderReverb, reverbTail, type ReverbLook } from "./reverb.ts";
import { renderAux } from "./aux.ts";
import { renderClipFx, type ClipStats, type ReverbQuadClipStats } from "./clipfx.ts";
import type { SourceAudio } from "./mix.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

/** A short, quick Reverb, so each render stays small: Hall 0.6 s, Plate 0.5 s, the tiled room. */
const QUICK: QuadReverb = { ...QUAD_REVERB_DEFAULTS, hall: { ...QUAD_REVERB_DEFAULTS.hall, decayS: 0.6 }, plate: { ...QUAD_REVERB_DEFAULTS.plate, decayS: 0.5 }, space: { ...QUAD_REVERB_DEFAULTS.space, lib: "tiled" } };
const base: ReverbModule = { id: "r", kind: "reverb", bypass: false, decayS: 2, density: 0.7, predelayMs: 20, mix: 1, seed: 7, quad: QUAD_DEFAULT, quadReverb: QUICK };

function run(m: ReverbModule, rate: number, sources?: ReadonlyMap<string, SourceAudio>) {
  const x = new Float32Array(rate / 4);
  x[100] = 0.8;
  x[rate / 8] = -0.4;
  const l = engine.load(x);
  const r = engine.load(x.map((v) => v * 0.5));
  try {
    const [ol, or] = renderReverb(engine, m, l, r, rate, sources);
    const out = { x, l: engine.read(ol), r: engine.read(or), hash: engine.hash(engine.read(ol)) + engine.hash(engine.read(or)) };
    engine.free(ol);
    engine.free(or);
    return out;
  } finally {
    engine.free(l);
    engine.free(r);
  }
}

const withQ = (patch: Partial<QuadReverb>, neg?: Partial<QuadReverb["neg"]>): ReverbModule => ({ ...base, quadReverb: { ...QUICK, ...patch, neg: { ...QUICK.neg, ...neg } } });

describe("Reverb after the Quad Reverb, rendered", () => {
  it("reads the settings in the engine's order, a Space from a file as the file", () => {
    const v = reverbQuadValues(quadReverbParams(QUICK));
    expect(v.length).toBe(REVERB_Q_PARAMS);
    expect(v.slice(7, 14)).toEqual([0.6, 0.7, 0.35, 1.3, 0.5, 30, 7]);
    expect(v[24]).toBe(3);
    expect(v.slice(102, 113)).toEqual([0, 0, 0.35, 0, 3, 90, 20, 20_000, 1, 0, 0.3]);
    const file = quadReverbParams({ ...QUICK, space: { ...QUICK.space, lib: "file", file: { name: "a", fingerprint: "b" } } });
    expect(file.space.lib).toBe(REVERB_Q_FILE);
  });

  for (const rate of [44_100, 48_000]) {
    it(`renders the same bits twice at ${rate} Hz, input plus tail long, wide, and ending quietly`, () => {
      const a = run(base, rate);
      const b = run({ ...base, quadReverb: structuredClone(QUICK) }, rate);
      expect(a.hash).toBe(b.hash);
      expect(a.l.length).toBe(rate / 4 + reverbTail(engine, base, rate));
      expect(a.l.some((v, i) => v !== a.r[i])).toBe(true);
      const end = a.l.slice(-rate / 20).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      expect(end).toBeLessThan(1e-3);
    });
  }

  it("gives the input back exactly at no mix, and does not use the older settings beside it", () => {
    const rate = 48_000;
    const dry = run(withQ({}, { mix: 0 }), rate);
    expect(Array.from(dry.l.subarray(0, dry.x.length))).toEqual(Array.from(dry.x));
    expect(dry.l.subarray(dry.x.length).every((v) => v === 0)).toBe(true);
    const a = run(base, rate);
    const b = run({ ...base, decayS: 9, density: 0.1, predelayMs: 300, mix: 0.2, seed: 99, quad: { ...QUAD_DEFAULT, x: 0.9 } }, rate);
    expect(b.hash).toBe(a.hash);
  });

  it("makes each engine's response once: the output stage renders again from the same blend, one engine's change makes only that one again", () => {
    const rate = 48_000;
    const q = { ...QUICK, room: { ...QUICK.room, absorb: 33 } };
    prepareQuadReverb(engine, q, rate);
    const ir = vi.spyOn(engine, "reverbQuadIr");
    const blend = vi.spyOn(engine, "reverbQuadPrepare");
    try {
      // The output stage: no engine and no blend made again.
      for (const neg of [{ mix: 0.8 }, { preMs: -50 }, { clarity: 6, holdMs: 200 }, { hp: 200, lp: 8000, width: 0.4 }]) reverbTail(engine, { ...base, quadReverb: { ...q, neg: { ...q.neg, ...neg } } }, rate);
      expect(ir).not.toHaveBeenCalled();
      expect(blend).not.toHaveBeenCalled();
      // The negotiation and the puck blend again from the same responses.
      prepareQuadReverb(engine, { ...q, neg: { ...q.neg, carve: 0.7 } }, rate);
      prepareQuadReverb(engine, { ...q, bal: { x: 0.1, y: 0.9 } }, rate);
      expect(ir).not.toHaveBeenCalled();
      expect(blend).toHaveBeenCalledTimes(2);
      // One engine's dial makes that engine again; a macro moves all four.
      prepareQuadReverb(engine, { ...q, plate: { ...q.plate, splash: 0.6 } }, rate);
      expect(ir.mock.calls.map((c) => c[0])).toEqual([2]);
      prepareQuadReverb(engine, { ...q, size: 0.2 }, rate);
      expect(ir.mock.calls.map((c) => c[0])).toEqual([2, 0, 1, 2, 3]);
    } finally {
      ir.mockRestore();
      blend.mockRestore();
    }
  });

  it("makes the Space from an impulse response in the Library, and refuses in words when it is not there", () => {
    const rate = 48_000;
    // A decaying click train, 0.3 s, as a file in Impulses/ would be once read at the project's rate.
    const f = new Float32Array(rate * 0.3);
    for (let i = 0; i < f.length; i += 480) f[i] = (1 - i / f.length) * (i % 960 === 0 ? 1 : -1);
    const buf = engine.load(f);
    try {
      const sources = new Map<string, SourceAudio>([[impulseSourceId("ir-1"), { channels: [buf] }]]);
      const file = withQ({ solo: [false, false, false, true], space: { ...QUICK.space, lib: "file", file: { name: "Clicks.wav", fingerprint: "ir-1" } } });
      const a = run(file, rate, sources);
      const b = run(file, rate, sources);
      expect(a.hash).toBe(b.hash);
      const tiled = run(withQ({ solo: [false, false, false, true] }), rate);
      expect(a.hash).not.toBe(tiled.hash);
      // Its response is the file's: the tail is about the file's 0.3 s.
      expect(reverbTail(engine, file, rate, sources)).toBeLessThan(0.3 * rate + 0.06 * rate);
      expect(() => run(file, rate)).toThrow("The Space's impulse response “Clicks.wav” is not in the Library's Impulses folder, so the Reverb cannot render.");
    } finally {
      engine.free(buf);
    }
  });

  it("an aux renders its sends through it, input plus tail long", () => {
    const rate = 48_000;
    const ok = (e: Edit): Project => {
      if (!e.ok) throw new Error(e.reason);
      return e.project;
    };
    let p = createProject(rate);
    const s = addSource(p, { name: "Click", fingerprint: "f", length: (rate / 4) as never, channels: 1 });
    p = ok(s);
    const t = addTrack(p, "Keys");
    p = ok(t);
    p = ok(placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0));
    const a = addAux(p);
    p = ok(a);
    const aux = a.ok ? a.id! : "";
    const r = addModule(p, aux, "reverb");
    p = ok(r);
    p = ok(setSend(p, t.ok ? t.id! : "", aux, 0));
    const x = new Float32Array(rate / 4);
    x[100] = 0.8;
    const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(x)] }]]);
    const m = p.auxes[0]!.modules[0] as ReverbModule;
    expect(m.quadReverb?.neg.mix).toBe(1);
    const out = renderAux(engine, p, aux, sources);
    expect(out.l.length).toBe(rate / 4 + reverbTail(engine, m, rate));
    // All reverb: nothing of the click itself at its own sample beyond what the reverb puts there.
    expect(out.l.some((v) => Math.abs(v) > 1e-4)).toBe(true);
    for (const b of sources.values()) for (const c of b.channels) engine.free(c);
  });

  it("shows its window each engine's reverb over the song and its tail, changing nothing heard", () => {
    const rate = 48_000;
    const ok = (e: Edit): Project => {
      if (!e.ok) throw new Error(e.reason);
      return e.project;
    };
    let p = createProject(rate);
    const s = addSource(p, { name: "Click", fingerprint: "f", length: (rate / 4) as never, channels: 1 });
    p = ok(s);
    const t = addTrack(p, "Keys");
    p = ok(t);
    p = ok(placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0));
    const a = addAux(p);
    p = ok(a);
    const aux = a.ok ? a.id! : "";
    const r = addModule(p, aux, "reverb");
    p = ok(r);
    const id = r.ok ? r.id! : "";
    // The Room muted: it is not heard, so it draws nothing.
    p = ok(setQuadReverb(p, aux, id, () => ({ ...QUICK, mute: [true, false, false, false], neg: { ...QUICK.neg, mix: 1 } })));
    p = ok(setSend(p, t.ok ? t.id! : "", aux, 0));
    const x = new Float32Array(rate / 4);
    for (let i = 0; i < x.length; i++) x[i] = 0.3 * engine.sine(i, 440, rate) * (i < rate / 8 ? 1 : 0);
    const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(x)] }]]);
    const looks = new Map<string, ReverbLook>();
    const out = renderAux(engine, p, aux, sources, looks);
    const plain = renderAux(engine, p, aux, sources);
    expect(engine.hash(out.l)).toBe(engine.hash(plain.l));
    const look = looks.get(id)!;
    expect(look.span).toBe(out.l.length);
    const st = look.stage!;
    expect(st.cols).toBe(Math.max(1, Math.ceil(look.span / st.step)));
    expect(st.dry.length).toBe(st.cols * REVERB_Q_STAGE_BANDS);
    expect(st.stems.map((x) => x.length)).toEqual([0, 1, 2, 3].map(() => st.dry.length));
    const sum = (a: Float32Array) => a.reduce((m, v) => m + v, 0);
    expect(sum(st.stems[0]!)).toBe(0);
    for (const e of [1, 2, 3]) expect(sum(st.stems[e]!)).toBeGreaterThan(0);
    // The input is drawn where it is: nothing in the columns after it, only the reverb.
    const lastIn = Math.ceil((rate / 8 + st.step) / st.step);
    for (let c = lastIn + 1; c < st.cols; c++) for (let b = 0; b < REVERB_Q_STAGE_BANDS; b++) expect(st.dry[c * REVERB_Q_STAGE_BANDS + b]).toBe(0);
    expect(look.report).toEqual(engine.reverbQuadReport(prepareQuadReverb(engine, p.auxes[0]!.modules[0]!.kind === "reverb" ? (p.auxes[0]!.modules[0] as ReverbModule).quadReverb! : QUICK, rate)));
    for (const b of sources.values()) for (const c of b.channels) engine.free(c);
  });

  it("on a clip, gives its window the look and what it adds, to hear alone: the render less the dry", () => {
    const rate = 48_000;
    const ok = (e: Edit): Project => {
      if (!e.ok) throw new Error(e.reason);
      return e.project;
    };
    let p = createProject(rate);
    const s = addSource(p, { name: "Gtr", fingerprint: "g", length: rate as never, channels: 1 });
    p = ok(s);
    const t = addTrack(p, "Gtr");
    p = ok(t);
    const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0, 0, rate / 2);
    p = ok(c);
    const clip = c.ok ? c.id! : "";
    const e = addEffect(p, clip, "reverb");
    p = ok(e);
    const id = e.ok ? e.id! : "";
    p = ok(setQuadReverb(p, clip, id, () => ({ ...QUICK, neg: { ...QUICK.neg, mix: 0.3 } })));
    const x = new Float32Array(rate);
    for (let i = 0; i < x.length; i++) x[i] = 0.3 * engine.sine(i, 196, rate) + 0.2 * engine.sine(i, 523, rate);
    const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(x)] }]]);
    const tr = p.tracks[0]!;
    const stats = new Map<string, ClipStats>();
    const [l] = renderClipFx(engine, p, tr, tr.clips[0]!, sources, stats)!;
    const st = stats.get(id) as ReverbQuadClipStats;
    expect(st.kind).toBe("reverb-quad");
    expect(st.length).toBe(rate / 2);
    expect(st.total).toBe(l!.length);
    expect(st.span).toBe(st.total);
    expect(st.wet[0].length).toBe(st.total);
    // Without the window asking, the same bits.
    const [l2] = renderClipFx(engine, p, tr, tr.clips[0]!, sources)!;
    expect(Array.from(l2!)).toEqual(Array.from(l!));
    // The mix less the dry at cos(π/2 · Mix) is the reverb alone, sample for sample.
    const dg = Math.cos((0.3 * Math.PI) / 2);
    let most = 0;
    let off = 0;
    for (let i = 0; i < st.total; i++) {
      most = Math.max(most, Math.abs(st.wet[0][i]!));
      // The clip's fades are its own; well inside it the dry is the source.
      const d = i < rate / 2 ? x[i]! : 0;
      if ((i > 4_800 && i < rate / 2 - 4_800) || i >= rate / 2) off = Math.max(off, Math.abs(l![i]! - dg * d - st.wet[0][i]!));
    }
    expect(most).toBeGreaterThan(0.01);
    expect(off).toBeLessThan(1e-6);
    for (const b of sources.values()) for (const ch of b.channels) engine.free(ch);
  });
});
