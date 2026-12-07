/// <reference lib="webworker" />
// The aux render worker (rendered path; docs/spec/modules/aux.md, reverb.md). It holds its own
// engine instance and its own copy of each source, and renders an aux over the whole song plus
// the tail, so playback on the page never waits for it.
import { Engine } from "@md/engine-wasm";
import { exportEnd, interleave, renderAllAuxes, renderAux, renderRange, type SourceAudio } from "@md/graph";
import { wavFile } from "@md/audio";
import type { Project } from "@md/project";

export type MixRequest =
  | { readonly type: "init"; readonly module: WebAssembly.Module }
  | { readonly type: "source"; readonly id: string; readonly channels: readonly Float32Array[] }
  /** A cache (a processed clip's) that no longer matches its recipe: forget it. */
  | { readonly type: "drop"; readonly id: string }
  | { readonly type: "render"; readonly id: number; readonly aux: string; readonly key: string; readonly project: Project }
  | { readonly type: "export"; readonly id: number; readonly project: Project; readonly from: number; readonly to: number | null; readonly bits: 16 | 24 | 32; readonly seed: number }
  | { readonly type: "cancel"; readonly id: number };

export interface ExportResult {
  readonly file: Uint8Array<ArrayBuffer>;
  readonly frames: number;
  readonly lufs: number;
  readonly truePeak: number;
  /** The engine's hash of the rendered master (interleaved 32-bit float). */
  readonly hash: string;
}

export type MixReply =
  | { readonly type: "rendered"; readonly id: number; readonly aux: string; readonly key: string; readonly l: Float32Array<ArrayBuffer>; readonly r: Float32Array<ArrayBuffer> }
  | { readonly type: "failed"; readonly id: number; readonly aux: string; readonly key: string; readonly message: string }
  | { readonly type: "progress"; readonly id: number; readonly done: number; readonly total: number }
  | { readonly type: "exported"; readonly id: number; readonly result: ExportResult | null; readonly message?: string };

declare const self: DedicatedWorkerGlobalScope;
let engine: Engine | null = null;
const sources = new Map<string, SourceAudio>();
const cancelled = new Set<number>();

async function exportMix(m: Extract<MixRequest, { type: "export" }>): Promise<void> {
  const e = engine!;
  const post = (r: MixReply, t: Transferable[] = []) => self.postMessage(r, t);
  try {
    const auxes = renderAllAuxes(e, m.project, sources);
    const to = m.to ?? exportEnd(m.project, auxes, sources);
    const out = await renderRange(e, m.project, sources, auxes, m.from, to, async (done, total) => {
      post({ type: "progress", id: m.id, done, total });
      await new Promise((r) => setTimeout(r, 0)); // let a cancel arrive
      return !cancelled.has(m.id);
    });
    if (!out) return post({ type: "exported", id: m.id, result: null });
    const l = e.load(out.l);
    const r = e.load(out.r);
    try {
      const inter = interleave(out.l, out.r);
      const data = m.bits === 32 ? new Uint8Array(inter.buffer) : e.pcm(l, r, m.bits, m.seed);
      const result: ExportResult = {
        file: wavFile(m.project.rate, 2, m.bits, data),
        frames: out.l.length,
        lufs: e.integratedLoudness(l, r, m.project.rate),
        truePeak: Math.max(e.truePeak(l), e.truePeak(r)),
        hash: e.hash(inter),
      };
      post({ type: "exported", id: m.id, result }, [result.file.buffer]);
    } finally {
      e.free(l);
      e.free(r);
    }
  } catch (err) {
    post({ type: "exported", id: m.id, result: null, message: err instanceof Error ? err.message : String(err) });
  } finally {
    cancelled.delete(m.id);
  }
}

self.onmessage = (e: MessageEvent<MixRequest>) => {
  const m = e.data;
  if (m.type === "cancel") {
    cancelled.add(m.id);
    return;
  }
  if (m.type === "init") {
    engine = Engine.fromModule(m.module);
    return;
  }
  if (!engine) return;
  if (m.type === "source") {
    // A cache made again (a magic crossfade or a processed clip) replaces the old one.
    const old = sources.get(m.id);
    if (old) for (const c of old.channels) engine!.free(c);
    sources.set(m.id, { channels: m.channels.map((c) => engine!.load(c)) });
    return;
  }
  if (m.type === "drop") {
    const old = sources.get(m.id);
    if (old) for (const c of old.channels) engine!.free(c);
    sources.delete(m.id);
    return;
  }
  if (m.type === "export") {
    void exportMix(m);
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
