// Stems in one pass (owner's list for version 8; docs/spec/panels/export.md, "Stems"): one file
// per channel, group bus and aux, every file from the same sample to the end of the longest tail.
// Each stem is the mix render with only that strip heard and before the master, so a stem sounds
// as the strip does in the mix: a channel through its own chain, fader and pan (straight to the
// master, not through its group), a group bus with its channels through its chain and fader, an
// aux's return. Mute and solo are ignored: a stem is the strip on its own.
import type { Project, Track } from "@md/project";

export type StemKind = "channel" | "group" | "aux";

export interface StemTarget {
  readonly id: string;
  readonly kind: StemKind;
  readonly name: string;
}

/** Every strip a stem can be made of, in Desk order: channels, group buses, auxes. */
export function stemTargets(p: Project): StemTarget[] {
  return [
    ...p.tracks.map((t) => ({ id: t.id, kind: "channel" as const, name: t.name })),
    ...(p.groups ?? []).map((g) => ({ id: g.id, kind: "group" as const, name: g.name })),
    ...p.auxes.map((a) => ({ id: a.id, kind: "aux" as const, name: a.name })),
  ];
}

const heard = (t: Track): Track => (t.mute || t.solo ? { ...t, mute: false, solo: false } : t);
const silent = (t: Track): Track => (t.mute && !t.solo ? t : { ...t, mute: true, solo: false });
const direct = (t: Track): Track => {
  if (t.out === undefined) return heard(t);
  const { out: _out, ...rest } = t;
  return heard(rest);
};

/** The project with only one strip heard. Null when no strip has that id. The auxes' audio is
 *  rendered from the whole project, so an aux stem holds every send to it. */
export function stemProject(p: Project, id: string): Project | null {
  const kind = stemTargets(p).find((x) => x.id === id)?.kind;
  if (!kind) return null;
  const groups = p.groups ? { groups: p.groups.map((g) => (kind === "group" && g.id === id ? heard(g) : silent(g))) } : {};
  return {
    ...p,
    tracks: p.tracks.map((t) => (kind === "channel" && t.id === id ? direct(t) : kind === "group" && t.out === id ? heard(t) : silent(t))),
    auxes: p.auxes.map((a) => (kind === "aux" && a.id === id ? heard(a) : silent(a))),
    ...groups,
  };
}

/** Whether both sides are the same to the bit: the stem is written as one channel. */
export function sameSides(l: Float32Array, r: Float32Array): boolean {
  if (l.length !== r.length) return false;
  for (let i = 0; i < l.length; i++) if (l[i] !== r[i]) return false;
  return true;
}

/** File names for the stems: the strip's name, made safe for a file system and unique. */
export function stemFileNames(targets: readonly StemTarget[]): Map<string, string> {
  const used = new Set<string>();
  const out = new Map<string, string>();
  for (const t of targets) {
    const base = t.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").trim() || t.kind;
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} ${n}`;
    used.add(name.toLowerCase());
    out.set(t.id, name);
  }
  return out;
}
