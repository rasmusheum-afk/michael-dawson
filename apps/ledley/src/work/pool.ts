// The workers: one for each core but one, at most eight, each with its own engine.
import { Engine, LEDLEY_WASM_BASE64, type Part } from "@md/ledley";
import type { FromWorker, Job, Results, ToWorker } from "./jobs.ts";
import LedleyWorker from "./worker.ts?worker&inline";

interface Waiting {
  readonly job: Job;
  readonly transfer: Transferable[];
  readonly done: (v: unknown) => void;
  readonly failed: (e: Error) => void;
}

export class Pool {
  readonly size: number;
  #all: Worker[] = [];
  #free: Worker[] = [];
  #queue: Waiting[] = [];
  #busy = new Map<Worker, { readonly n: number; readonly w: Waiting }>();
  #n = 0;
  /** An engine on the page, for the few numbers a drawing or a fader needs at once. */
  engine: Engine | null = null;

  constructor() {
    const memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
    this.size = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1, memory < 8 ? 3 : 8));
  }

  async start(): Promise<void> {
    const text = atob(LEDLEY_WASM_BASE64);
    const module = await WebAssembly.compile(Uint8Array.from(text, (c) => c.charCodeAt(0)));
    this.engine = new Engine(await WebAssembly.instantiate(module, {}));
    for (let i = 0; i < this.size; i++) {
      const w: Worker = new LedleyWorker();
      w.onmessage = (e: MessageEvent<FromWorker>) => {
        const b = this.#busy.get(w);
        if (b?.n !== e.data.n) return;
        const j = b.w;
        this.#busy.delete(w);
        this.#free.push(w);
        if (e.data.ok) j.done(e.data.value);
        else j.failed(new Error(e.data.reason));
        this.#next();
      };
      // A worker that dies takes its job with it, not the whole run.
      w.onerror = (e) => {
        e.preventDefault();
        const b = this.#busy.get(w);
        this.#busy.delete(w);
        this.#all = this.#all.filter((x) => x !== w);
        w.terminate();
        b?.w.failed(new Error("The engine stopped on it."));
        if (!this.#all.length) for (const q of this.#queue.splice(0)) q.failed(new Error("The engine has stopped. Reload the page: what is rendered is kept."));
      };
      w.postMessage({ start: module } satisfies ToWorker);
      this.#all.push(w);
    }
    this.#free = [...this.#all];
  }

  /** Give every worker the parts. Only between runs: jobs already asked for keep the old ones. */
  parts(parts: readonly Part[], keys: readonly string[], rate: number): void {
    for (const w of this.#all) w.postMessage({ parts, keys, rate } satisfies ToWorker);
  }

  run<K extends Job["do"]>(job: Extract<Job, { do: K }>, first = false): Promise<Results[K]> {
    const source = "source" in job ? job.source : "from" in job && typeof job.from === "object" ? job.from : null;
    const transfer = source && "audio" in source ? source.audio.channels.map((c) => c.buffer) : [];
    return new Promise<unknown>((done, failed) => {
      const w = { job, transfer, done, failed };
      if (first) this.#queue.unshift(w);
      else this.#queue.push(w);
      this.#next();
    }) as Promise<Results[K]>;
  }

  #next(): void {
    while (this.#free.length && this.#queue.length) {
      const w = this.#free.pop()!;
      const j = this.#queue.shift()!;
      const n = ++this.#n;
      this.#busy.set(w, { n, w: j });
      w.postMessage({ n, job: j.job } satisfies ToWorker, j.transfer);
    }
  }
}
