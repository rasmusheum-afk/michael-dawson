// Remembers the workspace folder between launches (draft p. 2: folder permission is "not always
// persisted between sessions", so launch may need one Allow click). The folder's handle is kept in
// the browser's own database; nothing else is stored there.
const DB = "michael-dawson";
const STORE = "handles";
const KEY = "workspace";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export async function rememberFolder(h: FileSystemDirectoryHandle): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(STORE, "readwrite");
    t.objectStore(STORE).put(h, KEY);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
  db.close();
}

export async function rememberedFolder(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const db = await open();
    const h = await new Promise<FileSystemDirectoryHandle | null>((resolve) => {
      const r = db.transaction(STORE).objectStore(STORE).get(KEY);
      r.onsuccess = () => resolve((r.result as FileSystemDirectoryHandle | undefined) ?? null);
      r.onerror = () => resolve(null);
    });
    db.close();
    return h;
  } catch {
    return null;
  }
}

type Permissioned = FileSystemDirectoryHandle & {
  queryPermission?(o: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission?(o: { mode: "readwrite" }): Promise<PermissionState>;
};

export async function hasPermission(h: FileSystemDirectoryHandle): Promise<boolean> {
  const p = h as Permissioned;
  return !p.queryPermission || (await p.queryPermission({ mode: "readwrite" })) === "granted";
}

/** Needs a click (a user gesture). */
export async function askPermission(h: FileSystemDirectoryHandle): Promise<boolean> {
  const p = h as Permissioned;
  return !p.requestPermission || (await p.requestPermission({ mode: "readwrite" })) === "granted";
}
