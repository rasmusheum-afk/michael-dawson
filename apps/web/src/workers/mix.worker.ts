/// <reference lib="webworker" />
// The aux render worker (rendered path; docs/spec/modules/aux.md, reverb.md). It holds its own
// engine instance and its own copy of each source, and renders an aux over the whole song plus
// the tail, so playback on the page never waits for it.
import { Engine } from "@md/engine-wasm";
import { renderAux, type SourceAudio } from "@md/graph";
import type { Project } from "@md/project";

export type MixRequest =
  | { readonly type: "init"; readonly module: WebAssembly.Module }
  | { readonly type: "source"; readonly id: string; readonly channels: readonly Float32Array[] }
  | { readonly type: "render"; readonly id: number; readonly aux: string; readonly key: string; readonly project: Project };

export type MixReply =
  | { readonly type: "rendered"; readonly id: number; readonly aux: string; readonly key: string; readonly l: Float32Array<ArrayBuffer>; readonly r: Float32Array<ArrayBuffer> }
  | { readonly type: "failed"; readonly id: number; readonly aux: string; readonly key: string; readonly message: string };

declare const self: DedicatedWorkerGlobalScope;
let engine: Engine | null = null;
const sources = new Map<string, SourceAudio>();

self.onmessage = (e: MessageEvent<MixRequest>) => {
  const m = e.data;
  if (m.type === "init") {
    engine = Engine.fromModule(m.module);
    return;
  }
  if (!engine) return;
  if (m.type === "source") {
    if (!sources.has(m.id)) sources.set(m.id, { channels: m.channels.map((c) => engine!.load(c)) });
    return;
  }
  try {
    const out = renderAux(engine, m.project, m.aux, sources);
    const reply: MixReply = { type: "rendered", id: m.id, aux: m.aux, key: m.key, l: out.l, r: out.r };
    self.postMessage(reply, [out.l.buffer, out.r.buffer]);
  } catch (err) {
    const reply: MixReply = { type: "failed", id: m.id, aux: m.aux, key: m.key, message: err instanceof Error ? err.message : String(err) };
    self.postMessage(reply);
  }
};
