// Sidechains (version 8, the owner's list): a Compressor keyed from another channel (p. 50,
// "Sidechain in one gesture") and the Volume shaper. Both are worked out over the whole song from
// the source channels' own sound (their clips, before their modules and fader) and heard as a
// gain after the host channel's chain, at its fader, as Smart-rider's ride is. The render is pure:
// the same project and sources give the same points.
import type { Engine } from "@md/engine-wasm";
import { laneDbAt, projectStart, samples, shaperShape, type CompLoomModule, type LanePoint, type Project, type ShaperModule, type Track } from "@md/project";
import { fxEnd } from "./clipfx.ts";
import { compView, inputKeyAt, type CompInput } from "./compview.ts";
import { freeTrack, renderTrack, type SourceAudio } from "./mix.ts";

/** The Volume shaper's look-ahead: its envelope starts this long before the trigger. */
export const SHAPER_LOOKAHEAD_MS = 10;
/** A trigger is armed again once the sources fall this far under the threshold, dB. */
export const SHAPER_REARM_DB = 3;

/** The modules on a channel that a sidechain drives, in order. */
export function keyedModules(t: Track): (CompLoomModule | ShaperModule)[] {
  return t.modules.filter((m): m is CompLoomModule | ShaperModule => !m.bypass && ((m.kind === "comp" && m.design === "loom" && m.key !== undefined) || (m.kind === "shaper" && m.sources.length > 0)));
}

const sourcesOf = (m: CompLoomModule | ShaperModule): readonly string[] => (m.kind === "shaper" ? m.sources : [m.key!]);

/** What a channel's sidechain gains depend on: the keyed modules' settings and their sources'
 *  sound. Null when nothing on it is keyed. */
export function keyedKey(p: Project, t: Track, engineVersion: number): string | null {
  const ms = keyedModules(t);
  if (ms.length === 0) return null;
  const src = [...new Set(ms.flatMap(sourcesOf))].map((id) => {
    const s = p.tracks.find((x) => x.id === id);
    return s ? [id, inputKeyAt(p, s, 0, engineVersion)] : [id, null];
  });
  return JSON.stringify([engineVersion, p.rate, ms.map(({ id: _id, ...rest }) => rest), src]);
}

/** The sources' own sound summed over the song, from its start. */
function keySignal(engine: Engine, p: Project, ids: readonly string[], sources: ReadonlyMap<string, SourceAudio>): CompInput | null {
  const from = projectStart(p);
  const total = fxEnd(p, sources) - from;
  if (total <= 0) return null;
  const l = new Float32Array(total);
  const r = new Float32Array(total);
  let stereo = false;
  for (const id of ids) {
    const s = p.tracks.find((x) => x.id === id);
    if (!s) continue;
    const tr = renderTrack(engine, p, s, sources, from, total);
    try {
      const a = engine.read(tr.l);
      const b = tr.stereo ? engine.read(tr.r) : a;
      stereo ||= tr.stereo;
      for (let i = 0; i < total; i++) {
        l[i] = l[i]! + a[i]!;
        r[i] = r[i]! + b[i]!;
      }
    } finally {
      freeTrack(engine, tr);
    }
  }
  return { from, l, r: stereo ? r : null };
}

/** A keyed Compressor's gain, dB per millisecond from the song's start, as the compressor would
 *  apply it with the source as its input. */
function compGains(engine: Engine, input: CompInput, rate: number, m: CompLoomModule): LanePoint[] {
  const v = compView(engine, input, rate, { ...m, autoGain: false }, new Map());
  const out: LanePoint[] = [];
  for (let i = 0; i < v.gain.length; i++) out.push({ at: samples(input.from + Math.round((i * rate) / 1000)), db: v.gain[i]! + m.makeupDb });
  return out;
}

/** Where the Volume shaper triggers, in ms from the song's start: each time the sources' peak in
 *  a millisecond reaches the threshold after falling 3 dB under it. */
export function shaperTriggers(engine: Engine, input: CompInput, rate: number, thresholdDb: number): number[] {
  const thr = engine.dbToGain(thresholdDb);
  const rearm = engine.dbToGain(thresholdDb - SHAPER_REARM_DB);
  const per = rate / 1000;
  const n = Math.floor(input.l.length / per);
  const out: number[] = [];
  let armed = true;
  for (let k = 0; k < n; k++) {
    let pk = 0;
    const a = Math.round(k * per);
    const b = Math.round((k + 1) * per);
    for (let i = a; i < b; i++) {
      const x = Math.abs(input.l[i]!);
      if (x > pk) pk = x;
      if (input.r) {
        const y = Math.abs(input.r[i]!);
        if (y > pk) pk = y;
      }
    }
    if (armed && pk >= thr) {
      out.push(k);
      armed = false;
    } else if (!armed && pk < rearm) armed = true;
  }
  return out;
}

/** The envelope's share of the depth `t` ms after its start (straight between points). */
export function shapeAt(pts: readonly { readonly t: number; readonly v: number }[], t: number): number {
  if (pts.length === 0 || t < pts[0]!.t) return 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if (t <= b.t) return a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t);
  }
  return pts[pts.length - 1]!.v;
}

/** The Volume shaper's gain, dB per millisecond: each trigger lays the envelope from 10 ms before
 *  it; where two overlap, the deeper holds. Runs of the same value keep only their ends. */
function shaperGains(engine: Engine, input: CompInput, rate: number, m: ShaperModule): LanePoint[] {
  const pts = shaperShape(m);
  const len = pts[pts.length - 1]!.t;
  const per = rate / 1000;
  const n = Math.floor(input.l.length / per);
  const v = new Float64Array(n);
  for (const k of shaperTriggers(engine, input, rate, m.threshold)) {
    const s = k - SHAPER_LOOKAHEAD_MS;
    for (let j = Math.max(0, s); j < n && j - s <= len; j++) {
      const x = shapeAt(pts, j - s);
      if (x > v[j]!) v[j] = x;
    }
  }
  const out: LanePoint[] = [];
  for (let j = 0; j < n; j++) {
    const same = j > 0 && j < n - 1 && v[j - 1] === v[j] && v[j + 1] === v[j];
    if (!same) out.push({ at: samples(input.from + Math.round(j * per)), db: -m.depthDb * v[j]! });
  }
  return out;
}

/** Two gain lanes as one (dB added), at every point of either. */
export function sumLanes(a: readonly LanePoint[], b: readonly LanePoint[]): LanePoint[] {
  if (a.length === 0) return [...b];
  if (b.length === 0) return [...a];
  const at = [...new Set([...a.map((q) => q.at), ...b.map((q) => q.at)])].sort((x, y) => x - y);
  return at.map((t) => ({ at: samples(t), db: (laneDbAt(a, t) ?? 0) + (laneDbAt(b, t) ?? 0) }));
}

/** A channel's sidechain gain (the keyed Compressors' and Volume shapers' together), or null. */
export function keyedGains(engine: Engine, p: Project, t: Track, sources: ReadonlyMap<string, SourceAudio>): LanePoint[] | null {
  const ms = keyedModules(t);
  if (ms.length === 0) return null;
  let out: LanePoint[] = [];
  const inputs = new Map<string, CompInput | null>();
  for (const m of ms) {
    const ids = sourcesOf(m);
    const k = ids.join();
    if (!inputs.has(k)) inputs.set(k, keySignal(engine, p, ids, sources));
    const input = inputs.get(k);
    if (!input) continue;
    out = sumLanes(out, m.kind === "comp" ? compGains(engine, input, p.rate, m) : shaperGains(engine, input, p.rate, m));
  }
  return out.some((q) => q.db !== 0) ? out : null;
}

/** Every channel's sidechain gain, by channel id, with `rides` (Smart-rider's) added in. */
export function withKeyed(rides: ReadonlyMap<string, readonly LanePoint[]>, keyed: ReadonlyMap<string, readonly LanePoint[]>): Map<string, LanePoint[]> {
  const out = new Map<string, LanePoint[]>([...rides].map(([k, v]) => [k, [...v]]));
  for (const [id, g] of keyed) out.set(id, out.has(id) ? sumLanes(out.get(id)!, g) : [...g]);
  return out;
}
