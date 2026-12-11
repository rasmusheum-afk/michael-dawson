// A switch of format while playing (a tab, Hold for mono) crossfades, as the owner's PAN+ artifact
// switches its three looping bounces by gain (its Play.gains, every gain moving towards its target
// together): each format is mixed on its own and the mixes are summed, each weighted along the
// switch curve (20 ms, the curve every other switch uses), the weights always summing to one.
// Before the switch the old format plays exactly, after it the new one does, and each format keeps
// its own Keep level, Match loudness and master render throughout.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { addAux, addGroup, addLane, addModule, addSource, addTrack, createProject, placeClip, setLanePoints, setOutput, setPan, setPanPlus, setPanPlusMix, setPanPlusPosition, setSend, PAN, type Edit, type LanePoint, type OutFormat, type Project } from "@md/project";
import { LiveChains } from "./chains.ts";
import { renderRange } from "./export.ts";
import { NO_FORMAT_GAINS, NO_HEARD_GAINS, type FormatGains } from "./formatgains.ts";
import { renderMix, type SourceAudio } from "./mix.ts";
import type { PanChannelAcc } from "./panstats.ts";

const FS = 48_000;
const N = FS / 2;
const B = 128;
let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});
const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};
const pt = (at: number, db: number): LanePoint => ({ at: at as never, db });

/** A mono channel and a stereo channel on PAN+ (a Compressor on the stereo one, so its chain
 *  carries state), an aux, and, with `group`, the stereo channel through a group with an EQ. */
function session(group = false) {
  let p = createProject(FS);
  const sources = new Map<string, SourceAudio>();
  const ids: string[] = [];
  for (const [name, ch, hz] of [["Voice", 1, 220], ["Keys", 2, 330]] as const) {
    const s = addSource(p, { name, fingerprint: name, length: N as never, channels: ch });
    p = ok(s);
    const t = addTrack(p, name);
    p = ok(t);
    p = ok(placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0));
    const a = new Float32Array(N), b = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      a[i] = 0.3 * engine.sine(i, hz, FS);
      b[i] = 0.2 * engine.sine(i, hz * 1.5, FS) - 0.25 * a[i]!;
    }
    sources.set(s.ok ? s.id! : "", { channels: ch === 2 ? [engine.load(a), engine.load(b)] : [engine.load(a)] });
    ids.push(t.ok ? t.id! : "");
  }
  p = ok(setPan(p, ids[0]!, -0.5));
  p = ok(setPanPlus(p, ids[0]!, { t: 0.5 }));
  p = ok(setPanPlusPosition(p, ids[1]!, "gl", -4));
  p = ok(setPanPlus(p, ids[1]!, { keep: true, blend: { m: 0.3, s: 0.3, b: 0.4 } }));
  p = ok(addModule(p, ids[1]!, "comp"));
  const ax = addAux(p);
  p = ok(ax);
  const aid = ax.ok ? ax.id! : "";
  p = ok(setSend(p, ids[0]!, aid, -6));
  p = ok(setPanPlusMix(p, { width: 1.4, match: true }));
  if (group) {
    const g = addGroup(p);
    p = ok(g);
    p = ok(setOutput(p, ids[1]!, g.ok ? g.id! : ""));
    p = ok(addModule(p, g.ok ? g.id! : "", "eq"));
  }
  const auxL = new Float32Array(N), auxR = new Float32Array(N);
  for (let i = 0; i < N; i++) (auxL[i] = 0.08 * engine.sine(i, 97, FS)), (auxR[i] = 0.08 * engine.sine(i, 131, FS));
  const auxes = new Map([[aid, { l: auxL, r: auxR }]]);
  keys = ids[1]!;
  return { p, sources, ids, auxes };
}

/** Each format's gains: Mono and Binaural matched down by their own amounts, and Keep level's lift
 *  for the stereo channel as each format's measure has it (made up, so a mix-up shows). */
let keys = "";
const gainsOf = (f: OutFormat): FormatGains => ({ ...NO_FORMAT_GAINS, format: f, matchDb: f === "mono" ? -2 : f === "binaural" ? -1 : 0, keep: new Map([[keys, f === "mono" ? 1.4 : f === "binaural" ? 1.2 : 1]]) });
/** Each format's master render (made up: one tone per format, so a mix-up shows). */
const masters = new Map<OutFormat, { l: Float32Array; r: Float32Array }>();
beforeAll(() => {
  (["mono", "stereo", "binaural"] as const).forEach((f, k) => masters.set(f, { l: Float32Array.from({ length: N }, (_, i) => 0.2 * engine.sine(i, 300 + 100 * k, FS)), r: Float32Array.from({ length: N }, (_, i) => 0.15 * engine.sine(i, 350 + 100 * k, FS)) }));
});

/** Play the session in 128-sample blocks with live chains, in the format `fmt` gives each block,
 *  each with its own gains (as the page gives them; `gains` can change them along the way),
 *  mastered or not. */
function play(x: ReturnType<typeof session>, fmt: (at: number) => OutFormat, mastered: boolean, gains: (f: OutFormat, at: number) => FormatGains = gainsOf, project: (at: number) => Project = () => x.p) {
  const chains = new LiveChains(engine, FS);
  const byFormat = new Map<Project, Map<OutFormat, Project>>();
  const l = new Float32Array(N), r = new Float32Array(N);
  for (let at = 0; at < N; at += B) {
    const f = fmt(at);
    const p = project(at);
    if (!byFormat.has(p)) byFormat.set(p, new Map());
    const its = byFormat.get(p)!;
    if (!its.has(f)) its.set(f, { ...p, outFormat: f });
    chains.useFormats(gains(f, at));
    const m = renderMix(engine, its.get(f)!, x.sources, at, Math.min(B, N - at), { chains, auxes: x.auxes, ...(mastered ? { master: masters.get(f)!, masters } : { premaster: true }) });
    l.set(m.l, at);
    r.set(m.r, at);
  }
  chains.dispose();
  return { l, r };
}

/** The largest step from one sample to the next over [from, to). */
const step = (a: Float32Array, from: number, to: number) => {
  let m = 0;
  for (let t = from + 1; t < to; t++) m = Math.max(m, Math.abs(a[t]! - a[t - 1]!));
  return m;
};

/** The switch curve: 0 to 1 over `fade` samples from `at`. */
const curve = (t: number, at: number, fade: number) => {
  const u = Math.min(1, Math.max(0, (t - at) / fade));
  return 0.5 - 0.5 * Math.cos(Math.PI * u);
};

describe("a switch of format while playing", () => {
  for (const mastered of [false, true]) {
    it(`crossfades from one format's mix to the other's, each at its own Match${mastered ? " and master render" : ""}, then plays the new one exactly`, () => {
      const x = session();
      const fade = engine.switchLength(FS);
      expect(fade).toBe(960);
      const SW = 40 * B;
      const S = play(x, () => "stereo", mastered);
      const M = play(x, () => "mono", mastered);
      const X = play(x, (at) => (at < SW ? "stereo" : "mono"), mastered);
      // Before the switch Stereo exactly; after the fade Mono exactly (the chains never heard the
      // format, so their state is the same).
      expect(engine.hash(X.l.subarray(0, SW))).toBe(engine.hash(S.l.subarray(0, SW)));
      expect(engine.hash(X.r.subarray(SW + fade))).toBe(engine.hash(M.r.subarray(SW + fade)));
      expect(engine.hash(X.l.subarray(SW + fade))).toBe(engine.hash(M.l.subarray(SW + fade)));
      // In between, the two mixes summed by the switch curve.
      let worst = 0;
      for (let t = SW; t < SW + fade; t++) {
        const w = curve(t, SW, fade);
        worst = Math.max(worst, Math.abs(X.l[t]! - (S.l[t]! * (1 - w) + M.l[t]! * w)), Math.abs(X.r[t]! - (S.r[t]! * (1 - w) + M.r[t]! * w)));
      }
      expect(worst).toBeLessThan(1e-6);
    });
  }

  it("turns round from where it stands when switched back within the fade", () => {
    const x = session();
    const fade = engine.switchLength(FS);
    const SW = 40 * B;
    const back = SW + 2 * B;
    const S = play(x, () => "stereo", true);
    const M = play(x, () => "mono", true);
    const X = play(x, (at) => (at >= SW && at < back ? "mono" : "stereo"), true);
    // Mono rises from the switch; switched back, it falls from the weight it had reached, along
    // the same curve from there.
    const g = curve(back, SW, fade);
    const mono = (t: number) => (t < back ? curve(t, SW, fade) : g * (1 - curve(t, back, fade)));
    let worst = 0;
    for (let t = SW; t < back + fade; t++) {
      const w = mono(t);
      worst = Math.max(worst, Math.abs(X.l[t]! - (S.l[t]! * (1 - w) + M.l[t]! * w)), Math.abs(X.r[t]! - (S.r[t]! * (1 - w) + M.r[t]! * w)));
    }
    expect(worst).toBeLessThan(1e-6);
    // Whole Stereo again from the first block after the fade (within the block the fade ends in,
    // to the last bit or so: the rising part sums its two weights there).
    const settled = Math.ceil((back + fade) / B) * B;
    for (let t = back + fade; t < settled; t++) expect(Math.abs(X.l[t]! - S.l[t]!)).toBeLessThan(1e-7);
    expect(engine.hash(X.l.subarray(settled))).toBe(engine.hash(S.l.subarray(settled)));
    expect(engine.hash(X.r.subarray(settled))).toBe(engine.hash(S.r.subarray(settled)));
  });

  it("keeps the formats' weights summing to one through any switches, a third format within the fade included", () => {
    const fade = engine.switchLength(FS);
    const chains = new LiveChains(engine, FS);
    const seq: OutFormat[] = ["stereo", "stereo", "mono", "binaural", "binaural", "stereo", "mono", "mono", "mono", "mono", "mono", "mono", "mono", "mono", "binaural"];
    let lowest = 1;
    let highest = 1;
    seq.forEach((f, k) => {
      const heard = chains.formatsHeard(f, NO_HEARD_GAINS, k * B, B, fade);
      expect(heard.some((h) => h.format === f && h.up)).toBe(true);
      for (let i = 0; i < B; i++) {
        let sum = 0;
        for (const h of heard) {
          const w = h.full ? 1 : engine.switchWeight(k * B + i, h.at, FS);
          sum += h.full ? 1 : h.up ? h.from + (1 - h.from) * w : h.from * (1 - w);
        }
        lowest = Math.min(lowest, sum);
        highest = Math.max(highest, sum);
      }
    });
    expect(1 - lowest).toBeLessThan(1e-12);
    expect(highest - 1).toBeLessThan(1e-12);
    chains.dispose();
  });

  it("never jumps or dips, through a third format within the fade and a group's chain", () => {
    const x = session(true);
    const SW = 40 * B;
    const fmt = (at: number): OutFormat => (at < SW ? "stereo" : at < SW + 3 * B ? "mono" : at < SW + 5 * B ? "binaural" : "stereo");
    const X = play(x, fmt, false);
    // The largest step from one sample to the next, against the largest any format makes alone.
    let own = 0;
    for (const f of ["stereo", "mono", "binaural"] as const) {
      const P = play(x, () => f, false);
      own = Math.max(own, step(P.l, SW - B, SW + 20 * B), step(P.r, SW - B, SW + 20 * B));
    }
    expect(Math.max(step(X.l, SW - B, SW + 20 * B), step(X.r, SW - B, SW + 20 * B))).toBeLessThan(own * 1.5);
    // And its level stays between the formats' own: no dip through the switches (each 128-sample
    // stretch's power against the quietest and loudest format's there).
    const pw = (a: Float32Array, t: number) => {
      let e = 0;
      for (let i = t; i < t + B; i++) e += a[i]! * a[i]!;
      return e;
    };
    const P = (["stereo", "mono", "binaural"] as const).map((f) => play(x, () => f, false));
    for (let t = SW; t < SW + 20 * B; t += B) {
      const own = P.map((q) => pw(q.l, t) + pw(q.r, t));
      const got = pw(X.l, t) + pw(X.r, t);
      expect(got).toBeGreaterThan(0.5 * Math.min(...own));
      expect(got).toBeLessThan(2 * Math.max(...own));
    }
  });
});

describe("a format's new measure during a switch", () => {
  it("goes on gliding while the format falls: a new Mono measure one block before a switch to Stereo never steps", () => {
    const x = session();
    const SW = 40 * B;
    const lower: FormatGains = { ...gainsOf("mono"), matchDb: -8, keep: new Map([[keys, 1.9]]) };
    const gains = (f: OutFormat, at: number) => (f === "mono" && at >= SW ? lower : gainsOf(f));
    const X = play(x, (at) => (at < SW + B ? "mono" : "stereo"), false, gains);
    // Each format alone: Mono with the same new measure gliding in, and Stereo.
    const M = play(x, () => "mono", false, gains);
    const S = play(x, () => "stereo", false, gains);
    const own = Math.max(...[M, S].flatMap((q) => [step(q.l, SW - B, SW + 20 * B), step(q.r, SW - B, SW + 20 * B)]));
    expect(Math.max(step(X.l, SW - B, SW + 20 * B), step(X.r, SW - B, SW + 20 * B))).toBeLessThan(own * 1.5);
    // Mono was heard with its glide from the first block that had the new measure.
    expect(engine.hash(X.l.subarray(0, SW + B))).toBe(engine.hash(M.l.subarray(0, SW + B)));
  });

  it("is taken up again where it stands when the format comes back within its glide", () => {
    const x = session();
    const SW = 40 * B;
    const lower: FormatGains = { ...gainsOf("mono"), matchDb: -8 };
    const gains = (f: OutFormat, at: number) => (f === "mono" && at >= SW ? lower : gainsOf(f));
    const X = play(x, (at) => (at < SW + B || at >= SW + 3 * B ? "mono" : "stereo"), false, gains);
    const M = play(x, () => "mono", false, gains);
    const S = play(x, () => "stereo", false, gains);
    const own = Math.max(...[M, S].flatMap((q) => [step(q.l, SW - B, SW + 20 * B), step(q.r, SW - B, SW + 20 * B)]));
    expect(Math.max(step(X.l, SW - B, SW + 20 * B), step(X.r, SW - B, SW + 20 * B))).toBeLessThan(own * 1.5);
    // Once both have ended, Mono plays exactly as it does alone.
    const settled = SW + 3 * B + 2 * engine.switchLength(FS);
    const from = Math.ceil(settled / B) * B;
    expect(engine.hash(X.l.subarray(from))).toBe(engine.hash(M.l.subarray(from)));
    expect(engine.hash(X.r.subarray(from))).toBe(engine.hash(M.r.subarray(from)));
  });
});

describe("PAN+'s settings changed while playing", () => {
  for (const [what, f, change] of [
    ["Match turned off", "mono", (p: Project) => ok(setPanPlusMix(p, { match: false }))],
    ["Keep level turned off", "mono", (p: Project) => ok(setPanPlus(p, keys, { keep: false }))],
    ["Width moved", "stereo", (p: Project) => ok(setPanPlusMix(p, { width: 0.6 }))],
  ] as const) {
    it(`glide in as a new measure does: ${what} in ${f[0]!.toUpperCase()}${f.slice(1)}, then the new setting plays exactly`, () => {
      const x = session();
      const SW = 40 * B;
      const after = change(x.p);
      const X = play(x, () => f, false, gainsOf, (at) => (at < SW ? x.p : after));
      const P = play(x, () => f, false);
      const A = play(x, () => f, false, gainsOf, () => after);
      const own = Math.max(...[P, A].flatMap((q) => [step(q.l, SW - B, SW + 20 * B), step(q.r, SW - B, SW + 20 * B)]));
      expect(Math.max(step(X.l, SW - B, SW + 20 * B), step(X.r, SW - B, SW + 20 * B))).toBeLessThan(own * 1.5);
      // The change is heard (not a test of nothing), the old setting plays exactly before it and
      // the new one exactly from the first block after its glide.
      expect(engine.hash(A.l)).not.toBe(engine.hash(P.l));
      // It leaves the old setting gradually: over its first 16 samples it has gone less than a
      // twentieth of the way (a step goes all the way at once, wherever the wave stands).
      const apart = (a: Float32Array, b: Float32Array, n: number) => {
        let m = 0;
        for (let t = SW; t < SW + n; t++) m = Math.max(m, Math.abs(a[t]! - b[t]!));
        return m;
      };
      expect(apart(X.l, P.l, 16) + apart(X.r, P.r, 16)).toBeLessThan(0.05 * (apart(A.l, P.l, 64) + apart(A.r, P.r, 64)));
      expect(engine.hash(X.l.subarray(0, SW))).toBe(engine.hash(P.l.subarray(0, SW)));
      const settled = Math.ceil((SW + engine.switchLength(FS)) / B) * B;
      expect(engine.hash(X.l.subarray(settled))).toBe(engine.hash(A.l.subarray(settled)));
      expect(engine.hash(X.r.subarray(settled))).toBe(engine.hash(A.r.subarray(settled)));
    });
  }
});

describe("PAN+'s window figures", () => {
  it("never change the render: with and without them, a module, a pan lane, a group and an aux", async () => {
    const x = session(true);
    const pl = addLane(x.p, x.ids[0]!, PAN);
    const p = ok(setLanePoints(ok(pl), x.ids[0]!, pl.ok ? pl.id! : "", [pt(0, -0.6), pt(12_000, 0.5)]));
    for (const f of ["stereo", "mono", "binaural"] as const) {
      const q: Project = { ...p, outFormat: f };
      const a = await renderRange(engine, q, x.sources, x.auxes, 0, N, undefined, undefined, undefined, undefined, { premaster: true, formats: gainsOf(f) });
      const stats = new Map<string, PanChannelAcc>();
      const b = await renderRange(engine, q, x.sources, x.auxes, 0, N, undefined, undefined, undefined, undefined, { premaster: true, formats: gainsOf(f), panStats: stats });
      expect(stats.size).toBe(2);
      expect(engine.hash(b!.l)).toBe(engine.hash(a!.l));
      expect(engine.hash(b!.r)).toBe(engine.hash(a!.r));
    }
  });
});
