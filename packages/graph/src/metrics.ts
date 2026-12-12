// Master Metrics after the owner's Master Metrics artifact (reference/demos/master-metrics.html;
// docs/spec/modules/metering.md): what its reading needs from the render graph besides the master's
// own render. Display only: nothing here changes a sample of the mix.
import { activeMaster, type Project } from "@md/project";
import { audible } from "./mix.ts";

/** The vocal feed as solo plays it (p. 77: "a sidechain from the vocal bus or a stem tag from the
 *  DAW"): the project with only the feed's channels heard (the channel, or the channels the group
 *  bus sums, each through its chain and its group's) and every aux muted, so the feed is the
 *  vocal's own sound and its reverb counts with the rest. Null when none of those channels is heard
 *  in the mix (muted, or another strip soloed): the feed is silence. */
export function metricsFeed(p: Project, vocal: string): Project | null {
  const heard = new Set(audible(p).map((t) => t.id));
  const group = (p.groups ?? []).some((g) => g.id === vocal);
  const ids = new Set(p.tracks.filter((t) => heard.has(t.id) && (group ? t.out === vocal : t.id === vocal)).map((t) => t.id));
  if (ids.size === 0) return null;
  return {
    ...p,
    tracks: p.tracks.map((t) => (t.solo === ids.has(t.id) ? t : { ...t, solo: ids.has(t.id) })),
    ...(p.groups ? { groups: p.groups.map((g) => (g.solo ? { ...g, solo: false } : g)) } : {}),
    auxes: p.auxes.map((a) => ({ ...a, solo: false, mute: true })),
  };
}

/** Whether the master's render is the mix as it reaches the master: no module that is on but
 *  Master Metrics, which only reads. Then the mix before the master is that render. */
export function metricsOnly(p: Project): boolean {
  return activeMaster(p).every((m) => m.kind === "metrics");
}
