import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addModule, addSource, addTrack, createProject, parseProject, placeClip, setCurve, setEqBands, setModuleAutoGain, setModuleBypass, setUtility, type Edit, type Project } from "@md/project";
import { LiveChains } from "./chains.ts";
import { renderMix, type SourceAudio } from "./mix.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

const RATE = 48_000;

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

function setup(len = RATE * 2) {
  let p = createProject(RATE);
  const s = addSource(p, { name: "Bass", fingerprint: "f", length: len as never, channels: 2 });
  p = ok(s);
  const t = addTrack(p, "Bass");
  p = ok(t);
  p = ok(placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0));
  const l = new Float32Array(len);
  const r = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    l[i] = 0.5 * engine.sine(i, 220, RATE);
    r[i] = 0.3 * engine.sine(i, 3_000, RATE);
  }
  const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(l), engine.load(r)] }]]);
  return { p, track: t.ok ? t.id! : "", sources };
}

function withModules(p: Project, track: string): { p: Project; eq: string; comp: string } {
  const e = addModule(p, track, "eq");
  let q = ok(e);
  q = ok(setEqBands(q, track, e.ok ? e.id! : "", [{ kind: "peaking", freq: 3_000, q: 1, gainDb: 6, on: true }]));
  const c = addModule(q, track, "comp");
  q = ok(c);
  q = ok(setCurve(q, track, c.ok ? c.id! : "", [{ in: -60, out: -60 }, { in: -20, out: -20 }, { in: 0, out: -13 }]));
  return { p: q, eq: e.ok ? e.id! : "", comp: c.ok ? c.id! : "" };
}

describe("auto-gain on the Desk (owner's notes, 2026-12-10)", () => {
  const loud = (a: { l: Float32Array; r: Float32Array }, from: number) => {
    const l = engine.load(a.l.slice(from) as Float32Array<ArrayBuffer>);
    const r = engine.load(a.r.slice(from) as Float32Array<ArrayBuffer>);
    try {
      return engine.integratedLoudness(l, r, RATE);
    } finally {
      engine.free(l);
      engine.free(r);
    }
  };

  it("a new EQ has it on: a 12 dB boost is heard at the channel's own loudness; off, 12 LU louder", () => {
    const { p, track, sources } = setup(RATE * 6);
    const e = addModule(p, track, "eq");
    const id = e.ok ? e.id! : "";
    expect(ok(e).tracks[0]!.modules[0]!).toMatchObject({ kind: "eq", autoGain: true });
    const on = ok(setEqBands(ok(e), track, id, [{ kind: "peaking", freq: 220, q: 1, gainDb: 12, on: true }, { kind: "peaking", freq: 3_000, q: 1, gainDb: 12, on: true }]));
    const off = ok(setModuleAutoGain(on, track, id, false));
    expect(off.tracks[0]!.modules[0]!).not.toHaveProperty("autoGain");
    const dry = loud(renderMix(engine, p, sources, 0, RATE * 6), RATE * 3);
    const matched = loud(renderMix(engine, on, sources, 0, RATE * 6), RATE * 3);
    const boosted = loud(renderMix(engine, off, sources, 0, RATE * 6), RATE * 3);
    expect(Math.abs(matched - dry)).toBeLessThan(0.3);
    expect(boosted - dry).toBeGreaterThan(11);
    // The setting is kept in the file; a project from before has it off.
    const back = parseProject(JSON.parse(JSON.stringify(on)));
    expect(back.ok && back.value.tracks[0]!.modules[0]!).toMatchObject({ autoGain: true });
    const { autoGain: _a, ...old } = on.tracks[0]!.modules[0]! as { autoGain?: boolean };
    const before = parseProject(JSON.parse(JSON.stringify({ ...on, tracks: [{ ...on.tracks[0]!, modules: [old] }] })));
    expect(before.ok && before.value.tracks[0]!.modules[0]!).not.toHaveProperty("autoGain");
  });

  it("the compressor's auto-gain makes up what it takes away, and its window reads it back", () => {
    const { p, track, sources } = setup(RATE * 6);
    const c = addModule(p, track, "comp");
    const q = ok(setCurve(ok(c), track, c.ok ? c.id! : "", [{ in: -60, out: -60 }, { in: -30, out: -30 }, { in: 0, out: -20 }]));
    const chains = new LiveChains(engine, RATE);
    try {
      const out = renderMix(engine, q, sources, 0, RATE * 6, { chains });
      const dry = loud(renderMix(engine, p, sources, 0, RATE * 6), RATE * 3);
      expect(Math.abs(loud(out, RATE * 3) - dry)).toBeLessThan(0.5);
      expect(chains.autoGainDb(track, 0)).toBeGreaterThan(3);
    } finally {
      chains.dispose();
    }
  });

  it("a change of setting while playing is matched again at once, not heard as louder", () => {
    const { p, track, sources } = setup(RATE * 8);
    const e = addModule(p, track, "eq");
    const id = e.ok ? e.id! : "";
    const six = ok(setEqBands(ok(e), track, id, [{ kind: "peaking", freq: 220, q: 1, gainDb: 6, on: true }]));
    const twelve = ok(setEqBands(six, track, id, [{ kind: "peaking", freq: 220, q: 1, gainDb: 12, on: true }]));
    const chains = new LiveChains(engine, RATE);
    try {
      // Played in blocks, as the worklet asks for them; the boost goes from 6 to 12 dB at 3 s.
      const l = new Float32Array(RATE * 8);
      const r = new Float32Array(RATE * 8);
      for (let at = 0; at < RATE * 8; at += 4_800) {
        const b = renderMix(engine, at < RATE * 3 ? six : twelve, sources, at, 4_800, { chains });
        l.set(b.l, at);
        r.set(b.r, at);
      }
      const dry = loud(renderMix(engine, p, sources, 0, RATE * 8), RATE * 5);
      expect(Math.abs(loud({ l, r }, RATE * 5) - dry)).toBeLessThan(0.3);
    } finally {
      chains.dispose();
    }
  });
});

describe("live chains", () => {
  it("Utility at 0 dB, and a bypassed EQ and compressor, leave the mix bit-identical", () => {
    const { p, track, sources } = setup();
    const plain = renderMix(engine, p, sources, 0, RATE);
    const m = withModules(ok(setUtility(ok(setUtility(p, track, { db: 3 })), track, { db: 0 })), track);
    let q = ok(setModuleBypass(m.p, track, m.eq, true));
    q = ok(setModuleBypass(q, track, m.comp, true));
    const out = renderMix(engine, q, sources, 0, RATE);
    expect(engine.hash(out.l)).toBe(engine.hash(plain.l));
    expect(engine.hash(out.r)).toBe(engine.hash(plain.r));
  });

  it("Utility at +6 dB raises the mix by 6 dB", () => {
    const { p, track, sources } = setup();
    const plain = renderMix(engine, p, sources, 0, 4_800);
    const up = renderMix(engine, ok(setUtility(p, track, { db: 6 })), sources, 0, 4_800);
    const i = 1_234;
    expect(20 * Math.log10(up.l[i]! / plain.l[i]!)).toBeCloseTo(6, 4);
  });

  it("playback in blocks carries the chain's state and matches one long render", () => {
    const { p, track, sources } = setup();
    const q = withModules(p, track).p;
    const whole = renderMix(engine, q, sources, 0, RATE * 2);
    const chains = new LiveChains(engine, RATE);
    const l = new Float32Array(RATE * 2);
    const block = 2_400;
    for (let at = 0; at < RATE * 2; at += block) l.set(renderMix(engine, q, sources, at, block, { chains }).l, at);
    chains.dispose();
    expect(engine.hash(l)).toBe(engine.hash(whole.l));
  });

  it("the EQ and the compressor change the sound, and the same recipe renders the same bits twice", () => {
    const { p, track, sources } = setup();
    const q = withModules(p, track).p;
    const a = renderMix(engine, q, sources, 0, RATE);
    const b = renderMix(engine, q, sources, 0, RATE);
    expect(engine.hash(a.r)).toBe(engine.hash(b.r));
    expect(engine.hash(a.r)).not.toBe(engine.hash(renderMix(engine, p, sources, 0, RATE).r));
  });

  it("a muted strip's chain keeps running, so unmuting sounds as if it never stopped", () => {
    const { p, track, sources } = setup();
    const q = withModules(p, track).p;
    const muted = { ...q, tracks: q.tracks.map((t) => ({ ...t, mute: true })) };
    const whole = renderMix(engine, q, sources, 0, RATE);
    const chains = new LiveChains(engine, RATE);
    renderMix(engine, muted, sources, 0, RATE / 2, { chains });
    const after = renderMix(engine, q, sources, RATE / 2, RATE / 2, { chains });
    chains.dispose();
    expect(engine.hash(after.l)).toBe(engine.hash(whole.l.slice(RATE / 2)));
  });

  it("a settings change keeps the state of modules that stay in place", () => {
    const { p, track, sources } = setup();
    const m = withModules(p, track);
    const chains = new LiveChains(engine, RATE);
    renderMix(engine, m.p, sources, 0, RATE, { chains });
    const g1 = chains.compGain(track, 1);
    expect(g1).toBeLessThan(-0.5); // the loud tone is being compressed
    const q = ok(setEqBands(m.p, track, m.eq, [{ kind: "peaking", freq: 3_000, q: 1, gainDb: 5.5, on: true }]));
    renderMix(engine, q, sources, RATE, 128, { chains });
    expect(Math.abs(chains.compGain(track, 1) - g1)).toBeLessThan(0.5); // no restart from 0 dB
    chains.dispose();
  });
});
