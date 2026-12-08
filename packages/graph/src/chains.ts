// Live module chains (docs/spec/rooms/desk.md; draft pp. 12–13, 40–50). Each channel strip runs
// Utility, then its added modules, in the engine. A chain keeps its filter and envelope state
// from one block to the next, so playback in chunks sounds the same as one long render. The
// settings are pushed again only when the project changed; a module that stays the same kind in
// the same place keeps its state.
import type { ChainHandle, Engine, EngineBuffer } from "@md/engine-wasm";
import { isRendered, measureWindowMs, type Module, type Project, type Track } from "@md/project";

export class LiveChains {
  readonly #engine: Engine;
  readonly #rate: number;
  readonly #chains = new Map<string, ChainHandle>();
  /** What each chain was last set from, so unchanged strips are not pushed again. */
  readonly #from = new Map<string, Track>();

  constructor(engine: Engine, rate: number) {
    this.#engine = engine;
    this.#rate = rate;
  }

  /** Bring every chain in line with the project; strips that are gone are freed. */
  sync(project: Project): void {
    const e = this.#engine;
    const strips = [...project.tracks, ...project.auxes];
    for (const [id, c] of this.#chains) {
      if (!strips.some((t) => t.id === id)) {
        e.chainFree(c);
        this.#chains.delete(id);
        this.#from.delete(id);
      }
    }
    for (const t of strips) {
      let c = this.#chains.get(t.id);
      if (c === undefined) {
        c = e.chainNew(this.#rate);
        this.#chains.set(t.id, c);
      } else if (this.#from.get(t.id)?.utility === t.utility && this.#from.get(t.id)?.modules === t.modules) {
        continue;
      }
      // Rendered modules (Reverb) run before playback; only live ones sit in the chain.
      const before = (this.#from.get(t.id)?.modules ?? []).filter((m) => !isRendered(m));
      const live = t.modules.filter((m) => !isRendered(m));
      this.#from.set(t.id, t);
      e.chainUtility(c, 0, t.utility.db, t.utility.bypass);
      live.forEach((m, i) => {
        push(e, c!, i + 1, m);
        // A different module of the same kind now sits here: it starts from silence.
        if (before[i] && before[i]!.id !== m.id) e.chainResetSlot(c!, i + 1);
      });
      e.chainTruncate(c, 1 + live.length);
    }
  }

  /** Clear every chain's state, as at the start of a render or after a jump. */
  reset(): void {
    for (const c of this.#chains.values()) this.#engine.chainReset(c);
  }

  process(trackId: string, l: EngineBuffer, r: EngineBuffer | null): void {
    const c = this.#chains.get(trackId);
    if (c !== undefined) this.#engine.chainProcess(c, l, r);
  }

  /** The last gain change of the compressor at module position `i` on a strip, in dB. */
  compGain(trackId: string, i: number): number {
    const c = this.#chains.get(trackId);
    return c === undefined ? 0 : this.#engine.chainCompGain(c, i + 1);
  }

  dispose(): void {
    for (const c of this.#chains.values()) this.#engine.chainFree(c);
    this.#chains.clear();
    this.#from.clear();
  }
}

function push(e: Engine, c: ChainHandle, slot: number, m: Module): void {
  if (m.kind === "reverb" || m.kind === "noise" || m.kind === "rider") return;
  if (m.kind === "eq") {
    e.chainEq(c, slot, m.bypass);
    // An EQ with no points still holds one switched-off band so the slot stays an EQ.
    if (m.bands.length === 0) e.chainEqBand(c, slot, 0, 0, "peaking", 1_000, 1, 0, false);
    m.bands.forEach((b, k) => e.chainEqBand(c, slot, k, m.bands.length, b.kind, b.freq, b.q, b.gainDb, b.on));
    return;
  }
  e.chainComp(c, slot, m.bypass, m.attackMs, m.releaseMs, m.outDb, measureWindowMs(m));
  m.nodes.forEach((n, k) => e.chainCompNode(c, slot, k, m.nodes.length, n.in, n.out));
}
