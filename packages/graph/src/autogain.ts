// Auto-gain on the Desk, measured over the whole song (owner's notes, 2026-12-10; the owner's
// LUFS compressor artifact). Each EQ or Compressor with auto-gain on is held as loud as its input
// by one gain per setting, sqrt(ΣE_in / ΣE_out) over the whole song, E being the K-weighted power.
// One offline pass renders the mix with every strip heard and reads what each module measured;
// playback and every render then use those values as they are, so the level never depends on
// where Play was pressed and an export sounds as playback did. The pass is pure: the same project
// and sources give the same values.
import type { Engine } from "@md/engine-wasm";
import type { LanePoint, Project, SendSolution } from "@md/project";
import type { AuxAudio } from "./aux.ts";
import { autoGained, LiveChains, type AutoGainValue } from "./chains.ts";
import { EXPORT_CHUNK_MS, exportEnd } from "./export.ts";
import { renderMix, type SourceAudio } from "./mix.ts";

/** Every strip heard: a module's gain is measured on the song as it meets it, whatever is muted
 *  or soloed at the moment, so muting another channel never moves it. */
function allHeard(p: Project): Project {
  const open = <T extends { readonly mute: boolean; readonly solo: boolean }>(t: T): T => ({ ...t, mute: false, solo: false });
  return { ...p, tracks: p.tracks.map(open), auxes: p.auxes.map(open), ...(p.groups ? { groups: p.groups.map(open) } : {}) };
}

/** What the measure depends on, or null when no module has auto-gain on. */
export function autoGainKey(p: Project, engineVersion: number): string | null {
  const strips = [...p.tracks, ...p.auxes, ...(p.groups ?? [])];
  if (!strips.some((t) => t.modules.some(autoGained))) return null;
  const { version: _v, nextId: _n, ho: _h, master: _m, ...rest } = allHeard(p);
  return JSON.stringify([engineVersion, rest]);
}

export interface MeasureOptions {
  readonly auxes?: ReadonlyMap<string, AuxAudio>;
  readonly rides?: ReadonlyMap<string, readonly LanePoint[]>;
  readonly compensation?: ReadonlyMap<string, SendSolution>;
}

/** Each auto-gained module's one gain, by module id, measured over the whole song. A module that
 *  hears nothing (a channel with no audio) has none. */
export function measureAutoGains(engine: Engine, project: Project, sources: ReadonlyMap<string, SourceAudio>, opts: MeasureOptions = {}): Map<string, AutoGainValue> {
  const p = allHeard(project);
  if (autoGainKey(p, engine.version) === null) return new Map();
  const auxes = opts.auxes ?? new Map<string, AuxAudio>();
  const end = exportEnd(p, auxes, sources);
  const chains = new LiveChains(engine, p.rate);
  try {
    const chunk = Math.round((EXPORT_CHUNK_MS / 1000) * p.rate);
    for (let at = 0; at < end; at += chunk) {
      const n = at + chunk <= end ? chunk : end - at;
      renderMix(engine, p, sources, at, n, { chains, auxes, premaster: true, ...(opts.rides ? { rides: opts.rides } : {}), ...(opts.compensation ? { compensation: opts.compensation } : {}) });
    }
    return chains.measuredAutoGains(p);
  } finally {
    chains.dispose();
  }
}
