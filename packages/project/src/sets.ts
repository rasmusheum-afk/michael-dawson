// Sets and set tiers (draft pp. 33–34, where they are "groups"; docs/spec/rooms/deck.md). A set
// lets clips on any channels be picked up, moved, copied and levelled as one thing. A tier is one
// way of cutting the clips into sets: tier 1 is every clip on its own, tiers 2 to 9 hold any number
// of named sets, and a clip is in at most one set per tier.
import { bump, done, refuse, takeId, type ClipSet, type Edit, type Project } from "./model.ts";

export const MAX_TIER = 9;
export const SET_NAME_MAX = 24;

function clipIds(p: Project): Set<string> {
  return new Set(p.tracks.flatMap((t) => t.clips.map((c) => c.id)));
}

/** Every recorded edit drops references to clips that are gone and dissolves sets left with
 *  fewer than two clips (p. 33). Returns the same project when nothing needed tidying. */
export function tidySets(p: Project): Project {
  if (p.sets.length === 0) return p;
  const ids = clipIds(p);
  let changed = false;
  const sets: ClipSet[] = [];
  for (const s of p.sets) {
    const kept = s.ids.filter((id) => ids.has(id));
    if (kept.length !== s.ids.length) changed = true;
    if (kept.length < 2) {
      changed = true;
      continue;
    }
    sets.push(kept.length === s.ids.length ? s : { ...s, ids: kept });
  }
  return changed ? { ...p, sets } : p;
}

/** The set a clip is in, in a tier, or null. */
export function setOf(p: Project, clipId: string, tier: number): ClipSet | null {
  if (tier < 2) return null;
  return p.sets.find((s) => s.tier === tier && s.ids.includes(clipId)) ?? null;
}

/** In tiers above 1, a clip is picked with its whole set (p. 33). */
export function withMates(p: Project, ids: readonly string[], tier: number): string[] {
  const out: string[] = [];
  for (const id of ids) {
    const s = setOf(p, id, tier);
    for (const x of s ? s.ids : [id]) if (!out.includes(x)) out.push(x);
  }
  return out;
}

/** The set the selection is exactly, in any tier (its own tier first), or null. */
export function selectionSet(p: Project, ids: readonly string[], tier: number): ClipSet | null {
  if (ids.length < 2) return null;
  const same = (s: ClipSet) => s.ids.length === ids.length && s.ids.every((x) => ids.includes(x));
  return p.sets.find((s) => s.tier === tier && same(s)) ?? p.sets.find(same) ?? null;
}

/** Sets per tier, for the tier bar's counts; index 0 is tier 1, which never has any. */
export function setCounts(p: Project): number[] {
  const n = new Array<number>(MAX_TIER).fill(0);
  for (const s of p.sets) n[s.tier - 1]! += 1;
  return n;
}

/** The tier bar's buttons: the highest tier in use plus one spare, at least 2, at most 9 (p. 17). */
export function tiersShown(p: Project): number {
  const top = p.sets.reduce((m, s) => Math.max(m, s.tier), 1);
  return Math.min(MAX_TIER, Math.max(2, top + 1));
}

function nextName(p: Project): string {
  for (let n = 1; ; n++) if (!p.sets.some((s) => s.name === `Set ${n}`)) return `Set ${n}`;
}

/**
 * Make a set of two or more clips (⌘G, p. 33). In tier 1 it goes in the first tier from 2 up in
 * which none of the clips is in a set yet; in a higher tier it is made there, taking its clips out
 * of any other set of that tier. Named Set 1, Set 2 and so on.
 */
export function makeSet(p: Project, ids: readonly string[], tier: number, name?: string, takesToo = false): Edit & { readonly tier?: number } {
  const unique = [...new Set(ids)];
  if (unique.length < 2) return refuse("Select two or more clips to make a set.");
  const all = clipIds(p);
  // FX on an area may hold the takes playing there as well (owner's notes, 2026-12-10).
  if (takesToo) for (const t of p.tracks) for (const k of t.takes) all.add(k.id);
  if (unique.some((id) => !all.has(id))) return refuse("A set holds clips, not takes put into a channel.");
  let at = tier;
  if (tier < 2) {
    at = 0;
    for (let t = 2; t <= MAX_TIER; t++) {
      if (!unique.some((id) => setOf(p, id, t))) {
        at = t;
        break;
      }
    }
    if (at === 0) return refuse("These clips are already in a set in every tier from 2 to 9. Switch to a tier and make the set there.");
  }
  if (at > MAX_TIER) return refuse(`Tiers go up to ${MAX_TIER}.`);
  const others = p.sets
    .map((s) => (s.tier === at ? { ...s, ids: s.ids.filter((x) => !unique.includes(x)) } : s))
    .filter((s) => s.ids.length >= 2);
  const [id, q] = takeId(p, "g");
  const set: ClipSet = { id, tier: at, name: name?.slice(0, SET_NAME_MAX) ?? nextName(p), ids: unique, effects: [] };
  return { ...done(bump({ ...q, sets: [...others, set] }), id), tier: at };
}

export function breakSet(p: Project, setId: string): Edit {
  if (!p.sets.some((s) => s.id === setId)) return refuse("That set is no longer in the project.");
  return done(bump({ ...p, sets: p.sets.filter((s) => s.id !== setId) }));
}

export function renameSet(p: Project, setId: string, name: string): Edit {
  const s = p.sets.find((x) => x.id === setId);
  if (!s) return refuse("That set is no longer in the project.");
  const n = name.trim();
  if (n.length === 0) return refuse("A set needs a name.");
  if (n.length > SET_NAME_MAX) return refuse(`A set's name is at most ${SET_NAME_MAX} characters.`);
  if (n === s.name) return done(p);
  return done(bump({ ...p, sets: p.sets.map((x) => (x.id === setId ? { ...x, name: n } : x)) }));
}

/** ⇧-click while a set is the selection edits the set itself: a clip that is not a member joins
 *  it (leaving any other set of that tier), a member leaves it. A set left with one clip goes (p. 33). */
export function toggleMember(p: Project, setId: string, clipId: string): Edit & { readonly joined?: boolean } {
  const s = p.sets.find((x) => x.id === setId);
  if (!s) return refuse("That set is no longer in the project.");
  if (!clipIds(p).has(clipId)) return refuse("A set holds clips, not takes put into a channel.");
  const joined = !s.ids.includes(clipId);
  const sets = p.sets
    .map((x) => {
      if (x.id === setId) return { ...x, ids: joined ? [...x.ids, clipId] : x.ids.filter((y) => y !== clipId) };
      if (joined && x.tier === s.tier) return { ...x, ids: x.ids.filter((y) => y !== clipId) };
      return x;
    })
    .filter((x) => x.ids.length >= 2);
  return { ...done(bump({ ...p, sets })), joined };
}

/** When a clip is cut, the pieces stay in every set the clip was in (p. 33). */
export function inheritSets(p: Project, fromId: string, newIds: readonly string[]): Project {
  if (newIds.length === 0 || !p.sets.some((s) => s.ids.includes(fromId))) return p;
  return { ...p, sets: p.sets.map((s) => (s.ids.includes(fromId) ? { ...s, ids: [...s.ids, ...newIds.filter((x) => !s.ids.includes(x))] } : s)) };
}
