import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine, SPECTRAL_ROWS } from "@md/engine-wasm";
import { addEffect, removeModule as removeEffect, setSat, addSource, addTrack, checkSpectral, SPECTRAL_DEFAULTS, createProject, parseProjectFile, placeClip, projectFile, setSpectral, withHostAutoGain, type Edit, type Project } from "@md/project";
import { clipFxKey, renderClipFx, SPECTRAL_COLS, type ClipStats } from "./clipfx.ts";
import type { SourceAudio } from "./mix.ts";

// Spectral Attenuator (docs/spec/modules/spectral-attenuator.md): off (Depth 0) is a null, a
// resonance in the range is cut and one outside is not, Coupled on identical sides equals mono,
// the recipe renders the same bits twice, and every change is one step.

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

/** Seeded noise (a fixed LCG), so the test signal is the same on every run. */
function noise(n: number, seed: number): Float32Array {
  const x = new Float32Array(n);
  let s = seed >>> 0;
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0;
    x[i] = (s / 4_294_967_296 - 0.5) * 0.05;
  }
  return x;
}

/** The level of one frequency in `x` (a Goertzel over the middle second). */
function level(x: Float32Array, f: number, rate: number): number {
  const a = Math.floor(x.length / 4), b = a + rate;
  const w = (2 * Math.PI * f) / rate;
  let s1 = 0, s2 = 0;
  for (let i = a; i < b; i++) {
    const s0 = x[i]! + 2 * Math.cos(w) * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return Math.sqrt(s1 * s1 + s2 * s2 - 2 * Math.cos(w) * s1 * s2);
}

function setup(rate: number, channels: 1 | 2 = 1, tone = 5_000) {
  let p = createProject(rate);
  const s = addSource(p, { name: "Vox", fingerprint: "v", length: (rate * 3) as never, channels });
  p = ok(s);
  const t = addTrack(p, "Vox");
  p = ok(t);
  const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", Math.round(rate * 0.25), 0, rate * 2);
  p = ok(c);
  const x = noise(rate * 3, 7);
  for (let i = 0; i < x.length; i++) x[i]! += 0.2 * engine.sine(i, tone, rate) + 0.2 * engine.sine(i, 440, rate);
  const buf = engine.load(x);
  const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: channels === 2 ? [buf, engine.load(x)] : [buf] }]]);
  const clip = c.ok ? c.id! : "";
  const a = addEffect(p, clip, "spectral");
  // The module's own levels, with auto-gain off (its match is proved in fxrender.test.ts).
  return { p: withHostAutoGain(ok(a), clip, false), m: a.ok ? a.id! : "", clip, sources };
}

const cache = (p: Project, clip: string, sources: ReadonlyMap<string, SourceAudio>, stats?: Map<string, ClipStats>) => {
  const t = p.tracks[0]!;
  return renderClipFx(engine, p, t, t.clips.find((c) => c.id === clip)!, sources, stats)!;
};

/** The clip as the channel resolves it: Saturation at Eco, Mix 0, is the identity (sat.test.ts). */
const dryOf = (p: Project, clip: string, m: string, sources: ReadonlyMap<string, SourceAudio>) => {
  const plain = ok(addEffect(ok(removeEffect(p, clip, m)), clip, "sat"));
  const sid = plain.tracks[0]!.clips[0]!.effects[0]!.id;
  return cache(ok(setSat(plain, clip, sid, { quality: "eco", mix: 0 })), clip, sources);
};

describe("Spectral Attenuator on a clip", () => {
  for (const rate of [44_100, 48_000]) {
    it(`at ${rate} Hz: Depth 0 renders the clip exactly, the same length`, () => {
      const { p, m, clip, sources } = setup(rate);
      const q = ok(setSpectral(p, clip, m, { depth: 0 }));
      const [l] = cache(q, clip, sources);
      const dry = dryOf(q, clip, m, sources)[0]!;
      expect(l!.length).toBe(rate * 2);
      expect(Array.from(l!)).toEqual(Array.from(dry));
    });

    it(`at ${rate} Hz: a resonance in the range is cut, a tone below it is left alone`, () => {
      const { p, m, clip, sources } = setup(rate);
      const q = ok(setSpectral(p, clip, m, { depth: 1, sensitivity: "high" }));
      const stats = new Map<string, ClipStats>();
      const [l] = cache(q, clip, sources, stats);
      const dry = dryOf(q, clip, m, sources)[0]!;
      const cut = 20 * Math.log10(level(l!, 5_000, rate) / level(dry, 5_000, rate));
      const below = 20 * Math.log10(level(l!, 440, rate) / level(dry, 440, rate));
      expect(cut).toBeLessThan(-3);
      expect(cut).toBeGreaterThan(-12.5);
      expect(Math.abs(below)).toBeLessThan(0.05);
      const st = stats.get(m);
      if (!st || !("kind" in st) || st.kind !== "spectral") throw new Error("no Spectral Attenuator stats");
      expect(st.marks.some((x) => Math.abs(x.hz - 5_000) < 300)).toBe(true);
      expect(st.cols).toBe(SPECTRAL_COLS);
      // The artifact's pictures: the cut, and the spectrum going in and coming out, 240 rows each.
      expect(st.cut.length).toBe(SPECTRAL_COLS * SPECTRAL_ROWS);
      expect(st.specIn.length).toBe(SPECTRAL_COLS * SPECTRAL_ROWS);
      expect(st.specOut.length).toBe(SPECTRAL_COLS * SPECTRAL_ROWS);
      expect(st.ms).toBeUndefined();
    });
  }

  it("renders at 22.05 kHz, where the default range reaches past Nyquist", () => {
    const { p, clip, sources } = setup(22_050, 1, 5_000);
    const [l] = cache(p, clip, sources);
    expect(l!.length).toBe(22_050 * 2);
    expect(l!.every((v) => Number.isFinite(v))).toBe(true);
  });

  it("leaves a resonance outside the range alone", () => {
    const { p, m, clip, sources } = setup(48_000);
    const q = ok(setSpectral(p, clip, m, { depth: 1, sensitivity: "high", lo: 8_000, hi: 16_000 }));
    const [l] = cache(q, clip, sources);
    const dry = dryOf(q, clip, m, sources)[0]!;
    expect(Math.abs(20 * Math.log10(level(l!, 5_000, 48_000) / level(dry, 5_000, 48_000)))).toBeLessThan(0.2);
  });

  it("Coupled on two identical sides equals the mono result, and renders the same bits twice", () => {
    const mono = setup(48_000, 1);
    const st = setup(48_000, 2);
    const a = cache(mono.p, mono.clip, mono.sources)[0]!;
    const [l, r] = cache(st.p, st.clip, st.sources);
    expect(Array.from(l!)).toEqual(Array.from(a));
    expect(Array.from(r!)).toEqual(Array.from(a));
    const again = cache(st.p, st.clip, st.sources)[0]!;
    expect(Array.from(again)).toEqual(Array.from(l!));
  });

  it("keys the cache on its settings, refuses out-of-range values in words and round-trips the file", () => {
    const { p, m, clip } = setup(48_000);
    const t = p.tracks[0]!;
    const q = ok(setSpectral(p, clip, m, { depth: 0.8 }));
    expect(clipFxKey(p, t, t.clips[0]!, 1)).not.toBe(clipFxKey(q, q.tracks[0]!, q.tracks[0]!.clips[0]!, 1));
    const r = setSpectral(p, clip, m, { hi: 3_000 });
    expect(r.ok ? "" : r.reason).toBe("The range's high edge stays at least half as high again as its low edge.");
    expect(setSpectral(p, clip, m, { trimDb: 6 }).ok).toBe(false);
    expect(checkSpectral({ ...SPECTRAL_DEFAULTS, sharpness: 0.3 })).toBe("Sharpness is Broad, Medium or Narrow.");
    const back = parseProjectFile(JSON.stringify(projectFile("Song", 1, "", 1, q)));
    expect(back.ok && back.value.project.tracks[0]!.clips[0]!.effects[0]).toEqual(q.tracks[0]!.clips[0]!.effects[0]);
  });

  it("hears the High-End Tamer's Output trim on playback and renders version one's", () => {
    const { p, m, clip, sources } = setup(48_000);
    const key = (x: Project) => clipFxKey(x, x.tracks[0]!, x.tracks[0]!.clips[0]!, 1);
    // A version-one module: the same settings without the High-End Tamer's mode.
    const asOne = (x: Project): Project => {
      const t = x.tracks[0]!;
      const c = t.clips[0]!;
      return { ...x, tracks: [{ ...t, clips: [{ ...c, effects: c.effects.map((e) => (e.kind === "spectral" ? (({ tamer: _t, ...one }) => one)(e) : e)) }] }] };
    };
    const trimmed = ok(setSpectral(p, clip, m, { trimDb: -3 }));
    expect(key(trimmed)).toBe(key(p));
    expect(Array.from(cache(trimmed, clip, sources)[0]!)).toEqual(Array.from(cache(p, clip, sources)[0]!));
    expect(key(asOne(trimmed))).not.toBe(key(asOne(p)));
    const one = cache(asOne(p), clip, sources)[0]!;
    const oneTrim = cache(asOne(trimmed), clip, sources)[0]!;
    const g = 10 ** (-3 / 20);
    let worst = 0;
    for (let i = 0; i < one.length; i++) worst = Math.max(worst, Math.abs(oneTrim[i]! - one[i]! * g));
    expect(worst).toBeLessThan(1e-6);
    // The mode is part of the recipe; the window's render time is measured only when asked.
    expect(key(ok(setSpectral(p, clip, m, { tamer: { mode: "live" } })))).not.toBe(key(p));
    const stats = new Map<string, ClipStats>();
    let now = 100;
    const t = p.tracks[0]!;
    renderClipFx(engine, p, t, t.clips[0]!, sources, stats, undefined, () => (now += 250));
    const st = stats.get(m);
    expect(st && "kind" in st && st.kind === "spectral" ? st.ms : null).toBe(250);
  });
});
