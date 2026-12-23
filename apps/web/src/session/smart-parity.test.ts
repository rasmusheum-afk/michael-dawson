// Smart-rider makes what the owner's Smart-Rider preview makes (owner's description, 2026-12-23:
// "the settings listed in this doc" run in "the Smart-Rider preview"). The preview's own code,
// unchanged in smart-artifact.mjs, against the engine: the same ride, dips, level match and time
// under each dip, at 44.1 and 48 kHz, mono and stereo, at the description's defaults and away
// from them.
import { beforeAll, describe, expect, it } from "vitest";
import { compileEngine, Engine } from "@md/engine-wasm";
import { SMART_DEFAULTS, smartParams, type SmartSettings } from "@md/project";
import { SRDSP } from "./smart-artifact.mjs";

let engine: Engine;
beforeAll(async () => {
  engine = Engine.fromModule(await compileEngine());
});

/** Voiced syllables at changing levels, an "s", a breath, a mouth click and a pop in turn. */
function voice(fs: number, seed: number, hz: number): Float32Array {
  const n = Math.round(12.5 * fs) + 7; // ends in a voiced sound: the preview reads no number in a silent end
  const x = new Float32Array(n);
  let s = seed;
  let last = 0;
  let ph = 0;
  let soft = 0;
  let slow = 0;
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    s = (s * 1_664_525 + 1_013_904_223) >>> 0;
    const noise = (s >>> 8) / 8_388_608 - 1;
    const bright = noise - last;
    last = noise;
    // A breath: noise around 1 to 5 kHz.
    soft += 0.35 * (noise - soft);
    slow += 0.1 * (soft - slow);
    const u = t % 2;
    const level = [0.3, 0.09, 0.2, 0.05, 0.25, 0.12][Math.floor(t / 2) % 6]!;
    ph += (2 * Math.PI * hz * (1 + 0.004 * Math.sin(2 * Math.PI * 5 * t))) / fs;
    let v = 0.0003 * noise;
    if (u < 1) for (let k = 1; k < 9; k++) v += (level * Math.sin(ph * k)) / k;
    if (u >= 1 && u < 1.12) v += 0.12 * bright;
    if (u >= 1.3 && u < 1.6) v += 0.1 * (soft - slow) * Math.sin((Math.PI * (u - 1.3)) / 0.3);
    if (u >= 1.75 && u < 1.7515) v += 0.1 * Math.sin(2 * Math.PI * 4_000 * t);
    if (u < 0.05) v += 1.2 * level * Math.sin(2 * Math.PI * 90 * u) * (1 - u / 0.05);
    x[i] = v * 0.6;
  }
  return x;
}

const toArtifact = (s: SmartSettings) => ({
  lv_target: s.target, lv_amount: s.strength, lv_dead: s.dead, lv_boost: s.boost, lv_cut: s.cut, lv_floor: s.floor, lv_down: s.fall, lv_up: s.rise, lv_look: s.look,
  sp_on: 1, ess_thr: s.essThr, ess_depth: s.essDepth, ess_focus: s.essFocus, ess_lvmin: s.essQuiet, ess_look: s.essLook, ess_att: s.essAttack, ess_hold: s.essHold, ess_rel: s.essRelease,
  br_thr: s.brThr, br_depth: s.brDepth, br_focus: s.brFocus, br_lvmax: s.brLoud, br_ctr: s.brBright, br_min: s.brMin, br_look: s.brLook, br_att: s.brAttack, br_hold: s.brHold, br_rel: s.brRelease,
  det_voice: s.voicing, dip_adapt: s.adapt,
  ck_on: 1, ck_thr: s.ckThr, ck_ctx: s.ckAround, ck_depth: s.ckDepth, ck_focus: s.ckFocus, ck_hold: s.ckHold, ck_rel: s.ckRelease,
  pp_on: 1, pp_fc: s.ppCentre, pp_fd: s.ppBelow, pp_thr: s.ppThr, pp_lvl: s.ppLoud, pp_depth: s.ppDepth, pp_hold: s.ppHold, pp_rel: s.ppRelease,
});

const CASES: [string, SmartSettings][] = [
  ["the description's defaults", SMART_DEFAULTS],
  ["gentler dips and a slower ride", { ...SMART_DEFAULTS, strength: 0.4, fall: 240, rise: 1_400, essDepth: 5, brDepth: 5, ckDepth: 12, ppDepth: 6, essThr: 13, brThr: 2, ckThr: 8, ppThr: 6, ppBelow: 150, ppCentre: 60 }],
];
const on = { ride: true, ess: true, breath: true, click: true, pop: true };
const worst = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]! - b[i]!));
  return m;
};

describe("Smart-rider against the owner's Smart-Rider preview", () => {
  for (const fs of [44_100, 48_000]) {
    for (const stereo of [false, true]) {
      for (const [name, set] of CASES) {
        it(`${name}, ${stereo ? "stereo" : "mono"} at ${fs / 1000} kHz`, () => {
          const chs = stereo ? [voice(fs, 5, 180), voice(fs, 77, 180)] : [voice(fs, 5, 180)];
          const prep = SRDSP.prepare(chs, fs, 0, chs[0]!.length);
          const want = SRDSP.render(prep, toArtifact(set));
          const bufs = chs.map((c) => engine.load(c));
          const p = engine.smartPrepare(bufs, fs)!;
          const got = engine.smartRun(p, bufs, smartParams(set, on));
          expect(p.average).toBeCloseTo(prep.T, 6);
          // Every dip does something here, so agreeing means something.
          for (const k of ["ess", "breath", "click", "pop"] as const) expect([k, got.under[k] > 0]).toEqual([k, true]);
          expect(worst(got.ride, want.curves.lev)).toBeLessThan(0.01);
          expect(worst(got.ess, want.curves.dE)).toBeLessThan(0.01);
          expect(worst(got.breath, want.curves.dB)).toBeLessThan(0.01);
          expect(worst(got.click, want.curves.dk)).toBeLessThan(0.01);
          expect(worst(got.pop, want.curves.ds)).toBeLessThan(0.01);
          if (want.peak < 0.98) expect(got.matchDb).toBeCloseTo(want.metrics.matchDb, 3);
          // The audio itself, as a chain plays it, against the preview's.
          const c = engine.chainNew(fs);
          const table = engine.smartTable(got, [set.essFocus, set.brFocus, set.ckFocus], null);
          engine.chainUtility(c, 0, 0, false);
          engine.chainSmart(c, 1, table);
          engine.chainAt(c, 0);
          engine.chainProcess(c, bufs[0]!, bufs[1] ?? null);
          const k = 10 ** ((got.matchDb - want.metrics.matchDb) / 20);
          chs.forEach((_, i) => expect(worst(engine.read(bufs[i]!), (want.chans[i] as Float32Array).map((v: number) => v * k))).toBeLessThan(2e-4));
          engine.chainFree(c);
          engine.smartTableFree(table);
          engine.smartFree(p);
          bufs.forEach((b) => engine.free(b));
        });
      }
    }
  }
});
