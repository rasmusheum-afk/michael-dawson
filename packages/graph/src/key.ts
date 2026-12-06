// Cache keys (docs/spec/systems/engine.md; game plan, "Cache by recipe key").
// A key covers the recipe, the engine version and the upstream keys, so deleting the cache
// loses nothing: the same key always renders the same bits.

const OFFSET = 0xcbf29ce484222325n;
const PRIME = 0x100000001b3n;

/** FNV-1a 64 over the UTF-8 bytes of a string, as 16 hex digits. */
export function fnv1aText(text: string): string {
  let h = OFFSET;
  for (const b of new TextEncoder().encode(text)) {
    h = BigInt.asUintN(64, (h ^ BigInt(b)) * PRIME);
  }
  return h.toString(16).padStart(16, "0");
}

/** JSON with object keys sorted, so two equal recipes always give the same text. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    if (typeof value === "number" && !Number.isFinite(value)) {
      throw new RangeError(`A recipe cannot hold ${value}.`);
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function cacheKey(recipe: unknown, engineVersion: number, upstream: readonly string[]): string {
  return fnv1aText(canonicalJson({ recipe, engine: engineVersion, upstream }));
}
