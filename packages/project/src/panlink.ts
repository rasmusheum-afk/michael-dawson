// PAN+'s Link after the owner's PAN+ artifact (docs/spec/modules/pan-plus.md; owner's notes,
// 2026-12-10: "All FX should closely match their corresponding artifacts both in processing and
// interface"). One position per channel drives several dials: a mono channel's pan and its binaural
// angle; a stereo channel's balance, its fold in Mono and its binaural angle. The angle is the
// pan's within the pan range (±30°, ±60° or ±90° at the ends), and a channel behind the head stays
// behind. Width links a stereo channel's mid/side to its spread. Each dial follows linked (the same
// position) or offset (moved by as much), or not at all; ⌘ moves one dial alone. The maths here sets
// what the project keeps; the engine maps a pan lane to the angle with its own maths for the render.
import type { LinkMode, Module, PanPlus, PanPlusMix, Place, Position, Project, Track } from "./model.ts";
import { effectsOf } from "./effects.ts";

/** An older project's PAN+ settings for the mix: Link on at ±60°, no Match loudness, the Stereo
 *  bounce as it is. */
export const PANPLUS_MIX_OLDER: PanPlusMix = { link: true, range: 60, match: false, width: 1 };

export const panPlusMixOf = (p: Project): PanPlusMix => p.panPlus ?? PANPLUS_MIX_OLDER;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const D2R = Math.PI / 180;

/** The artifact's `wrap`: an angle brought to −180° up to 180°. */
export const wrap180 = (a: number): number => ((((a + 180) % 360) + 360) % 360) - 180;

/** The artifact's `pOfAz`: the pan position that stands for a binaural angle. */
export const pOfAz = (az: number, range: number): number => clamp(Math.sin(az * D2R) / Math.sin(range * D2R), -1, 1);

/** The artifact's `azOfP`: the binaural angle a pan position stands for; a place behind the head
 *  (`restAz`) stays behind. */
export function azOfP(p: number, range: number, restAz: number): number {
  let a = Math.asin(clamp(p, -1, 1) * Math.sin(range * D2R)) / D2R;
  if (Math.cos(restAz * D2R) < -1e-6) a = 180 - a;
  return wrap180(a);
}

/** The artifact's `balOf`: a stereo channel's balance from its side gains. */
export const balOf = (c: { readonly gl: number; readonly gr: number }): number => clamp((c.gr - c.gl) / 20, -1, 1);

/** The artifact's `setBal`: side gains for a balance, the far side down 20 dB × its amount. */
export function balGains(b: number): { gl: number; gr: number } {
  const v = clamp(b, -1, 1);
  return { gl: v > 0 ? -20 * v : 0, gr: v < 0 ? 20 * v : 0 };
}

/** The clip effects whose result always has two sides (a mono clip comes out stereo). */
const TWO_SIDED: readonly Module["kind"][] = ["reverb", "chorus", "delay"];

/** Whether a channel is stereo, as the mix plays it: a clip or take from a file with two sides,
 *  or one whose effects make it two-sided (owner's notes, 2026-12-10: a reverb makes a mono clip
 *  stereo, "the channel being stereo then"). */
export function isStereoChannel(p: Project, t: Track): boolean {
  return [...t.clips, ...t.takes].some((c) => (p.pool.find((s) => s.id === c.source)?.channels ?? 1) > 1 || effectsOf(p, c).some((m) => TWO_SIDED.includes(m.kind)));
}

/** A PAN+ channel's position (its place, linked or not, and its recorded passes). The place is
 *  the channel's own: Link keeps it in step when a dial moves. */
export function panPlusPosition(t: Track): Position {
  return t.position ?? { linked: true, place: { az: 0, el: 0, dist: 1.2 }, passes: [], active: -1 };
}

/** How a channel's position or width dials follow each other now: off when Link is off for the
 *  mix. */
export function linkMode(p: Project, t: Track, which: "pos" | "wid"): LinkMode {
  if (!t.panPlus || !panPlusMixOf(p).link) return 0;
  return t.panPlus.link[which];
}

/** The dials one position drives (the artifact's `posList`). */
export type PositionDial = "pan" | "bal" | "fold" | "az";

interface State {
  pan: number;
  settings: PanPlus;
  place: Place;
}

function getP(s: State, d: PositionDial, range: number): number {
  if (d === "pan") return s.pan;
  if (d === "fold") return s.settings.fold;
  if (d === "bal") return balOf(s.settings);
  return pOfAz(s.place.az, range);
}

function putP(s: State, d: PositionDial, v: number, range: number): void {
  const x = clamp(v, -1, 1);
  if (d === "pan") s.pan = x;
  else if (d === "fold") s.settings = { ...s.settings, fold: x };
  else if (d === "bal") s.settings = { ...s.settings, ...balGains(x) };
  else s.place = { ...s.place, az: azOfP(x, range, s.place.az) };
}

function stateOf(t: Track, pp: PanPlus): State {
  return { pan: t.pan, settings: pp, place: panPlusPosition(t).place };
}

function trackOf(t: Track, s: State, stereo: boolean): Track {
  // A stereo channel's pan is its balance, so the Desk's pan and a pan lane drive it.
  const pan = stereo ? balOf(s.settings) : s.pan;
  return { ...t, pan, panPlus: s.settings, position: { ...panPlusPosition(t), place: s.place } };
}

/** Move one of a PAN+ channel's position dials (the artifact's `posSet`): `change` sets it, then
 *  the others follow when Link ties them, unless `alone`. A stereo channel's pan is its balance. */
export function movePosition(p: Project, t: Track, dial: PositionDial, change: (s: { pan: number; settings: PanPlus; place: Place }) => void, alone = false): Track {
  const pp = t.panPlus;
  if (!pp) return t;
  const stereo = isStereoChannel(p, t);
  const range = panPlusMixOf(p).range;
  const d: PositionDial = stereo && dial === "pan" ? "bal" : dial;
  const s = stateOf(t, pp);
  const old = getP(s, d, range);
  change(s);
  const mode = alone ? 0 : linkMode(p, t, "pos");
  if (mode !== 0) {
    const delta = getP(s, d, range) - old;
    if (delta !== 0) {
      const list: PositionDial[] = stereo ? ["bal", "fold", "az"] : ["pan", "az"];
      for (const o of list) if (o !== d) putP(s, o, mode === 2 ? getP(s, o, range) + delta : getP(s, d, range), range);
    }
  }
  return trackOf(t, s, stereo);
}

/** Mid/side as a linked spread gives it: the widest spread, 120°, is an even mid/side balance,
 *  never the side alone (owner's list, 2026-12-19), and no spread is the mid alone. A mid/side
 *  past even keeps the spread at 120°. */
export const spreadOfMs = (ms: number) => clamp(120 * (1 + ms), 0, 120);
export const msOfSpread = (spread: number) => clamp(spread / 120 - 1, -1, 0);

/** Move one of a stereo channel's width dials (the artifact's `widSet`): mid/side and spread follow
 *  each other (spreadOfMs, msOfSpread) when Link ties them, unless `alone`. */
export function moveWidth(p: Project, t: Track, dial: "ms" | "spread", value: number, alone = false): Track {
  const pp = t.panPlus;
  if (!pp) return t;
  const widOf = (c: PanPlus) => (dial === "ms" ? c.ms : msOfSpread(c.spread));
  const old = widOf(pp);
  let c: PanPlus = dial === "ms" ? { ...pp, ms: value } : { ...pp, spread: value };
  const mode = alone ? 0 : linkMode(p, t, "wid");
  const delta = widOf(c) - old;
  if (mode !== 0 && delta !== 0) {
    if (dial === "ms") c = { ...c, spread: spreadOfMs(mode === 2 ? msOfSpread(c.spread) + delta : c.ms) };
    else c = { ...c, ms: clamp(mode === 2 ? c.ms + delta : msOfSpread(c.spread), -1, 1) };
  }
  return { ...t, panPlus: c };
}

/** A new pan range (the artifact's `syncPositions`): every channel with linked position dials
 *  takes the angle (and a stereo channel the fold) of where it is panned, ahead of the head. */
export function syncRange(p: Project, range: number): Project {
  const sync = (t: Track): Track => {
    const pp = t.panPlus;
    if (!pp || pp.link.pos === 0) return t;
    const stereo = isStereoChannel(p, t);
    const pos = stereo ? balOf(pp) : t.pan;
    const place = { ...panPlusPosition(t).place, az: azOfP(pos, range, 0) };
    return { ...t, ...(stereo ? { panPlus: { ...pp, fold: pos } } : {}), position: { ...panPlusPosition(t), place } };
  };
  return { ...p, tracks: p.tracks.map(sync) };
}
