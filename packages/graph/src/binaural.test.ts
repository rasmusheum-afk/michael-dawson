// Phase 6 proofs for PAN+ (game plan, P6; build prompt §12): all three bounces render, the same
// recipe renders identical bits twice, and the gap between the stand-in and the final binaural
// render is measured (written to docs/spec/gaps.md for the owner to accept or reject).
import { beforeAll, describe, expect, it } from "vitest";
import { BINAURAL_DEFAULTS, compileEngine, Engine } from "@md/engine-wasm";
import { setPan, addSource, addTrack, createProject, placeClip, projectLength, setFormat, setPlace, type Edit, type OutFormat, type Project } from "@md/project";
import { renderMix, type SourceAudio } from "./mix.ts";
import { binauralKey, binauralParams, renderBinaural } from "./binaural.ts";
import { exportEnd } from "./export.ts";
import { binNode, ProjectGraph } from "./project-graph.ts";
import { LiveChains } from "./chains.ts";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

/** A broad test signal through the engine's own sine: 24 partials from 100 Hz to 12 kHz. */
function broad(rate: number, seconds: number): Float32Array {
  const n = Math.round(rate * seconds);
  const a = new Float32Array(n);
  for (let k = 0; k < 24; k++) {
    const f = 100 * Math.pow(120, k / 23);
    for (let i = 0; i < n; i++) a[i]! += 0.03 * engine.sine(i + k * 97, f, rate);
  }
  return a;
}

/** The 24 partials of `broad`. */
const PARTIALS = Array.from({ length: 24 }, (_, k) => 100 * Math.pow(120, k / 23));

/** One partial's power in a signal, in dB (a single-frequency transform under a Hann window). */
function partialDb(x: Float32Array, f: number, rate: number): number {
  let re = 0;
  let im = 0;
  const n = x.length;
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / n);
    const a = (2 * Math.PI * f * i) / rate;
    re += x[i]! * w * Math.cos(a);
    im += x[i]! * w * Math.sin(a);
  }
  return 10 * Math.log10(re * re + im * im + 1e-30);
}

function setup(rate: number, format: OutFormat, az = 60) {
  let p = createProject(rate);
  const s = addSource(p, { name: "Bell", fingerprint: "b", length: (rate * 2) as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Bell");
  p = ok(t);
  const strip = t.ok ? t.id! : "";
  // These tests were written with the artifact's room (20 %), as channels had it before
  // revision 7 took it out of new ones.
  p = { ...p, tracks: p.tracks.map((x) => (x.panPlus ? { ...x, panPlus: (({ doppler: _d, ...rest }) => ({ ...rest, room: 0.2 }))(x.panPlus) } : x)) };
  p = ok(placeClip(p, strip, s.ok ? s.id! : "", 0));
  // Linked to the pan where the pan reaches (±90°), so Stereo leans the same way; beyond, the
  // angle is set on its own.
  p = ok(Math.abs(az) <= 90 ? (az === 0 ? { ok: true, project: p } as Edit : setPan(p, strip, az / 90)) : setPlace(p, strip, { az }));
  if (format !== "stereo") p = ok(setFormat(p, format));
  const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(broad(rate, 2))] }]]);
  return { p, strip, sources };
}

const power = (x: Float32Array, a: number, b: number) => {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i]! * x[i]!;
  return s / (b - a);
};
const db = (x: number) => 10 * Math.log10(x);

describe("PAN+ on the graph", () => {
  for (const rate of [44_100, 48_000]) {
    it(`renders all three bounces at ${rate} Hz, the same bits twice`, () => {
      const n = rate; // one second from 0.5 s
      const from = Math.round(rate / 2);
      const out: Record<string, { l: Float32Array; r: Float32Array }> = {};
      for (const f of ["mono", "stereo", "binaural"] as const) {
        const { p, strip, sources } = setup(rate, f);
        const binaural = f === "binaural" ? new Map([[strip, renderBinaural(engine, p, p.tracks[0]!, sources)]]) : undefined;
        const a = renderMix(engine, p, sources, from, n, binaural ? { binaural } : {});
        const b = renderMix(engine, p, sources, from, n, binaural ? { binaural: new Map([[strip, renderBinaural(engine, p, p.tracks[0]!, sources)]]) } : {});
        expect(engine.hash(a.l)).toBe(engine.hash(b.l));
        expect(engine.hash(a.r)).toBe(engine.hash(b.r));
        expect(power(a.l, 0, n) + power(a.r, 0, n)).toBeGreaterThan(1e-5);
        out[f] = a;
      }
      // Mono is folded: both sides the same. Stereo and binaural lean right at 60°.
      expect(engine.hash(out.mono!.l)).toBe(engine.hash(out.mono!.r));
      expect(db(power(out.stereo!.r, 0, n) / power(out.stereo!.l, 0, n))).toBeGreaterThan(3);
      expect(db(power(out.binaural!.r, 0, n) / power(out.binaural!.l, 0, n))).toBeGreaterThan(3);
    });
  }

  it("keys the bounce by format and place, so a fader move never re-renders it", () => {
    const { p, strip } = setup(48_000, "binaural");
    const t = p.tracks[0]!;
    const k = binauralKey(p, t, engine.version);
    expect(k).not.toBeNull();
    expect(binauralKey(ok(setFormat(p, "stereo")), t, engine.version)).toBeNull();
    const moved = ok(setPlace(p, strip, { dist: 4 }));
    expect(binauralKey(moved, moved.tracks[0]!, engine.version)).not.toBe(k);
    const g = new ProjectGraph(engine.version);
    g.sync(p);
    expect(g.staleBins()).toEqual([strip]);
    g.binState(strip, g.key(binNode(strip)), "solid");
    g.sync(moved);
    expect(g.state(binNode(strip))).toBe("hatched");
  });

  it("carries the stand-in across blocks, and starts it from silence after a jump", () => {
    const { p, sources } = setup(48_000, "binaural", 70);
    const run = (blocks: [number, number][]) => {
      const chains = new LiveChains(engine, p.rate);
      try {
        return blocks.map(([from, n]) => renderMix(engine, p, sources, from, n, { chains }));
      } finally {
        chains.dispose();
      }
    };
    const whole = run([[1000, 4000]])[0]!;
    const parts = run([[1000, 1500], [2500, 2500]]);
    expect([...parts[0]!.l, ...parts[1]!.l]).toEqual([...whole.l]);
    expect([...parts[0]!.r, ...parts[1]!.r]).toEqual([...whole.r]);
    // After a jump the delay line and filters hold nothing from before.
    const jumped = run([[1000, 1500], [20_000, 2000]])[1]!;
    const fresh = run([[20_000, 2000]])[0]!;
    expect([...jumped.l]).toEqual([...fresh.l]);
    expect([...jumped.r]).toEqual([...fresh.r]);
  });

  it("measures the gap between the stand-in and the final render", () => {
    const rate = 48_000;
    const rows: string[] = [];
    for (const az of [0, 30, 60, 90, 120, 135, 150, 180, -90]) {
      const { p, strip, sources } = setup(rate, "binaural", az);
      const from = Math.round(rate / 2);
      const n = rate;
      const fin = renderMix(engine, p, sources, from, n, { binaural: new Map([[strip, renderBinaural(engine, p, p.tracks[0]!, sources)]]) });
      const standins = new Set<string>();
      const sub = renderMix(engine, p, sources, from, n, { standins });
      expect([...standins]).toEqual([strip]);
      // The level difference between the ears, partial by partial, averaged in dB: what the ear
      // compares band by band, so a tone change both ears share (behind is darker) leaves it.
      const ild = (m: { l: Float32Array; r: Float32Array }) => PARTIALS.reduce((a, f) => a + partialDb(m.r, f, rate) - partialDb(m.l, f, rate), 0) / PARTIALS.length;
      const lvl = (m: { l: Float32Array; r: Float32Array }) => db(power(m.l, 0, n) + power(m.r, 0, n));
      const row = { az, ildFinal: ild(fin), ildStandin: ild(sub), levelGap: lvl(sub) - lvl(fin) };
      for (const v of [row.ildFinal, row.ildStandin, row.levelGap]) expect(Number.isFinite(v), JSON.stringify(row)).toBe(true);
      // The head-shadow stand-in (chat p. 80) stays within 2 dB of the final render's level
      // difference between the ears, and within 2.5 dB of its level (behind too, where both shade
      // the top). The final render now holds the owner's artifact's room at its default (20 %),
      // which the stand-in leaves out (before: within 1.5 dB of a render without a room).
      expect(Math.abs(row.ildStandin - row.ildFinal), JSON.stringify(row)).toBeLessThan(2);
      expect(Math.abs(row.levelGap), JSON.stringify(row)).toBeLessThan(2.5);
      rows.push(`${az}°: ILD final ${row.ildFinal.toFixed(1)} dB, stand-in ${Number.isFinite(row.ildStandin) ? row.ildStandin.toFixed(1) : (row.ildStandin > 0 ? "+∞" : "−∞")} dB; stand-in level ${row.levelGap >= 0 ? "+" : ""}${row.levelGap.toFixed(1)} dB against final`);
    }
    console.log(`PAN+ stand-in gap (broad signal, 1.2 m, level):\n${rows.join("\n")}`);
  });
  it("places a stereo channel as two virtual speakers, in the render and in the stand-in", () => {
    const rate = 48_000;
    let p = createProject(rate);
    const s = addSource(p, { name: "Pair", fingerprint: "pair", length: (rate * 2) as never, channels: 2 });
    p = ok(s);
    const t = addTrack(p, "Pair");
    p = ok(t);
    const strip = t.ok ? t.id! : "";
    p = ok(placeClip(p, strip, s.ok ? s.id! : "", 0));
    p = ok(setFormat(p, "binaural"));
    const from = rate / 2;
    const n = rate;
    const lean = (left: Float32Array, right: Float32Array) => {
      const sources = new Map<string, SourceAudio>([[s.ok ? s.id! : "", { channels: [engine.load(left), engine.load(right)] }]]);
      const fin = renderMix(engine, p, sources, from, n, { binaural: new Map([[strip, renderBinaural(engine, p, p.tracks[0]!, sources)]]) });
      const sub = renderMix(engine, p, sources, from, n, {});
      return [fin, sub].map((m) => db(power(m.l, 0, n) / power(m.r, 0, n)));
    };
    // Sound on the left side only comes from the left speaker, 30° left of ahead; before, the
    // pair was folded to one source ahead and both ears were alike.
    for (const v of lean(broad(rate, 2), new Float32Array(rate * 2))) expect(v).toBeGreaterThan(3);
    // Both sides alike: the pair sits ahead, balanced.
    for (const v of lean(broad(rate, 2), broad(rate, 2))) expect(Math.abs(v)).toBeLessThan(0.5);
  });

  // The review found the export cut at the song's end, so the room's tail was lost.
  it("runs the Binaural export on past the song by the render's reach, with no room (version 8)", () => {
    const rate = 48_000;
    const { p, strip, sources } = setup(rate, "binaural", 30);
    const bin = new Map([[strip, renderBinaural(engine, p, p.tracks[0]!, sources)]]);
    const song = projectLength(p);
    const reach = engine.binauralReach(rate, binauralParams(p, p.tracks[0]!));
    expect(bin.get(strip)!.l.length).toBe(song + reach);
    expect(exportEnd(p, new Map(), sources, bin)).toBe(song + reach);
    expect(exportEnd(ok(setFormat(p, "stereo")), new Map(), sources, bin)).toBe(song);
    // The room is always out (owner's list for version 8): nothing rings on a quarter second on.
    expect(binauralParams(p, p.tracks[0]!).room).toBe(0);
    const late = Math.round(rate / 4);
    if (reach > late) {
      const after = renderMix(engine, p, sources, song + late, reach - late, { binaural: bin });
      expect(power(after.l, 0, after.l.length) + power(after.r, 0, after.r.length)).toBeLessThan(1e-12);
    }
  });

  // The review found each channel's room seeded by its place in the list (the artifact's 11 + i),
  // so a channel and its copy rendered different tails and the null test could not cancel them.
  it("gives every channel the one room, so a channel and its copy render the same", () => {
    const rate = 48_000;
    const { p: p0, strip, sources } = setup(rate, "binaural", 30);
    const src = [...sources.keys()][0]!;
    const t = addTrack(p0, "Copy");
    let p = ok(t);
    const copy = t.ok ? t.id! : "";
    p = { ...p, tracks: p.tracks.map((x) => (x.id === copy ? { ...x, panPlus: p.tracks[0]!.panPlus! } : x)) };
    p = ok(placeClip(p, copy, src, 0));
    p = ok(setPan(p, copy, 30 / 90));
    expect(binauralParams(p, p.tracks[1]!)).toEqual(binauralParams(p, p.tracks[0]!));
    const a = renderBinaural(engine, p, p.tracks[0]!, sources);
    const b = renderBinaural(engine, p, p.tracks[1]!, sources);
    expect(engine.hash(b.l)).toBe(engine.hash(a.l));
    expect(engine.hash(b.r)).toBe(engine.hash(a.r));
    expect(strip).not.toBe(copy);
  });

  // Owner's list, 2026-12-20: Doppler for a moving source. A new channel has it on and reaches
  // further (the sound can arrive later than it started); an older channel's key is unchanged.
  it("passes Doppler to the engine for new and older channels alike, and the room for none (version 8)", () => {
    const rate = 48_000;
    let p = createProject(rate);
    p = ok(addTrack(p, "New"));
    const fresh = binauralParams(p, p.tracks[0]!);
    expect(fresh.doppler).toBe(true);
    expect(fresh.room).toBe(0);
    const { p: old } = setup(rate, "binaural", 30);
    expect(binauralParams(old, old.tracks[0]!).doppler).toBe(true);
    expect(binauralParams(old, old.tracks[0]!).room).toBe(0);
    const off = { ...old, tracks: old.tracks.map((t) => ({ ...t, panPlus: { ...t.panPlus!, doppler: false } })) };
    expect(binauralParams(off, off.tracks[0]!)).not.toHaveProperty("doppler");
    expect(engine.binauralReach(rate, fresh)).toBeGreaterThan(engine.binauralReach(rate, { ...fresh, doppler: false }));
  });

  // The review asked for every refusal to say why and to change nothing.
  it("refuses what it cannot render in plain words, and writes nothing", () => {
    const rate = 48_000;
    const x = engine.load(new Float32Array(480).fill(0.1));
    const n = 480 + engine.binauralReach(rate, BINAURAL_DEFAULTS);
    const ol = engine.alloc(n);
    const or = engine.alloc(n);
    try {
      engine.write(ol, new Float32Array(n).fill(0.5));
      engine.write(or, new Float32Array(n).fill(0.5));
      const at = [{ at: 0, az: 30, el: 0, dist: 1.2 }];
      expect(() => engine.binauralRender([x], rate, BINAURAL_DEFAULTS, at, ol, ol)).toThrow("The binaural render needs its input and two separate outputs.");
      expect(() => engine.binauralRender([x], rate, BINAURAL_DEFAULTS, at, x, or)).toThrow("The binaural render needs its input and two separate outputs.");
      expect(() => engine.binauralRender([x], rate, BINAURAL_DEFAULTS, [{ at: 0, az: Number.NaN, el: 0, dist: 1.2 }], ol, or)).toThrow("The binaural render cannot follow that path: a place is missing or not a number.");
      expect(() => engine.binauralRender([x], rate, { ...BINAURAL_DEFAULTS, room: Number.NaN }, at, ol, or)).toThrow("The binaural render cannot use those PAN+ settings.");
      expect(() => engine.binauralRender([x], 4_000, BINAURAL_DEFAULTS, at, ol, or)).toThrow("The binaural render runs at 8 to 384 kHz.");
      expect(() => engine.binauralReach(4_000, BINAURAL_DEFAULTS)).toThrow("The binaural render cannot work out its room's tail at that rate with those settings.");
      expect(engine.read(ol).every((v) => v === 0.5) && engine.read(or).every((v) => v === 0.5)).toBe(true);
      engine.binauralRender([x], rate, BINAURAL_DEFAULTS, at, ol, or);
      expect(engine.read(or).some((v) => v !== 0.5)).toBe(true);
    } finally {
      engine.free(x);
      engine.free(ol);
      engine.free(or);
    }
  });

  it("passes from the stand-in into the render, and back, over 20 ms", () => {
    const rate = 48_000;
    const { p, strip, sources } = setup(rate, "binaural", 60);
    const bin = new Map([[strip, renderBinaural(engine, p, p.tracks[0]!, sources)]]);
    const from = 24_000;
    const n = 2_400;
    const fade = engine.switchLength(rate);
    expect(fade).toBe(960);
    // Two blocks; in each, with the render ready or not.
    const run = (ready: boolean[]) => {
      const chains = new LiveChains(engine, rate);
      try {
        return ready.map((r, i) => renderMix(engine, p, sources, from + (i + 1 - ready.length) * n + n, n, r ? { chains, binaural: bin } : { chains }));
      } finally {
        chains.dispose();
      }
    };
    for (const [before, after] of [[false, true], [true, false]] as const) {
      const switched = run([before, after])[1]!;
      // It starts as what played before, carried on, and after 20 ms is what plays now, alone.
      const carried = run([before, before])[1]!;
      const alone = run([after])[0]!;
      expect(switched.l[0]).toBe(carried.l[0]);
      expect(switched.r[0]).toBe(carried.r[0]);
      expect([...switched.l.subarray(fade)]).toEqual([...alone.l.subarray(fade)]);
      expect([...switched.r.subarray(fade)]).toEqual([...alone.r.subarray(fade)]);
      // In between it is neither.
      expect(switched.l[fade / 2]).not.toBe(carried.l[fade / 2]);
      expect(switched.l[fade / 2]).not.toBe(alone.l[fade / 2]);
    }
    // An edit undone while it fades (the stand-in, the render, the stand-in again within 20 ms):
    // the fade turns round where it stands, without a jump.
    const blocks = (spec: [boolean, number][]) => {
      const chains = new LiveChains(engine, rate);
      try {
        let at = from;
        return spec.map(([r, len]) => {
          const m = renderMix(engine, p, sources, at, len, r ? { chains, binaural: bin } : { chains });
          at += len;
          return m;
        });
      } finally {
        chains.dispose();
      }
    };
    const on = blocks([[false, n], [true, 480]])[1]!;
    const back = blocks([[false, n], [true, 240], [false, 240]])[2]!;
    expect(back.l[0]).toBeCloseTo(on.l[240]!, 6);
    expect(back.r[0]).toBeCloseTo(on.r[240]!, 6);
    expect(back.l[0]).not.toBe(blocks([[false, n], [false, 240], [false, 240]])[2]!.l[0]);
  });
});
