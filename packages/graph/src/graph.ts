// The render graph (docs/spec/systems/engine.md; draft pp. 3–4).
// An edit marks its node and everything downstream out of date; only marked nodes re-render.
import { cacheKey } from "./key.ts";

/** The four render states (build prompt §7): hatched, progress, outlined, solid. */
export type RenderState = "hatched" | "progress" | "outlined" | "solid";

export interface NodeSpec<R = unknown> {
  readonly id: string;
  readonly recipe: R;
  /** Nodes this one reads. Must already exist: a node never depends on one downstream. */
  readonly upstream: readonly string[];
}

interface Node {
  spec: NodeSpec;
  state: RenderState;
  key: string;
}

export class RenderGraph {
  readonly #nodes = new Map<string, Node>();
  readonly #engineVersion: number;

  constructor(engineVersion: number) {
    this.#engineVersion = engineVersion;
  }

  add(spec: NodeSpec): void {
    if (this.#nodes.has(spec.id)) throw new Error(`Node ${spec.id} already exists.`);
    for (const u of spec.upstream) {
      if (!this.#nodes.has(u)) throw new Error(`Node ${spec.id} reads ${u}, which is not upstream of it.`);
    }
    this.#nodes.set(spec.id, { spec, state: "hatched", key: this.#keyOf(spec) });
  }

  #keyOf(spec: NodeSpec): string {
    return cacheKey(spec.recipe, this.#engineVersion, spec.upstream.map((u) => this.key(u)));
  }

  state(id: string): RenderState {
    return this.#get(id).state;
  }

  key(id: string): string {
    return this.#get(id).key;
  }

  #get(id: string): Node {
    const n = this.#nodes.get(id);
    if (!n) throw new Error(`There is no node ${id}.`);
    return n;
  }

  /** Every node downstream of id, including id, in insertion (topological) order. */
  downstreamOf(id: string): string[] {
    this.#get(id);
    const hit = new Set([id]);
    for (const [nid, n] of this.#nodes) {
      if (n.spec.upstream.some((u) => hit.has(u))) hit.add(nid);
    }
    return [...this.#nodes.keys()].filter((k) => hit.has(k));
  }

  /** Change a node's recipe. Marks it and everything downstream hatched; returns what changed. */
  edit(id: string, recipe: unknown): string[] {
    const n = this.#get(id);
    n.spec = { ...n.spec, recipe };
    const marked = this.downstreamOf(id);
    for (const m of marked) {
      const node = this.#get(m);
      node.key = this.#keyOf(node.spec);
      node.state = "hatched";
    }
    return marked;
  }

  setState(id: string, state: RenderState): void {
    this.#get(id).state = state;
  }

  /** Nodes waiting for a render, in the order they must render. */
  outOfDate(): string[] {
    return [...this.#nodes].filter(([, n]) => n.state === "hatched").map(([id]) => id);
  }

  has(id: string): boolean {
    return this.#nodes.has(id);
  }

  /** Every node id, in insertion (topological) order. */
  ids(): string[] {
    return [...this.#nodes.keys()];
  }

  upstreamOf(id: string): readonly string[] {
    return this.#get(id).spec.upstream;
  }

  recipe(id: string): unknown {
    return this.#get(id).spec.recipe;
  }
}
