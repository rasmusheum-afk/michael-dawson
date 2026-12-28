// Import from another project (owner's list for version 8, after Pro Tools' Import Session
// Data): chosen channels come in with their clips, takes, modules, lanes and sends, as one named
// step. The other project is only read, never changed. Every id is made new here so nothing
// collides; the audio sources are shared by fingerprint (the Library holds one copy).
import { bump, done, refuse, type Edit, type Project, type Source, type Track } from "./model.ts";

/** Fields whose string values name ids inside a channel. Names and chord symbols are text the
 *  user typed and are never rewritten. */
const KEEP = new Set(["name", "symbol", "text", "kind", "design", "target", "mode", "shape", "notesA", "notesB"]);

function remap<T>(v: T, ids: ReadonlyMap<string, string>, key = ""): T {
  if (typeof v === "string") return (KEEP.has(key) ? v : (ids.get(v) ?? v)) as T;
  if (Array.isArray(v)) return v.map((x) => remap(x, ids, key)) as T;
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = remap(x, ids, k);
    return out as T;
  }
  return v;
}

function collectIds(v: unknown, out: Set<string>): void {
  if (Array.isArray(v)) for (const x of v) collectIds(x, out);
  else if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.id === "string") out.add(o.id);
    for (const x of Object.values(o)) collectIds(x, out);
  }
}

/** Bring channels from `from` into `p`. A send goes to the aux of the same name here, or the aux
 *  comes too; a channel feeding a group bus goes to the group of the same name here, or straight
 *  to the master; a sidechain from a channel that is not brought is let go. */
export function importChannels(p: Project, from: Project, channelIds: readonly string[], projectName: string): Edit {
  if (channelIds.length === 0) return refuse("Tick at least one channel to bring in.");
  if (from.rate !== p.rate) return refuse(`${projectName} runs at ${from.rate} Hz and this project at ${p.rate} Hz: channels come in only between projects at the same rate.`);
  const chosen = from.tracks.filter((t) => channelIds.includes(t.id));
  if (chosen.length !== channelIds.length) return refuse(`${projectName} no longer has all of those channels. Nothing was brought in.`);
  let q = p;
  const ids = new Map<string, string>();
  const fresh = (old: string) => {
    const prefix = old.replace(/\d+$/, "") || "x";
    const id = `${prefix}${q.nextId}`;
    q = { ...q, nextId: q.nextId + 1 };
    ids.set(old, id);
    return id;
  };
  // The auxes these channels send to: one of the same name here, or brought along.
  const auxNeeded = new Set(chosen.flatMap((t) => t.sends.map((s) => s.aux)));
  const newAuxes: Track[] = [];
  for (const a of from.auxes.filter((x) => auxNeeded.has(x.id))) {
    const here = p.auxes.find((x) => x.name === a.name);
    if (here) ids.set(a.id, here.id);
    else newAuxes.push(a);
  }
  // Groups: the one of the same name, or none.
  const groupIds = new Map<string, string>();
  for (const g of from.groups ?? []) {
    const here = (p.groups ?? []).find((x) => x.name === g.name);
    if (here) groupIds.set(g.id, here.id);
  }
  // Audio sources: shared by fingerprint, else added with a new id.
  const sources: Source[] = [];
  const used = new Set(chosen.flatMap((t) => t.clips.map((c) => c.source)));
  const families = new Set(chosen.map((t) => t.family).filter((f): f is string => f !== null));
  for (const s of from.pool.filter((x) => used.has(x.id) || (x.family !== null && families.has(x.family)))) {
    const here = p.pool.find((x) => x.fingerprint === s.fingerprint);
    if (here) ids.set(s.id, here.id);
    else sources.push(s);
  }
  // Every other id inside the channels and the brought auxes is new.
  const inner = new Set<string>();
  collectIds([...chosen, ...newAuxes], inner);
  for (const f of families) inner.add(f);
  for (const id of inner) if (!ids.has(id)) fresh(id);
  for (const s of sources) if (!ids.has(s.id)) fresh(s.id);
  const brought = new Set(chosen.map((t) => t.id));
  // A sidechain from a channel that stays behind is let go, on a brought aux's Compressor too (a
  // bug scan of revision 8: an aux kept the other project's channel id, which could name a
  // different channel here), and so is a Volume shaper's trigger channel.
  const letGo = (ms: Track["modules"]): Track["modules"] => ms.map((m) => {
    if (m.kind === "comp" && m.design === "loom" && m.key !== undefined && !brought.has(m.key)) {
      const { key: _key, ...c } = m;
      return c;
    }
    // A flag or a note about a file that stays behind could name a different file here.
    if (m.kind === "rider" && m.fit) return { ...m, fit: { ...m.fit, flags: m.fit.flags.filter((f) => ids.has(f.source)), notes: m.fit.notes.filter((n) => ids.has(n.source)) } };
    if (m.kind === "shaper") return { ...m, sources: m.sources.filter((x) => brought.has(x)) };
    return m;
  });
  const tracks = chosen.map((t0): Track => {
    const { out, ...rest } = t0;
    const g = out !== undefined ? groupIds.get(out) : undefined;
    // The group is set after the ids are made new: it already names a strip of this project.
    const t = remap({ ...rest, modules: letGo(rest.modules) } as Track, ids);
    return g ? { ...t, out: g } : t;
  });
  // What a file says about others is kept only when they came along: an id left behind could name a
  // different file or clip here.
  const pool = sources.map((s): Source => {
    const { of, stampedBy, ...rest } = s;
    return remap({ ...rest, ...(of !== undefined && ids.has(of) ? { of } : {}), ...(stampedBy !== undefined && ids.has(stampedBy) ? { stampedBy } : {}) } as Source, ids);
  });
  const auxes = newAuxes.map((a) => remap({ ...a, modules: letGo(a.modules) }, ids));
  return done(bump({ ...q, pool: [...q.pool, ...pool], tracks: [...q.tracks, ...tracks], auxes: [...q.auxes, ...auxes] }), tracks[0]!.id);
}
