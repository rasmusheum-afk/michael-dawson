// The Mix export render (docs/spec/panels/export.md; draft p. 3). Offline, in chunks, with fresh
// live chains carried from the start of the range, so it matches playback from that point; auxes
// are rendered first. Between chunks the caller may report progress and cancel.
import type { BinauralAudio } from "./binaural.ts";
import type { SendSolution } from "@md/project";
import type { Engine } from "@md/engine-wasm";
import { formatOf, projectLength, type LanePoint, type Project } from "@md/project";
import { renderAux, type AuxAudio } from "./aux.ts";
import { LiveChains } from "./chains.ts";
import type { FormatGains } from "./formatgains.ts";
import type { PanChannelAcc } from "./panstats.ts";
import { renderMix, type SourceAudio } from "./mix.ts";
import { fxEnd } from "./clipfx.ts";

export const EXPORT_CHUNK_MS = 500;

/** The whole project: every clip, every processed clip's tail and every aux's tail; in the
 *  Binaural format, every channel's render with its room's tail. */
export function exportEnd(project: Project, auxes: ReadonlyMap<string, AuxAudio>, sources: ReadonlyMap<string, SourceAudio> = new Map(), binaural?: ReadonlyMap<string, BinauralAudio>): number {
  let end = fxEnd(project, sources);
  for (const a of auxes.values()) end = a.l.length > end ? a.l.length : end;
  if (binaural && formatOf(project) === "binaural") for (const b of binaural.values()) end = b.l.length > end ? b.l.length : end;
  return end;
}

export function renderAllAuxes(engine: Engine, project: Project, sources: ReadonlyMap<string, SourceAudio>): Map<string, AuxAudio> {
  return new Map(project.auxes.map((a) => [a.id, renderAux(engine, project, a.id, sources)]));
}

/** Render [from, to) of the mix. `step` is called after each chunk with the samples done; when
 *  it resolves false the render stops and returns null. */
export async function renderRange(
  engine: Engine,
  project: Project,
  sources: ReadonlyMap<string, SourceAudio>,
  auxes: ReadonlyMap<string, AuxAudio>,
  from: number,
  to: number,
  step?: (done: number, total: number) => Promise<boolean>,
  rides?: ReadonlyMap<string, readonly LanePoint[]>,
  binaural?: ReadonlyMap<string, BinauralAudio>,
  compensation?: ReadonlyMap<string, SendSolution>,
  master?: { readonly master?: { readonly l: Float32Array; readonly r: Float32Array }; readonly premaster?: boolean; readonly formats?: FormatGains; readonly foldEnergy?: Map<string, [number, number]>; readonly panStats?: Map<string, PanChannelAcc> },
): Promise<{ l: Float32Array<ArrayBuffer>; r: Float32Array<ArrayBuffer> } | null> {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to <= from) throw new RangeError("Choose a range that is longer than nothing.");
  const total = to - from;
  const l = new Float32Array(total);
  const r = new Float32Array(total);
  const chunk = Math.round((EXPORT_CHUNK_MS / 1000) * project.rate);
  const chains = new LiveChains(engine, project.rate);
  if (master?.formats) chains.useFormats(master.formats);
  try {
    for (let at = 0; at < total; at += chunk) {
      const n = at + chunk <= total ? chunk : total - at;
      const m = renderMix(engine, project, sources, from + at, n, { chains, auxes, ...(rides ? { rides } : {}), ...(binaural ? { binaural } : {}), ...(compensation ? { compensation } : {}), ...(master?.master ? { master: master.master } : {}), ...(master?.premaster ? { premaster: true } : {}), ...(master?.foldEnergy ? { foldEnergy: master.foldEnergy } : {}), ...(master?.panStats ? { panStats: master.panStats } : {}) });
      l.set(m.l, at);
      r.set(m.r, at);
      if (step && !(await step(at + n, total))) return null;
    }
    return { l, r };
  } finally {
    chains.dispose();
  }
}

/** Interleave left and right (a copy, no arithmetic). */
export function interleave(l: Float32Array, r: Float32Array): Float32Array<ArrayBuffer> {
  const out = new Float32Array(l.length * 2);
  for (let i = 0; i < l.length; i++) {
    out[i * 2] = l[i]!;
    out[i * 2 + 1] = r[i]!;
  }
  return out;
}
