// Page-side client for the render worker and the player. The page compiles the engine once
// and hands the module on (docs/spec/systems/architecture.md).
import { compileEngine, Engine } from "@md/engine-wasm";
import type { TestNodeRecipe } from "@md/engine-wasm";
import RenderWorker from "../workers/render.worker.ts?worker&inline";
import type { RenderReply, RenderRequest } from "../workers/render.worker.ts";
import ringSource from "@md/audio/ring.js?raw";
import playerSource from "@md/audio/player.worklet.js?raw";
import recorderSource from "@md/audio/recorder.worklet.js?raw";

export interface Rendered {
  readonly key: string;
  readonly hash: string;
  readonly fromCache: boolean;
  readonly samples: Float32Array<ArrayBuffer>;
}

export class EngineClient {
  readonly module: WebAssembly.Module;
  readonly version: number;
  readonly #worker: Worker;
  #next = 1;
  readonly #waiting = new Map<number, (r: RenderReply) => void>();

  private constructor(module: WebAssembly.Module) {
    this.module = module;
    this.version = Engine.fromModule(module).version;
    this.#worker = new RenderWorker();
    this.#worker.onmessage = (e: MessageEvent<RenderReply>) => {
      const done = this.#waiting.get(e.data.id);
      this.#waiting.delete(e.data.id);
      done?.(e.data);
    };
    this.#post({ type: "init", module });
  }

  static async start(): Promise<EngineClient> {
    return new EngineClient(await compileEngine());
  }

  #post(m: RenderRequest): void {
    this.#worker.postMessage(m);
  }

  #ask(make: (id: number) => RenderRequest): Promise<RenderReply> {
    const id = this.#next++;
    return new Promise((resolve) => {
      this.#waiting.set(id, resolve);
      this.#post(make(id));
    });
  }

  async render(key: string, recipe: TestNodeRecipe): Promise<Rendered> {
    const r = await this.#ask((id) => ({ type: "render", id, key, recipe }));
    if (r.type === "failed") throw new Error(r.message);
    if (r.type !== "rendered") throw new Error("The render worker gave an unexpected reply.");
    return r;
  }

  async clearCache(): Promise<void> {
    const r = await this.#ask((id) => ({ type: "clear", id }));
    if (r.type === "failed") throw new Error(r.message);
  }

  /** A worklet module as a blob URL, so the one file needs no second file. The shared ring
   *  is put in front of the worklet's own text, whose import line is removed. */
  static workletUrl(which: "player" | "recorder" = "player"): string {
    const own = (which === "player" ? playerSource : recorderSource).replace(/^import .*$/m, "");
    return URL.createObjectURL(new Blob([ringSource, "\n", own], { type: "text/javascript" }));
  }
}
