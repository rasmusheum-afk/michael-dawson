/// <reference lib="webworker" />
// The aux render worker (rendered path; docs/spec/modules/aux.md, reverb.md). It holds its own
// engine instance and its own copy of each source, and renders an aux over the whole song plus
// the tail, so playback on the page never waits for it. It also renders processed clips (the clip
// layer), whose renders can take seconds; renders run one at a time from a queue in which a newer
// request for the same clip or aux replaces an older one still waiting.
import { Engine } from "@md/engine-wasm";
import { exportEnd, interleave, renderAllAuxes, renderAux, renderClipFx, renderRange, type SourceAudio } from "@md/graph";
import type { NoiseStats } from "@md/engine-wasm";
import { fxSourceId } from "@md/project";
import { wavFile } from "@md/audio";
import type { Project } from "@md/project";

export type MixRequest =
  | { readonly type: "init"; readonly module: WebAssembly.Module }
  | { readonly type: "source"; readonly id: string; readonly channels: readonly Float32Array[] }
  /** A cache (a processed clip's) that no longer matches its recipe: forget it. */
  | { readonly type: "drop"; readonly id: string }
  | { readonly type: "render"; readonly id: number; readonly aux: string; readonly key: string; readonly project: Project }
  /** Render a processed clip's cache; the worker keeps it for its own aux renders and exports. */
  | { readonly type: "clipfx"; readonly id: number; readonly clip: string; readonly key: string; readonly project: Project }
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
  | { readonly type: "clipfx"; readonly clip: string; readonly key: string; readonly channels: Float32Array<ArrayBuffer>[] | null; readonly stats: [string, NoiseStats][]; readonly message?: string }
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
  // A render waits in the queue; a newer one for the same clip or aux takes its place.
  const tag = m.type === "clipfx" ? `clip:${m.clip}` : `aux:${m.aux}`;
  const at = queue.findIndex((j) => (j.type === "clipfx" ? `clip:${j.clip}` : `aux:${j.aux}`) === tag);
  if (at >= 0) queue.splice(at, 1);
  queue.push(m);
  if (!busy) {
    busy = true;
    setTimeout(drain, 0);
  }
};

type Job = Extract<MixRequest, { type: "render" | "clipfx" }>;
const queue: Job[] = [];
let busy = false;

/** One job, then a pause so newer requests arrive before the next is picked. */
function drain(): void {
  const m = queue.shift();
  if (!m || !engine) {
    busy = false;
    return;
  }
  if (m.type === "clipfx") runClip(engine, m);
  else runAux(engine, m);
  setTimeout(drain, 0);
}

function runAux(e: Engine, m: Extract<MixRequest, { type: "render" }>): void {
  try {
    const out = renderAux(e, m.project, m.aux, sources);
    const reply: MixReply = { type: "rendered", id: m.id, aux: m.aux, key: m.key, l: out.l, r: out.r };
    self.postMessage(reply, [out.l.buffer, out.r.buffer]);
  } catch (err) {
    const reply: MixReply = { type: "failed", id: m.id, aux: m.aux, key: m.key, message: err instanceof Error ? err.message : String(err) };
    self.postMessage(reply);
  }
}

function runClip(e: Engine, m: Extract<MixRequest, { type: "clipfx" }>): void {
  const sid = fxSourceId(m.clip);
  const t = m.project.tracks.find((x) => x.clips.some((c) => c.id === m.clip) || x.takes.some((c) => c.id === m.clip));
  const c = t ? [...t.clips, ...t.takes].find((x) => x.id === m.clip) : undefined;
  const stats = new Map<string, NoiseStats>();
  try {
    const channels = t && c ? renderClipFx(e, m.project, t, c, sources, stats) : null;
    const old = sources.get(sid);
    if (old) for (const b of old.channels) e.free(b);
    sources.delete(sid);
    if (channels) sources.set(sid, { channels: channels.map((b) => e.load(b)) });
    const reply: MixReply = { type: "clipfx", clip: m.clip, key: m.key, channels, stats: [...stats] };
    self.postMessage(reply, channels ? channels.map((b) => b.buffer) : []);
  } catch (err) {
    const reply: MixReply = { type: "clipfx", clip: m.clip, key: m.key, channels: null, stats: [], message: err instanceof Error ? err.message : String(err) };
    self.postMessage(reply);
  }
}
