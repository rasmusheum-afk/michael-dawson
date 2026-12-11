// Playback of the Master EQ window's audition, and of a master render that arrives while the song
// plays (docs/spec/modules/master-eq.md; owner's notes, 2026-12-10: "All FX should closely match
// their corresponding artifacts both in processing and interface"). With neither, playback is as
// it was. Original plays the mix before the master; What changed plays the master's render scaled
// back by the gain it added after the EQ, less the mix before it (the artifact's difference); a
// new render, or none, crossfades in where playback is over the switch length, and so does a
// change of what is heard. Playback only: nothing here is rendered into a bounce.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addSource, addTrack, createProject, placeClip, type Edit, type OutFormat, type Project } from "@md/project";
import { LiveChains } from "./chains.ts";
import { NO_FORMAT_GAINS } from "./formatgains.ts";
import { renderMix, type SourceAudio } from "./mix.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

let RATE = 48_000;
let N = RATE;
const FROM = 9_600;
const LEN = 4_800;

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

/** A one-second song: a 100 Hz sine at half scale on one channel. */
function setup(): { p: Project; sources: Map<string, SourceAudio> } {
  let p = createProject(RATE);
  const s = addSource(p, { name: "Bass", fingerprint: "f", length: N as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Bass");
  p = ok(t);
  p = ok(placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0));
  const a = new Float32Array(N);
  for (let i = 0; i < N; i++) a[i] = 0.5 * engine.sine(i, 100, RATE);
  return { p, sources: new Map([[s.ok ? s.id! : "", { channels: [engine.load(a)] }]]) };
}

/** A master render over the whole song, indexed by project sample. */
const render = (hz: number, g: number): { l: Float32Array; r: Float32Array } => ({
  l: Float32Array.from({ length: N }, (_, i) => g * engine.sine(i, hz, RATE)),
  r: Float32Array.from({ length: N }, (_, i) => 0.8 * g * engine.sine(i, hz * 1.5, RATE)),
});

describe("the Master EQ window's playback", () => {
  it("plays the master's render exactly as before when nothing is auditioned or switching", () => {
    const { p, sources } = setup();
    const m = render(440, 0.3);
    const plain = renderMix(engine, p, sources, FROM, LEN, { master: m });
    expect(engine.hash(plain.l)).toBe(engine.hash(m.l.slice(FROM, FROM + LEN)));
    expect(engine.hash(plain.r)).toBe(engine.hash(m.r.slice(FROM, FROM + LEN)));
    // The audition's own path at EQ (the render, nothing of the mix before it) is the same.
    const eq = renderMix(engine, p, sources, FROM, LEN, { master: m, audition: { wet: 1, dry: 0 } });
    expect(engine.hash(eq.l)).toBe(engine.hash(plain.l));
    expect(engine.hash(eq.r)).toBe(engine.hash(plain.r));
  });

  it("plays the mix before the master for Original", () => {
    const { p, sources } = setup();
    const before = renderMix(engine, p, sources, FROM, LEN, { premaster: true });
    const original = renderMix(engine, p, sources, FROM, LEN, { master: render(440, 0.3), audition: { wet: 0, dry: 1 } });
    expect(engine.hash(original.l)).toBe(engine.hash(before.l));
    expect(engine.hash(original.r)).toBe(engine.hash(before.r));
  });

  it("plays the render scaled back by the gain added after the EQ, less the mix before it, for What changed", () => {
    const { p, sources } = setup();
    const m = render(440, 0.3);
    const before = renderMix(engine, p, sources, FROM, LEN, { premaster: true });
    // A render 6.02 dB up (Match loudness and Output): k = 2.
    const changed = renderMix(engine, p, sources, FROM, LEN, { master: m, audition: { wet: 0.5, dry: -1 } });
    for (let i = 0; i < LEN; i++) {
      expect(changed.l[i]).toBe(Math.fround(0.5 * m.l[FROM + i]! - before.l[i]!));
      expect(changed.r[i]).toBe(Math.fround(0.5 * m.r[FROM + i]! - before.r[i]!));
    }
    // With no master render, the difference is silence.
    const none = renderMix(engine, p, sources, FROM, LEN, { audition: { wet: 0, dry: 0 } });
    expect(Math.max(...none.l.map(Math.abs), ...none.r.map(Math.abs))).toBe(0);
  });

  it("crossfades to a render that arrives while the song plays, from the one heard before", () => {
    const { p, sources } = setup();
    const was = render(440, 0.3);
    const now = render(660, 0.2);
    const fade = engine.switchLength(RATE);
    const since = FROM + 1_000;
    const out = renderMix(engine, p, sources, FROM, LEN, { master: now, masterWas: { audio: was, since } });
    for (let i = 0; i < 1_000; i++) expect(out.l[i]).toBe(was.l[FROM + i]);
    for (let i = 1_000 + fade; i < LEN; i++) expect(out.l[i]).toBe(now.l[FROM + i]);
    // In between, a blend of the two, never either alone.
    let mixed = 0;
    for (let i = 1_001; i < 1_000 + fade - 1; i++) if (out.l[i] !== was.l[FROM + i] && out.l[i] !== now.l[FROM + i]) mixed++;
    expect(mixed).toBeGreaterThan(fade * 0.9);
    // From the mix before the master (no render heard yet), the same.
    const before = renderMix(engine, p, sources, FROM, LEN, { premaster: true });
    const first = renderMix(engine, p, sources, FROM, LEN, { master: now, masterWas: { audio: null, since } });
    for (let i = 0; i < 1_000; i++) expect(first.r[i]).toBe(before.r[i]);
    for (let i = 1_000 + fade; i < LEN; i++) expect(first.r[i]).toBe(now.r[FROM + i]);
  });

  it("glides from what was heard to what is heard over the switch length", () => {
    const { p, sources } = setup();
    const m = render(440, 0.3);
    const before = renderMix(engine, p, sources, FROM, LEN, { premaster: true });
    const fade = engine.switchLength(RATE);
    const out = renderMix(engine, p, sources, FROM, LEN, { master: m, audition: { wet: 0, dry: 1, was: { wet: 1, dry: 0, since: FROM + 500 } } });
    for (let i = 0; i < 500; i++) expect(out.l[i]).toBe(m.l[FROM + i]);
    for (let i = 500 + fade; i < LEN; i++) expect(out.l[i]).toBe(before.l[i]);
  });

  it("keeps what each format is heard with while it fades out of a switch of format", () => {
    const { p, sources } = setup();
    const B = 128;
    const SW = 40 * B;
    const masters = new Map<OutFormat, { l: Float32Array; r: Float32Array }>([["stereo", render(440, 0.3)], ["mono", render(660, 0.25)]]);
    const run = (opts: (f: OutFormat) => Parameters<typeof renderMix>[5]) => {
      const chains = new LiveChains(engine, RATE);
      const out = new Float32Array(RATE / 2);
      for (let at = 0; at < out.length; at += B) {
        const f: OutFormat = at < SW ? "stereo" : "mono";
        chains.useFormats({ ...NO_FORMAT_GAINS, format: f });
        out.set(renderMix(engine, { ...p, outFormat: f }, sources, at, Math.min(B, out.length - at), { chains, ...opts(f) }).l, at);
      }
      chains.dispose();
      return out;
    };
    // Original on in both formats: the mix before the master throughout, through the switch too.
    const before = run(() => ({ premaster: true }));
    const original = { wet: 0, dry: 1 };
    const kept = run((f) => ({ master: masters.get(f)!, masters, audition: original, auditions: new Map([["stereo", original], ["mono", original]]) }));
    expect(engine.hash(kept)).toBe(engine.hash(before));
    // Without what the fading format was heard with, it would play its render there: a jump.
    const lost = run((f) => ({ master: masters.get(f)!, masters, audition: original }));
    let jump = 0;
    for (let t = SW; t < SW + B; t++) jump = Math.max(jump, Math.abs(lost[t]! - before[t]!));
    expect(jump).toBeGreaterThan(0.05);
  });

  it("does the same at 44.1 kHz, its switch 882 samples long", () => {
    const was = RATE;
    RATE = 44_100;
    N = RATE;
    try {
      const { p, sources } = setup();
      const fade = engine.switchLength(RATE);
      expect(fade).toBe(882);
      const m = render(440, 0.3);
      const before = renderMix(engine, p, sources, FROM, LEN, { premaster: true });
      const out = renderMix(engine, p, sources, FROM, LEN, { master: m, audition: { wet: 0, dry: 1, was: { wet: 1, dry: 0, since: FROM + 500 } } });
      for (let i = 0; i < 500; i++) expect(out.l[i]).toBe(m.l[FROM + i]);
      for (let i = 500 + fade; i < LEN; i++) expect(out.l[i]).toBe(before.l[i]);
      const glide = renderMix(engine, p, sources, FROM, LEN, { master: m, masterWas: { audio: null, since: FROM + 500 } });
      for (let i = 500 + fade; i < LEN; i++) expect(glide.r[i]).toBe(m.r[FROM + i]);
    } finally {
      RATE = was;
      N = was;
    }
  });
});
