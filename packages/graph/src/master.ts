// The master chain (build prompt, render graph: Master reads every bus and aux and produces the
// mix, then the format switch). Its modules run on the rendered path over the whole song, so the
// Maximizer looks ahead and its ceiling is checked on every sample; playback reads the render in
// place of the sum. The fader comes after the chain.
import type { Engine, MaximizerReport } from "@md/engine-wasm";
import { activeMaster, type Project, type SendSolution } from "@md/project";

export interface MasterAudio {
  readonly l: Float32Array<ArrayBuffer>;
  readonly r: Float32Array<ArrayBuffer>;
  /** The Maximizer's readouts, when it ran. */
  readonly report: MaximizerReport | null;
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
  const body = { ...rest, master: { ...rest.master!, gain: 1 } };
  return JSON.stringify([engineVersion, body, compensation ? [...compensation].sort((a, b) => (a[0] < b[0] ? -1 : 1)) : []]);
}

/** Run the master's modules, in the master order, over the whole pre-master mix. */
export function applyMasterChain(engine: Engine, p: Project, l: Float32Array<ArrayBuffer>, r: Float32Array<ArrayBuffer>): MasterAudio {
  let report: MaximizerReport | null = null;
  let outL = l;
  let outR = r;
  for (const m of activeMaster(p)) {
    if (m.kind === "maximizer") {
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
  return { l: outL, r: outR, report };
}
