/// <reference lib="webworker" />
// A render worker (docs/spec/systems/architecture.md): graph nodes in WebAssembly, writing
// renders into the origin-private cache keyed by recipe (docs/spec/systems/engine.md).
import { Engine, type TestNodeRecipe } from "@md/engine-wasm";

export type RenderRequest =
  | { readonly type: "init"; readonly module: WebAssembly.Module }
  | { readonly type: "render"; readonly id: number; readonly key: string; readonly recipe: TestNodeRecipe }
  | { readonly type: "clear"; readonly id: number };

export type RenderReply =
  | { readonly type: "rendered"; readonly id: number; readonly key: string; readonly hash: string; readonly fromCache: boolean; readonly samples: Float32Array<ArrayBuffer> }
  | { readonly type: "cleared"; readonly id: number }
  | { readonly type: "failed"; readonly id: number; readonly message: string };

declare const self: DedicatedWorkerGlobalScope;
const CACHE_DIR = "md-cache";
let engine: Engine | null = null;

async function cacheDir(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(CACHE_DIR, { create: true });
}

async function readCached(key: string): Promise<Float32Array<ArrayBuffer> | null> {
  const dir = await cacheDir();
  let fh: FileSystemFileHandle;
  try {
    fh = await dir.getFileHandle(`${key}.f32`);
  } catch {
    return null;
  }
  const h = await fh.createSyncAccessHandle();
  try {
    const out = new Float32Array(h.getSize() / 4);
    h.read(out, { at: 0 });
    return out;
  } finally {
    h.close();
  }
}

async function writeCached(key: string, samples: Float32Array): Promise<void> {
  const dir = await cacheDir();
  const fh = await dir.getFileHandle(`${key}.f32`, { create: true });
  const h = await fh.createSyncAccessHandle();
  try {
    h.truncate(0);
    h.write(samples, { at: 0 });
    h.flush();
  } finally {
    h.close();
  }
}

self.onmessage = async (e: MessageEvent<RenderRequest>) => {
  const m = e.data;
  if (m.type === "init") {
    engine = Engine.fromModule(m.module);
    return;
  }
  try {
    if (m.type === "clear") {
      const root = await navigator.storage.getDirectory();
      await root.removeEntry(CACHE_DIR, { recursive: true }).catch(() => undefined);
      self.postMessage({ type: "cleared", id: m.id } satisfies RenderReply);
      return;
    }
    if (!engine) throw new Error("The render worker has no engine yet.");
    let samples = await readCached(m.key);
    const fromCache = samples !== null;
    if (!samples) {
      samples = engine.renderTestNode(m.recipe);
      await writeCached(m.key, samples);
    }
    const hash = engine.hash(samples);
    self.postMessage({ type: "rendered", id: m.id, key: m.key, hash, fromCache, samples } satisfies RenderReply, [samples.buffer]);
  } catch (err) {
    self.postMessage({ type: "failed", id: m.id, message: err instanceof Error ? err.message : String(err) } satisfies RenderReply);
  }
};
