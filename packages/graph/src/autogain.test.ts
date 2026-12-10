import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addModule, addSource, addTrack, createProject, placeClip, setCurve, setEqBands, type Edit, type Project } from "@md/project";
import { autoGainKey, measureAutoGains } from "./autogain.ts";
import { LiveChains } from "./chains.ts";
import { renderRange } from "./export.ts";
import { freeTrack, renderChannel, renderMix, renderTrack, type SourceAudio } from "./mix.ts";

// Auto-gain measured over the whole song (owner's notes, 2026-12-10; the owner's LUFS compressor
// artifact): one gain per setting, sqrt(ΣE_in / ΣE_out), used as it is by playback and renders.

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});
afterEach(() => {
  LiveChains.autoGains = new Map();
});

const RATE = 48_000;

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

/** One mono channel: a loud passage, then one 30 dB quieter, `secs` each. */
function setup(secs = 3) {
  const len = RATE * secs * 2;
  let p = createProject(RATE);
  const s = addSource(p, { name: "Vox", fingerprint: "v", length: len as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Vox");
  p = ok(t);
  p = ok(placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0));
  const x = new Float32Array(len);
  for (let i = 0; i < len; i++) x[i] = (i < len / 2 ? 0.5 : 0.5 / 31.6) * engine.sine(i, 330, RATE);
  const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(x)] }]]);
  return { p, track: t.ok ? t.id! : "", sources, len };
}

/** A compressor that holds everything above −30 LUFS at 4:1, auto-gain on (a new one has it). */
function squeezed(p: Project, track: string): { p: Project; id: string } {
  const c = addModule(p, track, "comp");
  const q = ok(setCurve(ok(c), track, c.ok ? c.id! : "", [{ in: -60, out: -60 }, { in: -30, out: -30 }, { in: 0, out: -22.5 }]));
  return { p: q, id: c.ok ? c.id! : "" };
}

const lufs = (l: Float32Array, r: Float32Array, from: number, to: number) => {
  const a = engine.load(l.slice(from, to) as Float32Array<ArrayBuffer>);
  const b = engine.load(r.slice(from, to) as Float32Array<ArrayBuffer>);
  try {
    return engine.integratedLoudness(a, b, RATE);
  } finally {
    engine.free(a);
    engine.free(b);
  }
};

/** Playback from `from`, in the worklet's blocks, with fresh chains given the values. */
function play(p: Project, sources: ReadonlyMap<string, SourceAudio>, values: ReturnType<typeof measureAutoGains>, from: number, to: number) {
  const chains = new LiveChains(engine, RATE);
  chains.useAutoGains(values, p);
  const l = new Float32Array(to - from);
  const r = new Float32Array(to - from);
  try {
    for (let at = from; at < to; at += 4_800) {
      const n = Math.min(4_800, to - at);
      const b = renderMix(engine, p, sources, at, n, { chains });
      l.set(b.l, at - from);
      r.set(b.r, at - from);
    }
  } finally {
    chains.dispose();
  }
  return { l, r };
}

describe("auto-gain measured over the whole song", () => {
  it("is sqrt(ΣE_in / ΣE_out) of the module over the whole song, as in the owner's artifact", () => {
    const { p, track, sources, len } = setup();
    const e = addModule(p, track, "eq");
    const q = ok(setEqBands(ok(e), track, e.ok ? e.id! : "", [{ kind: "peaking", freq: 330, q: 1, gainDb: 12, on: true }]));
    expect(autoGainKey(p, engine.version)).toBeNull();
    expect(autoGainKey(q, engine.version)).not.toBeNull();
    const values = measureAutoGains(engine, q, sources);
    // The module alone, auto-gain off, over the same span: its input and its output.
    const off = { ...q, tracks: q.tracks.map((t) => ({ ...t, modules: t.modules.map((m) => ({ ...m, autoGain: false })) })) } as Project;
    const chains = new LiveChains(engine, RATE);
    chains.sync(off);
    const dry = renderTrack(engine, off, off.tracks[0]!, sources, 0, len);
    const wet = renderChannel(engine, off, off.tracks[0]!, sources, chains, 0, len);
    try {
      const want = 10 * Math.log10(engine.kEnergy(dry.l, null, RATE) / engine.kEnergy(wet.l, null, RATE));
      expect(values.get(e.ok ? e.id! : "")!.db).toBeCloseTo(want, 6);
      expect(want).toBeLessThan(-11);
    } finally {
      freeTrack(engine, dry);
      freeTrack(engine, wet);
      chains.dispose();
    }
  });

  it("keeps the compressor's leveling, starts at its gain, and a quiet passage plays alike wherever Play starts", () => {
    const { p, track, sources, len } = setup();
    const { p: q, id } = squeezed(p, track);
    const values = measureAutoGains(engine, q, sources);
    const g = values.get(id)!.db;
    expect(g).toBeGreaterThan(3);
    const whole = play(q, sources, values, 0, len);
    // Off, for the difference the compressor makes on its own.
    const bare = play({ ...q, tracks: q.tracks.map((t) => ({ ...t, modules: t.modules.map((m) => ({ ...m, autoGain: false })) })) } as Project, sources, new Map(), 0, len);
    const half = len / 2;
    const gap = (x: { l: Float32Array; r: Float32Array }) => lufs(x.l, x.r, RATE, half) - lufs(x.l, x.r, half + RATE, len);
    // One gain: the loud and the quiet passage stay as far apart as the compressor left them.
    expect(Math.abs(gap(whole) - gap(bare))).toBeLessThan(0.01);
    // From the first sample: the start is the module's output times that gain, no glide up.
    expect(whole.l[100]! / bare.l[100]!).toBeCloseTo(10 ** (g / 20), 4);
    // Play pressed inside the quiet passage hears it as loud as playing into it did.
    const inside = play(q, sources, values, half + RATE / 2, len);
    expect(Math.abs(lufs(inside.l, inside.r, RATE / 2, inside.l.length) - lufs(whole.l, whole.r, half + RATE, len))).toBeLessThan(0.05);
  });

  it("an export is what playback played, bit for bit", async () => {
    const { p, track, sources, len } = setup(2);
    const { p: q } = squeezed(p, track);
    const values = measureAutoGains(engine, q, sources);
    const heard = play(q, sources, values, 0, len);
    LiveChains.autoGains = values;
    const out = await renderRange(engine, q, sources, new Map(), 0, len);
    expect(engine.hash(out!.l)).toBe(engine.hash(heard.l));
    expect(engine.hash(out!.r)).toBe(engine.hash(heard.r));
  });
});
