// @md/engine-wasm: the WebAssembly bindings. Compile once on the main thread, then hand the
// WebAssembly.Module to workers and the AudioWorklet (game plan, "One way to start WebAssembly").
import { ENGINE_WASM_BASE64 } from "./generated/engine-wasm.ts";

export interface TestNodeRecipe {
  readonly kind: "test-node";
  /** A whole number from 0 to 2^53 − 1, stored in the recipe (engine rule 4). */
  readonly seed: number;
  readonly rate: number;
  /** Length in samples (engine rule 1). */
  readonly length: number;
  readonly filter: {
    readonly kind: "lowpass" | "highpass" | "peaking" | "lowshelf" | "highshelf";
    readonly freq: number;
    readonly q: number;
    readonly gainDb: number;
  };
  readonly gainDb: number;
}

const FILTER_KINDS = ["lowpass", "highpass", "peaking", "lowshelf", "highshelf"] as const;

interface Exports {
  memory: WebAssembly.Memory;
  md_engine_version(): number;
  md_alloc(len: number): number;
  md_free(ptr: number, len: number): void;
  md_render_test_node(out: number, len: number, seed: bigint, rate: number, length: number, kind: number, freq: number, q: number, fgain: number, gain: number): number;
  md_hash(ptr: number, len: number): bigint;
  md_sine(i: number, freq: number, rate: number): number;
}

export function engineBytes(): Uint8Array<ArrayBuffer> {
  const bin = atob(ENGINE_WASM_BASE64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Compile once, on the main thread. */
export function compileEngine(): Promise<WebAssembly.Module> {
  return WebAssembly.compile(engineBytes());
}

/** The engine's own hash, as 16 hex digits. */
export type Hash = string;

export class Engine {
  readonly #x: Exports;
  private constructor(x: Exports) {
    this.#x = x;
  }

  /** Instantiate synchronously from a compiled module, as the worklet must. */
  static fromModule(module: WebAssembly.Module): Engine {
    return new Engine(new WebAssembly.Instance(module, {}).exports as unknown as Exports);
  }

  get version(): number {
    return this.#x.md_engine_version();
  }

  renderTestNode(r: TestNodeRecipe): Float32Array<ArrayBuffer> {
    const kind = FILTER_KINDS.indexOf(r.filter.kind);
    if (kind < 0) throw new RangeError(`"${r.filter.kind}" is not a filter kind. Use one of: ${FILTER_KINDS.join(", ")}.`);
    if (!Number.isSafeInteger(r.seed) || r.seed < 0) throw new RangeError(`The seed must be a whole number from 0 to 2^53 − 1, got ${r.seed}.`);
    if (!Number.isSafeInteger(r.length) || r.length < 0) throw new RangeError(`The length must be a whole number of samples, got ${r.length}.`);
    const x = this.#x;
    const ptr = x.md_alloc(r.length);
    try {
      const status = x.md_render_test_node(ptr, r.length, BigInt(r.seed), r.rate, r.length, kind, r.filter.freq, r.filter.q, r.filter.gainDb, r.gainDb);
      if (status !== 0) throw new Error(`The engine refused the recipe (code ${status}).`);
      // Copy out: the view must be taken after the call, because memory may have grown.
      return new Float32Array(x.memory.buffer, ptr, r.length).slice();
    } finally {
      x.md_free(ptr, r.length);
    }
  }

  hash(samples: Float32Array): Hash {
    const x = this.#x;
    const ptr = x.md_alloc(samples.length);
    try {
      new Float32Array(x.memory.buffer, ptr, samples.length).set(samples);
      return BigInt.asUintN(64, x.md_hash(ptr, samples.length)).toString(16).padStart(16, "0");
    } finally {
      x.md_free(ptr, samples.length);
    }
  }

  sine(i: number, freq: number, rate: number): number {
    return this.#x.md_sine(i, freq, rate);
  }
}

/** The recipe of the first golden (crates/modules Recipe::GOLDEN). */
export const GOLDEN_TEST_NODE: TestNodeRecipe = {
  kind: "test-node",
  seed: 42,
  rate: 48_000,
  length: 48_000,
  filter: { kind: "peaking", freq: 1_000, q: 0.707, gainDb: 6 },
  gainDb: -3,
};
