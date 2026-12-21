// Module parameter lanes on the live path (owner's list for version 8: "A" arms every control
// that shapes the sound). A strip's parameter lanes are read at the start of each step of
// `PARAM_STEP` samples on the song's time line and their values put into the modules, so the live
// chains are pushed the new setting there, gliding as they do when the control is turned. The
// steps sit on the time line, so playback in blocks and a whole render hear the same thing.
import { laneDbAt, PARAM_STEP, withParam, type Module, type Project, type Track } from "@md/project";

/** Whether any strip has a parameter lane that plays. */
export function hasParamLanes(p: Project): boolean {
  return [...p.tracks, ...p.auxes, ...(p.groups ?? [])].some((t) => t.lanes.some((l) => l.target === "param" && l.active >= 0 && (l.passes[l.active]?.length ?? 0) > 0));
}

const memo = new WeakMap<Project, { key: string; out: Project }>();

/** The project as its parameter lanes set it at sample `at` (rounded down to its step). The same
 *  project object comes back while the values stay the same, so the chains are not pushed again. */
export function automatedAt(p: Project, at: number): Project {
  const step = at - (at % PARAM_STEP);
  const values: number[] = [];
  const strip = (t: Track): Track => {
    const lanes = t.lanes.filter((l) => l.target === "param" && l.active >= 0 && (l.passes[l.active]?.length ?? 0) > 0);
    if (lanes.length === 0) return t;
    let modules: readonly Module[] = t.modules;
    for (const l of lanes) {
      const v = laneDbAt(l.passes[l.active]!, step);
      if (v === null) continue;
      values.push(v);
      modules = modules.map((m) => (m.id === l.module ? withParam(m, l.param!, v) : m));
    }
    return modules === t.modules ? t : { ...t, modules };
  };
  const tracks = p.tracks.map(strip);
  const auxes = p.auxes.map(strip);
  const groups = p.groups?.map(strip);
  const key = values.join(",");
  const had = memo.get(p);
  if (had && had.key === key) return had.out;
  const out: Project = { ...p, tracks, auxes, ...(groups ? { groups } : {}) };
  memo.set(p, { key, out });
  return out;
}

/** Split [from, from + length) at the parameter steps: each piece with its start. */
export function paramPieces(from: number, length: number): { from: number; length: number }[] {
  const out: { from: number; length: number }[] = [];
  let at = from;
  const end = from + length;
  while (at < end) {
    const next = Math.min(end, at - (at % PARAM_STEP) + PARAM_STEP);
    out.push({ from: at, length: next - at });
    at = next;
  }
  return out;
}
