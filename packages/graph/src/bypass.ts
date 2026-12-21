// Bypass a whole chain (owner's list for version 8): hold B outside a module window to hear the
// selected strips without their modules, ⇧B for every strip and the master. A heard-only view of
// the project: the recipe is not changed and nothing is recorded.
import type { Project, Track } from "@md/project";

const off = (t: Track): Track => (t.modules.length && t.modules.some((m) => !m.bypass) ? { ...t, modules: t.modules.map((m) => (m.bypass ? m : { ...m, bypass: true })) } : t);

/** The project as heard with these strips' chains bypassed. An aux is its chain's return, so a
 *  bypassed aux is left out; "all" also bypasses the master's modules and leaves out every aux. */
export function chainBypassed(p: Project, strips: readonly string[] | "all"): Project {
  const hit = (id: string) => strips === "all" || strips.includes(id);
  return {
    ...p,
    tracks: p.tracks.map((t) => (hit(t.id) ? off(t) : t)),
    auxes: p.auxes.map((a) => (hit(a.id) ? { ...off(a), mute: true, solo: false } : a)),
    ...(p.groups ? { groups: p.groups.map((g) => (hit(g.id) ? off(g) : g)) } : {}),
    ...(strips === "all" && p.master ? { master: { ...p.master, modules: p.master.modules.map((m) => (m.bypass ? m : { ...m, bypass: true })) } } : {}),
  };
}
