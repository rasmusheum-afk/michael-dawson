// What the browser remembers between visits: sessions, the folders and files they point at, and
// analyses. IndexedDB, because folder handles can live nowhere else.
import type { Analysis } from "@md/ledley";

const open = new Promise<IDBDatabase>((ok, bad) => {
  const r = indexedDB.open("king-ledley", 1);
  r.onupgradeneeded = () => {
    for (const s of ["sessions", "handles", "analyses"]) r.result.createObjectStore(s);
  };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => bad(r.error ?? new Error("The browser's storage could not be opened."));
});
open.catch(() => {});

async function ask<T>(store: string, mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open;
  return new Promise((ok, bad) => {
    const r = f(db.transaction(store, mode).objectStore(store));
    r.onsuccess = () => ok(r.result);
    r.onerror = () => bad(r.error);
  });
}

export interface SavedSession {
  readonly text: string;
  readonly name: string;
  readonly at: number;
}
/** Folders the user gave, and files given one by one with the path they have in the session. */
export interface Handles {
  readonly folders: readonly FileSystemDirectoryHandle[];
  readonly files: readonly { readonly path: string; readonly handle: FileSystemFileHandle }[];
  /** Backing tracks, by song and file name. */
  readonly backing?: Readonly<Record<string, FileSystemFileHandle>>;
  /** Where the session was saved, so that it is saved there again. */
  readonly saved?: FileSystemFileHandle | null;
}

const under = (id: string) => IDBKeyRange.bound(`${id}/`, `${id}/\uffff`);
export const db = {
  session: (id: string) => ask<SavedSession | undefined>("sessions", "readonly", (s) => s.get(id)),
  putSession: (id: string, v: SavedSession) => ask("sessions", "readwrite", (s) => s.put(v, id)),
  sessions: async () => {
    const [k, v] = [await ask("sessions", "readonly", (s) => s.getAllKeys()), await ask<SavedSession[]>("sessions", "readonly", (s) => s.getAll())];
    return v.map((x, i) => ({ id: String(k[i]), name: x.name, at: x.at })).sort((a, b) => b.at - a.at);
  },
  handles: (id: string) => ask<Handles | undefined>("handles", "readonly", (s) => s.get(id)),
  putHandles: (id: string, v: Handles) => ask("handles", "readwrite", (s) => s.put(v, id)),
  analyses: (id: string) => ask<Analysis[]>("analyses", "readonly", (s) => s.getAll(under(id))),
  putAnalysis: (id: string, a: Analysis) => ask("analyses", "readwrite", (s) => s.put(a, `${id}/${a.id}`)),
  dropAnalysis: (id: string, file: string) => ask("analyses", "readwrite", (s) => s.delete(`${id}/${file}`)),
};
