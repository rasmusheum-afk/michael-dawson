// PAN+'s whole-song measure for the Mono and Binaural formats, after the owner's PAN+ artifact:
// Keep level (a stereo channel's fold lifted by what cancels in it over the song, at most +6 dB)
// and Match loudness (the format's bounce, before the master, as loud as Stereo's, within ±12 dB:
// the artifact's ¼ to 4). Stereo is rendered first, gathering each Keep-level channel's fold; then
// the format's own bounce with those lifts. The artifact also turns all three formats down
// together so the loudest peaks under −0.26 dBFS for its playback; here the master fader and the
// master chain do that job, so it is left out (docs/spec/gaps.md).
import type { Engine } from "@md/engine-wasm";
import { formatOf, panPlusMixOf, type LanePoint, type Project, type SendSolution } from "@md/project";
import { exportEnd, renderRange } from "./export.ts";
import { NO_FORMAT_GAINS, type FormatGains } from "./formatgains.ts";
import type { AuxAudio } from "./aux.ts";
import type { BinauralAudio } from "./binaural.ts";
import type { SourceAudio } from "./mix.ts";

/** The most Match loudness moves a format: 20·log10(4) dB, the artifact's clamp of ¼ to 4. */
export const MATCH_MAX_DB = 12.041199826559248;

/** What the measure reads, or null when nothing needs measuring (Stereo; Mono or Binaural with
 *  Match off and no channel keeping level). */
export function formatsKey(p: Project, engineVersion: number): string | null {
  if (formatOf(p) === "stereo") return null;
  if (!panPlusMixOf(p).match && !p.tracks.some((t) => t.panPlus?.keep)) return null;
  const { version: _v, nextId: _n, ho: _h, master: _m, ...rest } = p;
  return JSON.stringify([engineVersion, rest]);
}

/** The artifact's reading: −70 when nothing passes the gate. */
const gated = (lufs: number) => (lufs > -70 ? lufs : -70);

function lufsOf(engine: Engine, l: Float32Array, r: Float32Array, rate: number): number {
  const bl = engine.load(l);
  const br = engine.load(r);
  try {
    return gated(engine.integratedLoudness(bl, br, rate));
  } finally {
    engine.free(bl);
    engine.free(br);
  }
}

export interface FormatsInput {
  readonly auxes: ReadonlyMap<string, AuxAudio>;
  readonly rides?: ReadonlyMap<string, readonly LanePoint[]>;
  readonly binaural?: ReadonlyMap<string, BinauralAudio>;
  readonly compensation?: ReadonlyMap<string, SendSolution>;
}

/** Measure Keep level and Match loudness for the project's format over the whole song. */
export async function measureFormats(engine: Engine, project: Project, sources: ReadonlyMap<string, SourceAudio>, input: FormatsInput): Promise<FormatGains> {
  const format = formatOf(project);
  if (formatsKey(project, engine.version) === null) return { ...NO_FORMAT_GAINS, format };
  // Each bounce is measured over its own length, as its export would be: Binaural's runs on by the
  // room's tail.
  const asStereo: Project = { ...project, outFormat: "stereo" };
  const end = exportEnd(asStereo, input.auxes, sources);
  const own = exportEnd(project, input.auxes, sources, input.binaural);
  if (end <= 0 || own <= 0) return { ...NO_FORMAT_GAINS, format };
  const fold = new Map<string, [number, number]>();
  const stereo = await renderRange(engine, asStereo, sources, input.auxes, 0, end, undefined, input.rides, undefined, input.compensation, { premaster: true, formats: NO_FORMAT_GAINS, foldEnergy: fold });
  const keep = new Map([...fold].map(([id, [t, a]]) => [id, engine.keepGain(t, a)] as const));
  if (!panPlusMixOf(project).match || !stereo) return { ...NO_FORMAT_GAINS, keep, format };
  const bounce = await renderRange(engine, project, sources, input.auxes, 0, own, undefined, input.rides, input.binaural, input.compensation, { premaster: true, formats: { ...NO_FORMAT_GAINS, keep, format } });
  if (!bounce) return { ...NO_FORMAT_GAINS, keep, format };
  const stereoLufs = lufsOf(engine, stereo.l, stereo.r, project.rate);
  const formatLufs = lufsOf(engine, bounce.l, bounce.r, project.rate);
  const d = stereoLufs - formatLufs;
  const matchDb = d < -MATCH_MAX_DB ? -MATCH_MAX_DB : d > MATCH_MAX_DB ? MATCH_MAX_DB : d;
  return { keep, matchDb, format, stereoLufs, formatLufs };
}
