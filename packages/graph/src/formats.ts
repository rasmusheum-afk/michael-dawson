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
import { bounceFigures, channelFigures, type BounceFigures, type PanChannelAcc, type PanChannelFigures } from "./panstats.ts";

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

/** What PAN+'s window's figures read: the whole project but what cannot change its sound. */
export function panOverviewKey(p: Project, engineVersion: number): string {
  const { version: _v, nextId: _n, ho: _h, master: _m, ...rest } = p;
  return JSON.stringify([engineVersion, rest]);
}

/** PAN+'s window's figures as they cross between the worker and the page. */
export type PanOverviewValues = Omit<PanOverview, "channels" | "binEnergy"> & {
  readonly channels: readonly (readonly [string, PanChannelFigures])[];
  readonly binEnergy: readonly (readonly [string, number])[];
};
export const panOverviewValues = (o: PanOverview): PanOverviewValues => ({ ...o, channels: [...o.channels], binEnergy: [...o.binEnergy] });
export const panOverviewOf = (v: PanOverviewValues): PanOverview => ({ ...v, channels: new Map(v.channels), binEnergy: new Map(v.binEnergy) });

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

/** Keep level and Match loudness for the project's format, and, for PAN+'s window, the figures
 *  of every bounce (its `remix`): Stereo and Mono always, Binaural in Binaural, where the renders
 *  are made. `mono` is what Hold for mono plays: the Mono bounce's gains. */
export interface PanPlusMeasure {
  readonly gains: FormatGains;
  readonly mono: FormatGains;
  readonly overview: PanOverview | null;
}

/** PAN+'s window's figures for the whole mix. */
export interface PanOverview {
  /** The song's length in samples: the timeline's span. */
  readonly length: number;
  readonly stereo: BounceFigures;
  readonly mono: BounceFigures;
  /** Null outside Binaural, where no binaural render is made. */
  readonly binaural: BounceFigures | null;
  /** Each channel's figures, by id. */
  readonly channels: ReadonlyMap<string, PanChannelFigures>;
  /** Each channel's binaural render's mean power (both ears summed), where one is heard. */
  readonly binEnergy: ReadonlyMap<string, number>;
}

/** Measure Keep level and Match loudness for the project's format over the whole song. */
export async function measureFormats(engine: Engine, project: Project, sources: ReadonlyMap<string, SourceAudio>, input: FormatsInput): Promise<FormatGains> {
  return (await measurePanPlus(engine, project, sources, input, false)).gains;
}

/** The gains a format plays at from its measure: none when nothing needs measuring, Keep level
 *  alone with Match off. */
function gainsOf(project: Project, engineVersion: number, keep: ReadonlyMap<string, number>, stereoLufs: number, formatLufs: number | null): FormatGains {
  const format = formatOf(project);
  if (formatsKey(project, engineVersion) === null) return { ...NO_FORMAT_GAINS, format };
  if (!panPlusMixOf(project).match || formatLufs === null) return { ...NO_FORMAT_GAINS, keep, format };
  const d = stereoLufs - formatLufs;
  const matchDb = d < -MATCH_MAX_DB ? -MATCH_MAX_DB : d > MATCH_MAX_DB ? MATCH_MAX_DB : d;
  return { keep, matchDb, format, stereoLufs, formatLufs };
}

/** Measure PAN+ over the whole song: the format's gains, the Mono bounce's (Hold for mono) and,
 *  with `overview`, the window's figures. The format's gains are the same with or without it. */
export async function measurePanPlus(engine: Engine, project: Project, sources: ReadonlyMap<string, SourceAudio>, input: FormatsInput, overview: boolean): Promise<PanPlusMeasure> {
  const format = formatOf(project);
  const asStereo: Project = { ...project, outFormat: "stereo" };
  const asMono: Project = { ...project, outFormat: "mono" };
  const none: PanPlusMeasure = { gains: { ...NO_FORMAT_GAINS, format }, mono: { ...NO_FORMAT_GAINS, format: "mono" }, overview: null };
  if (!overview && formatsKey(project, engine.version) === null) return none;
  // Each bounce is measured over its own length, as its export would be: Binaural's runs on by the
  // room's tail.
  const end = exportEnd(asStereo, input.auxes, sources);
  const own = exportEnd(project, input.auxes, sources, input.binaural);
  if (end <= 0 || own <= 0) return none;
  const fold = new Map<string, [number, number]>();
  const stats = overview ? new Map<string, PanChannelAcc>() : undefined;
  let stereo = await renderRange(engine, asStereo, sources, input.auxes, 0, end, undefined, input.rides, undefined, input.compensation, { premaster: true, formats: NO_FORMAT_GAINS, foldEnergy: fold, ...(stats ? { panStats: stats } : {}) });
  if (!stereo) return none;
  const keep = new Map([...fold].map(([id, [t, a]]) => [id, engine.keepGain(t, a)] as const));
  const stereoLufs = lufsOf(engine, stereo.l, stereo.r, project.rate);
  // A bounce of the project in format `f` before Match, with Keep level.
  const bounce = (q: Project, length: number) => renderRange(engine, q, sources, input.auxes, 0, length, undefined, input.rides, input.binaural, input.compensation, { premaster: true, formats: { ...NO_FORMAT_GAINS, keep, format: formatOf(q) } });
  const match = panPlusMixOf(project).match;
  if (!overview) {
    if (!match) return { ...none, gains: gainsOf(project, engine.version, keep, stereoLufs, null) };
    const b = await bounce(project, own);
    return { ...none, gains: b ? gainsOf(project, engine.version, keep, stereoLufs, lufsOf(engine, b.l, b.r, project.rate)) : { ...NO_FORMAT_GAINS, keep, format } };
  }
  // Each bounce's figures are taken as soon as it is made and the bounce let go, so no more than
  // one whole-song bounce is held at a time.
  const rate = project.rate;
  const stereoFig = bounceFigures(engine, stereo.l, stereo.r, end, rate, 0, true, false, stereoLufs);
  stereo = null;
  let mono = await bounce(asMono, end);
  if (!mono) return none;
  const monoLufs = lufsOf(engine, mono.l, mono.r, rate);
  const monoGains = gainsOf(asMono, engine.version, keep, stereoLufs, monoLufs);
  const monoFig = bounceFigures(engine, mono.l, mono.r, end, rate, monoGains.matchDb, false, false, monoLufs);
  mono = null;
  let bin = format === "binaural" ? await bounce(project, own) : null;
  const binLufs = bin ? lufsOf(engine, bin.l, bin.r, rate) : null;
  const gains = gainsOf(project, engine.version, keep, stereoLufs, format === "mono" ? monoLufs : format === "binaural" ? binLufs : null);
  const binFig = bin && binLufs !== null ? bounceFigures(engine, bin.l, bin.r, end, rate, gains.matchDb, true, true, binLufs) : null;
  bin = null;
  const channels = new Map([...(stats ?? [])].map(([id, a]) => [id, channelFigures(a, end, rate)] as const));
  // Each channel's render's power per sample of the song, as its own audio's (`energy`) is, so
  // the polar view weighs the two alike; the render's room tail counts towards it.
  const binEnergy = new Map<string, number>();
  for (const [id, b] of input.binaural ?? []) {
    let e = 0;
    for (let j = 0; j < b.l.length; j++) e += b.l[j]! * b.l[j]! + b.r[j]! * b.r[j]!;
    binEnergy.set(id, e / end);
  }
  return { gains, mono: monoGains, overview: { length: end, stereo: stereoFig, mono: monoFig, binaural: binFig, channels, binEnergy } };
}
