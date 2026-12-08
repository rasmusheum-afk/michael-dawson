// The master chain (build prompt, render graph: Master reads every bus and aux and produces the
// mix, then the format switch). Its modules run on the rendered path over the whole song, so the
// Maximizer looks ahead and its ceiling is checked on every sample; playback reads the render in
// place of the sum. The fader comes after the chain.
import type { Engine, MasterEqReport, MaximizerReport, MetricsReport } from "@md/engine-wasm";
import { activeMaster, masterModulesFor, MASTER_ID, type Project, type SendSolution, type Track } from "@md/project";
import { LiveChains } from "./chains.ts";

/** The block the Master Compressor runs in over the whole song (any size gives the same samples). */
const BLOCK = 4096;

export interface MasterAudio {
  readonly l: Float32Array<ArrayBuffer>;
  readonly r: Float32Array<ArrayBuffer>;
  /** The Maximizer's readouts, when it ran. */
  readonly report: MaximizerReport | null;
  /** The Master EQ's readouts, when it ran. */
  readonly eq: MasterEqReport | null;
  /** Master Metrics' reading of the chain's output, when it is on. */
  readonly metrics: MetricsReport | null;
}

/** What the master render is made from: the whole project except what cannot change its sound
 *  (counters, switched-off ids, the master fader), the engine and any frozen compensation; null
 *  when the master has no module that changes the sound. */
export function masterKey(p: Project, engineVersion: number, compensation?: ReadonlyMap<string, SendSolution>): string | null {
  if (activeMaster(p).length === 0) return null;
  const { version: _v, nextId: _n, ho: _h, ...rest } = p;
  void _v;
  void _n;
  void _h;
  // The modules as this format reads them, so an edit to another format's copy keeps this key.
  const body = { ...rest, master: { gain: 1, modules: masterModulesFor(p) } };
  return JSON.stringify([engineVersion, body, compensation ? [...compensation].sort((a, b) => (a[0] < b[0] ? -1 : 1)) : []]);
}

/** Run the master's modules, in the master order, over the whole pre-master mix. */
export function applyMasterChain(engine: Engine, p: Project, l: Float32Array<ArrayBuffer>, r: Float32Array<ArrayBuffer>): MasterAudio {
  let report: MaximizerReport | null = null;
  let eq: MasterEqReport | null = null;
  let metrics: MetricsReport | null = null;
  let outL = l;
  let outR = r;
  for (const m of activeMaster(p)) {
    if (m.kind === "metrics") {
      // Read-only: it measures what the modules before it made and changes no sample.
      const bl = engine.load(outL);
      const br = engine.load(outR);
      try {
        metrics = engine.masterMetrics(bl, br, p.rate);
      } finally {
        engine.free(bl);
        engine.free(br);
      }
    } else if (m.kind === "meq") {
      // One band set on the master sum, the EQ's engine with Mid/Side paths and dynamic bands.
      const bl = engine.load(outL);
      const br = engine.load(outR);
      try {
        eq = engine.masterEqRender(bl, br, p.rate, m.bands);
        outL = engine.read(bl);
        outR = engine.read(br);
      } finally {
        engine.free(bl);
        engine.free(br);
      }
    } else if (m.kind === "comp") {
      // The Master Compressor is the Compressor's engine on the stereo bus (p. 72), run over the
      // whole song in blocks, in a chain of its own.
      const chains = new LiveChains(engine, p.rate);
      const strip: Track = { id: MASTER_ID, name: "Master", hue: 0, gain: 1, pan: 0, mute: false, solo: false, utility: { db: 0, bypass: false }, modules: [m], sends: [], lanes: [], clips: [], family: null, takes: [] };
      chains.sync({ ...p, tracks: [strip], auxes: [] });
      const bl = engine.alloc(BLOCK);
      const br = engine.alloc(BLOCK);
      const nl = new Float32Array(outL.length);
      const nr = new Float32Array(outR.length);
      try {
        for (let at = 0; at < outL.length; at += BLOCK) {
          const n = at + BLOCK <= outL.length ? BLOCK : outL.length - at;
          const zero = new Float32Array(BLOCK);
          engine.write(bl, zero);
          engine.write(br, zero);
          engine.write(bl, outL.subarray(at, at + n));
          engine.write(br, outR.subarray(at, at + n));
          chains.process(MASTER_ID, bl, br);
          nl.set(engine.read(bl).subarray(0, n), at);
          nr.set(engine.read(br).subarray(0, n), at);
        }
      } finally {
        engine.free(bl);
        engine.free(br);
        chains.dispose();
      }
      outL = nl;
      outR = nr;
    } else if (m.kind === "maximizer") {
      const bl = engine.load(outL);
      const br = engine.load(outR);
      try {
        report = engine.maximizerRender(bl, br, p.rate, m);
        outL = engine.read(bl);
        outR = engine.read(br);
      } finally {
        engine.free(bl);
        engine.free(br);
      }
    }
  }
  return { l: outL, r: outR, report, eq, metrics };
}
