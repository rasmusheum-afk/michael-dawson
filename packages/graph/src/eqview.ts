// The EQ window's measures (the owner's Graph EQ artifact, 2026-12-10; docs/spec/modules/eq.md):
// the analyser over what the EQ hears, each point's level as its detector reads it (its meter and
// the automatic threshold), and the stereo readouts at the playhead. What the EQ hears is the
// channel's clips (processed clips from their caches) through Utility and the live modules
// before it, from the song's first clip to its end, as the Compressor's window reads its input.
// Made in the mix worker, never on the page that feeds playback. Display only: the sound comes
// from the live chain.
import type { Engine, EngineBuffer } from "@md/engine-wasm";
import type { EqBand, EqModule, Module, Project, Track } from "@md/project";
import { projectStart } from "@md/project";
import { LiveChains } from "./chains.ts";
import { inputKeyAt, renderInputAt, type CompInput, type InputGains } from "./compview.ts";
import { freeTrack, renderChannel, type SourceAudio } from "./mix.ts";

/** The EQ with this id on a channel, and its place among the modules. */
export function eqSlot(t: Track, moduleId: string): { readonly m: EqModule; readonly at: number } | null {
  const at = t.modules.findIndex((m) => m.id === moduleId);
  const m = t.modules[at];
  return m && m.kind === "eq" ? { m, at } : null;
}

/** What the EQ's input depends on: the channel's pieces and processed clips, Utility and the live
 *  modules before it with their measured auto-gains (`gains`). The EQ's own settings are left
 *  out: they change what it makes, not what it hears. */
export function eqInputKey(p: Project, t: Track, moduleId: string, engineVersion: number, gains: InputGains = []): string | null {
  const s = eqSlot(t, moduleId);
  return s ? inputKeyAt(p, t, s.at, engineVersion, gains) : null;
}

/** What the EQ hears over the song, from silence (see `renderInputAt`). */
export function renderEqInput(engine: Engine, p: Project, t: Track, moduleId: string, sources: ReadonlyMap<string, SourceAudio>, gains: InputGains = []): CompInput | null {
  const s = eqSlot(t, moduleId);
  return s ? renderInputAt(engine, p, t, s.at, sources, gains) : null;
}

/** What a point's level series depends on besides the input: its filter, where it acts and its
 *  detector (the engine's defaults for a still point: 10 ms attack, 120 ms release, peak, its own
 *  frequency). */
export function eqDetectorKey(b: EqBand): string {
  const d = b.dynamic;
  return `${b.kind}|${b.freq}|${b.q}|${b.place ?? "stereo"}|${d?.listenHz ?? 0}|${d?.attackMs ?? 10}|${d?.releaseMs ?? 120}|${d?.detect ?? "peak"}`;
}

/** The analyser's rows (the artifact's 360, from 10 Hz to 24 kHz). */
export const EQ_ROWS = 360;
const EQ_FMIN = 10;
const EQ_FMAX = 24_000;

/** The analyser over what the EQ hears (the artifact's specPlanes): `cols` frames across the song,
 *  at most the artifact's 480 (eight a second for a short song), each its 16384-sample window
 *  (rescaled to the rate) read as a loop, as Mid and Side planes of `EQ_ROWS` rows, −120..0 dB
 *  as 0..255, row by row; and each row's mean power over the song, Mid and Side together, in dB.
 *  Column `c` is centred on project sample `from + (c + 0.5) × span / cols`. */
export interface EqSpectrumData {
  readonly fmin: number;
  readonly fmax: number;
  readonly db: Float32Array<ArrayBuffer>;
  readonly cols: number;
  readonly mid: Uint8Array<ArrayBuffer>;
  readonly side: Uint8Array<ArrayBuffer> | null;
  readonly from: number;
  readonly span: number;
}

/** The engine reads the input once for every measure of a job. */
function withInput<T>(engine: Engine, input: CompInput, f: (l: EngineBuffer, r: EngineBuffer | null) => T): T {
  const l = engine.load(input.l);
  let r: EngineBuffer | null = null;
  try {
    r = input.r ? engine.load(input.r) : null;
    return f(l, r);
  } finally {
    engine.free(l);
    if (r) engine.free(r);
  }
}

/** The analyser of an input (null under 4096 samples, too short for its window). */
export function eqSpectrumOf(engine: Engine, input: CompInput, rate: number): EqSpectrumData | null {
  const n = input.r ? Math.min(input.l.length, input.r.length) : input.l.length;
  if (n < 4096) return null;
  const cols = Math.max(96, Math.min(480, Math.round((n / rate) * 8)));
  const planes = withInput(engine, input, (l, r) => engine.eqPlanes(l, r, rate, cols, EQ_ROWS, EQ_FMIN, EQ_FMAX));
  const side = input.r ? planes.side : null;
  // Each row's mean power, back in dB. Display only (the artifact's own sum).
  const db = new Float32Array(EQ_ROWS);
  const pow = (b: number) => 10 ** (((b / 255) * 120 - 120) / 10);
  for (let row = 0; row < EQ_ROWS; row++) {
    let sum = 0;
    for (let c = 0; c < cols; c++) sum += pow(planes.mid[row * cols + c]!) + (side ? pow(side[row * cols + c]!) : 0);
    db[row] = 10 * Math.log10(sum / cols + 1e-12);
  }
  return { fmin: EQ_FMIN, fmax: EQ_FMAX, db, cols, mid: planes.mid, side, from: input.from, span: n };
}

/** A point's level over the song as its detector reads it (the artifact's level series): one value
 *  in dB every `blk` samples (about 0.67 ms) from project sample `from`. */
export interface EqLevelsData {
  readonly levels: Float32Array<ArrayBuffer>;
  readonly from: number;
  readonly blk: number;
}

/** Each point's level series over an input, reading it once (null for a point it cannot measure,
 *  or an input under 4096 samples). */
export function eqLevelsOf(engine: Engine, input: CompInput, rate: number, bands: readonly EqBand[]): (EqLevelsData | null)[] {
  const n = input.r ? Math.min(input.l.length, input.r.length) : input.l.length;
  if (n < 4096 || bands.length === 0) return bands.map(() => null);
  const blk = Math.max(1, Math.round((rate * 2) / 3_000));
  return withInput(engine, input, (l, r) =>
    bands.map((b) => {
      try {
        return { levels: engine.eqBandLevelsOf(l, r, rate, b) as Float32Array<ArrayBuffer>, from: input.from, blk };
      } catch {
        return null;
      }
    }),
  );
}

/** The EQ window's stereo readouts (the artifact's): the correlation of Left and Right after the
 *  EQ and with it bypassed, the same below 150 Hz, and the Side's share of the power. */
export interface EqReadoutData {
  readonly rho: number;
  readonly rho0: number;
  readonly low: number;
  readonly side: number;
}

/** Where the readouts' 500 ms start for a playhead: on a 250 ms grid from the song's start, the
 *  playhead in its second half. */
export function eqReadoutStart(p: Project, playhead: number): number {
  const hop = Math.max(1, Math.round(p.rate / 4));
  const from = projectStart(p);
  return from + hop * Math.max(0, Math.round((Math.max(from, playhead) - from - hop) / hop));
}

/** The readouts over the 500 ms from `w0`, through the channel's live modules up to the EQ, one
 *  second run in first so filters and detectors have settled (null when the EQ is gone or the
 *  window holds nothing to read). `gains`: the measured auto-gains of those modules, the EQ's own
 *  included, as playback uses them. */
export function eqReadoutOf(engine: Engine, p: Project, t: Track, moduleId: string, sources: ReadonlyMap<string, SourceAudio>, w0: number, gains: InputGains = []): EqReadoutData | null {
  const s = eqSlot(t, moduleId);
  if (!s) return null;
  const rate = p.rate;
  const hop = Math.max(1, Math.round(rate / 4));
  const pre = Math.max(0, Math.min(rate, w0));
  const upto = t.modules.slice(0, s.at + 1);
  const one = (mods: readonly Module[]): { rho: number; low: number; side: number } | null => {
    const tt: Track = { ...t, modules: mods };
    const q: Project = { ...p, tracks: [tt], auxes: [], groups: [] };
    const chains = new LiveChains(engine, rate);
    try {
      // The measured auto-gains playback uses (the EQ's own included), never whatever the last
      // job left behind.
      chains.useAutoGains(new Map(gains), q);
      chains.sync(q);
      const r = renderChannel(engine, q, tt, sources, chains, w0 - pre, pre + 2 * hop);
      try {
        const cut = (b: EngineBuffer): EngineBuffer => ({ ptr: b.ptr + pre * 4, length: 2 * hop });
        const c = engine.corrSeriesOf(cut(r.l), r.stereo ? cut(r.r) : null, rate);
        return c.rho.length ? { rho: c.rho[0]!, low: c.low[0]!, side: c.side[0]! } : null;
      } finally {
        freeTrack(engine, r);
      }
    } finally {
      chains.dispose();
    }
  };
  const after = one(upto);
  const before = one(upto.map((m) => (m.id === moduleId ? { ...m, bypass: true } : m)));
  return after && before ? { rho: after.rho, low: after.low, side: after.side, rho0: before.rho } : null;
}
