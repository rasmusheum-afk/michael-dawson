// The three-way merge on the project's JSON tree (draft p. 35), used to switch a single edit off
// (or back on) without undoing the ones after it.
//
// - Where ours equals theirs there is nothing to do. Where the base equals ours, take theirs.
//   Where the base equals theirs, keep ours.
// - Objects merge key by key. Arrays whose items all carry an id merge item by item by that id:
//   a later edit to another item survives, an item the edit created disappears, an item the
//   edit deleted comes back.
// - Where both sides changed the same value differently it is a conflict: ours is kept (the
//   later edit wins) and the conflict is counted, so the note can say so.

type Json = null | boolean | number | string | readonly Json[] | { readonly [k: string]: Json };

export interface MergeResult<T> {
  readonly value: T;
  /** Paths where later edits worked on the same things; ours was kept there. */
  readonly conflicts: readonly string[];
}

function isObj(v: unknown): v is { readonly [k: string]: Json } {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function hasIds(a: readonly Json[]): a is readonly { readonly id: string }[] {
  return a.every((x) => isObj(x) && typeof x["id"] === "string");
}

export function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => equal(x, b[i]));
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => k in b && equal(a[k], b[k]));
  }
  return false;
}

function mergeValue(base: Json | undefined, ours: Json | undefined, theirs: Json | undefined, path: string, conflicts: string[]): Json | undefined {
  if (equal(ours, theirs)) return ours;
  if (equal(base, ours)) return theirs;
  if (equal(base, theirs)) return ours;
  if (Array.isArray(base) && Array.isArray(ours) && Array.isArray(theirs) && hasIds(base) && hasIds(ours) && hasIds(theirs)) {
    return mergeById(base, ours, theirs, path, conflicts);
  }
  if (isObj(base) && isObj(ours) && isObj(theirs)) {
    const out: Record<string, Json> = {};
    const keys = [...new Set([...Object.keys(ours), ...Object.keys(theirs), ...Object.keys(base)])];
    for (const k of keys) {
      const v = mergeValue(base[k], ours[k], theirs[k], `${path}.${k}`, conflicts);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  conflicts.push(path || "(project)");
  return ours;
}

/** Merge arrays of items with ids. Order follows ours, with items brought back placed after
 *  the item that preceded them in theirs. */
function mergeById(base: readonly { readonly id: string }[], ours: readonly { readonly id: string }[], theirs: readonly { readonly id: string }[], path: string, conflicts: string[]): Json {
  const b = new Map(base.map((x) => [x.id, x as unknown as Json]));
  const o = new Map(ours.map((x) => [x.id, x as unknown as Json]));
  const t = new Map(theirs.map((x) => [x.id, x as unknown as Json]));
  const kept = new Map<string, Json>();
  for (const id of new Set([...o.keys(), ...t.keys(), ...b.keys()])) {
    const v = mergeValue(b.get(id), o.get(id), t.get(id), `${path}[${id}]`, conflicts);
    if (v !== undefined) kept.set(id, v);
  }
  const order: string[] = ours.map((x) => x.id).filter((id) => kept.has(id));
  theirs.forEach((x, i) => {
    if (!kept.has(x.id) || order.includes(x.id)) return;
    const before = i > 0 ? theirs[i - 1]!.id : null;
    const at = before === null ? 0 : order.indexOf(before) + 1;
    order.splice(at < 0 ? order.length : at, 0, x.id);
  });
  return order.map((id) => kept.get(id)!);
}

/** base, ours and theirs are three versions of the same JSON tree. */
export function merge3<T>(base: T, ours: T, theirs: T): MergeResult<T> {
  const conflicts: string[] = [];
  const value = mergeValue(base as Json, ours as Json, theirs as Json, "", conflicts) as T;
  return { value, conflicts };
}
