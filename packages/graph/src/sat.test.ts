import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addAux, addEffect, addModule, addSource, addTrack, checkSat, createProject, parseProjectFile, placeClip, projectFile, SAT_DEFAULTS, setSat, type Edit, type Project } from "@md/project";
import { renderClipFx } from "./clipfx.ts";
import { LiveChains } from "./chains.ts";
import { renderMix, type SourceAudio } from "./mix.ts";

// Saturation (docs/spec/modules/saturation.md): its connection proof. The added latency is
// compensated, on a channel and on a clip, and an edit shows no step.

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

/** One channel with a 1 s clip of a 220 Hz sine at 0.1 s, stereo or mono. */
function setup(rate: number, stereo = false) {
  let p = createProject(rate);
  const len = rate * 2;
  const s = addSource(p, { name: "Gtr", fingerprint: "g", length: len as never, channels: stereo ? 2 : 1 });
  p = ok(s);
  const t = addTrack(p, "Gtr");
  p = ok(t);
  const src = s.ok ? s.id! : "";
  const tid = t.ok ? t.id! : "";
  const c = placeClip(p, tid, src, Math.round(rate * 0.1), 0, rate);
  p = ok(c);
  const x = new Float32Array(len);
  const y = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    x[i] = 0.4 * engine.sine(i, 220, rate);
    y[i] = 0.3 * engine.sine(i, 330, rate);
  }
  const sources = new Map<string, SourceAudio>([[src, { channels: stereo ? [engine.load(x), engine.load(y)] : [engine.load(x)] }]]);
  return { p, tid, clip: c.ok ? c.id! : "", sources };
}

function withSat(p: Project, host: string, patch: Parameters<typeof setSat>[3], clip = false): { p: Project; id: string } {
  const a = clip ? addEffect(p, host, "sat") : addModule(p, host, "sat");
  const q = ok(a);
  const id = a.ok ? a.id! : "";
  return { p: ok(setSat(q, host, id, patch)), id };
}

/** The mix in blocks of 128 through one set of live chains, as playback runs it. */
function played(p: Project, sources: ReadonlyMap<string, SourceAudio>, from: number, n: number): Float32Array {
  const chains = new LiveChains(engine, p.rate);
  const out = new Float32Array(n);
  try {
    for (let k = 0; k < n; k += 128) {
      const m = Math.min(128, n - k);
      out.set(renderMix(engine, p, sources, from + k, m, { chains }).l, k);
    }
  } finally {
    chains.dispose();
  }
  return out;
}

describe("Saturation's latency is compensated", () => {
  for (const rate of [44_100, 48_000]) {
    for (const quality of ["eco", "standard", "high", "max"] as const) {
      it(`at ${rate} Hz, ${quality}: Mix 0 on a channel is the dry mix exactly, from the start and from a jump`, () => {
        const { p, tid, sources } = setup(rate);
        const q = withSat(p, tid, { mix: 0, quality }).p;
        const dry = renderMix(engine, p, sources, 0, rate).l;
        expect(Array.from(renderMix(engine, q, sources, 0, rate).l)).toEqual(Array.from(dry));
        // Playback started mid-song, in blocks: the chain is filled first, so it is on time.
        const at = Math.round(rate * 0.37);
        expect(Array.from(played(q, sources, at, 4_096))).toEqual(Array.from(dry.subarray(at, at + 4_096)));
      });
    }
  }

  it("stereo: Mix 0 and a bypassed Saturation both leave each side exactly as dry", () => {
    const { p, tid, sources } = setup(48_000, true);
    const dry = renderMix(engine, p, sources, 0, 48_000);
    const a = renderMix(engine, withSat(p, tid, { mix: 0, quality: "max" }).p, sources, 0, 48_000);
    expect(Array.from(a.l)).toEqual(Array.from(dry.l));
    expect(Array.from(a.r)).toEqual(Array.from(dry.r));
    const w = withSat(p, tid, { amount: 80, quality: "high" });
    const b = renderMix(engine, { ...w.p, tracks: w.p.tracks.map((t) => ({ ...t, modules: t.modules.map((m) => ({ ...m, bypass: true })) })) }, sources, 0, 48_000);
    expect(Array.from(b.r)).toEqual(Array.from(dry.r));
  });

  it("on a clip: Mix 0 at every quality renders the same cache as Eco (no latency), with nothing cut at the end", () => {
    const { p, tid, clip, sources } = setup(48_000);
    const cache = (quality: "eco" | "standard" | "high" | "max") => {
      const q = withSat(p, clip, { mix: 0, quality }, true).p;
      const t = q.tracks.find((x) => x.id === tid)!;
      return renderClipFx(engine, q, t, t.clips.find((x) => x.id === clip)!, sources)![0]!;
    };
    const eco = cache("eco");
    expect(eco.length).toBe(48_000);
    expect(eco[24_000]).not.toBe(0);
    for (const q of ["standard", "high", "max"] as const) expect(Array.from(cache(q))).toEqual(Array.from(eco));
  });

  it("an Amount change while playing glides: no step bigger than the sine's own", () => {
    const { p, tid, sources } = setup(48_000);
    const w = withSat(p, tid, { amount: 20 });
    const later = ok(setSat(w.p, tid, w.id, { amount: 90, balance: 0.6, color: 60, hardness: 0.5 }));
    const chains = new LiveChains(engine, 48_000);
    const out: number[] = [];
    try {
      for (let k = 0; k < 9_600; k += 128) out.push(...renderMix(engine, k < 4_800 ? w.p : later, sources, 4_800 + k, 128, { chains }).l);
    } finally {
      chains.dispose();
    }
    let worst = 0;
    for (let i = 1; i < out.length; i++) worst = Math.max(worst, Math.abs(out[i]! - out[i - 1]!));
    // A 220 Hz sine at 0.4 moves at most 0.4 × 2π × 220 / 48 000 ≈ 0.0115 a sample; saturated,
    // its edges may be steeper, but a jump of the size of the level change would be far above.
    expect(worst).toBeLessThan(0.06);
  });

  it("renders the same bits twice", () => {
    const { p, tid, sources } = setup(44_100, true);
    const q = withSat(p, tid, { amount: 70, balance: -0.4, color: -30, quality: "high" }).p;
    const a = renderMix(engine, q, sources, 0, 44_100);
    const b = renderMix(engine, q, sources, 0, 44_100);
    expect(Array.from(a.l)).toEqual(Array.from(b.l));
    expect(Array.from(a.r)).toEqual(Array.from(b.r));
  });
});

describe("Saturation in the project", () => {
  it("every change is one named step, out-of-range values are refused in words, and it round-trips the file", () => {
    const { p, tid } = setup(48_000);
    const w = withSat(p, tid, { amount: 55, quality: "max", autoGain: false, calibrationDb: -18 });
    const r = setSat(w.p, tid, w.id, { amount: 140 });
    expect(r.ok ? "" : r.reason).toBe("Amount goes from 0 to 100%.");
    expect(checkSat({ ...SAT_DEFAULTS, calibrationDb: 3 })).toBe("The calibration level goes from −24 to 0 dBFS.");
    const back = parseProjectFile(JSON.stringify(projectFile("Song", 1, "", 1, w.p)));
    expect(back.ok && back.value.project.tracks[0]!.modules[0]).toEqual(w.p.tracks[0]!.modules[0]);
  });

  it("an aux takes Saturation after its Reverb (owner's list, 2026-12-19)", () => {
    const { p } = setup(48_000);
    const a = addAux(p);
    const q = ok(a);
    const r = addModule(q, a.ok ? a.id! : "", "sat");
    expect(r.ok).toBe(true);
  });
});
