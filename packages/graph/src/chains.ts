// Live module chains (docs/spec/rooms/desk.md; draft pp. 12–13, 40–50). Each channel strip runs
// Utility, then its added modules, in the engine. A chain keeps its filter and envelope state
// from one block to the next, so playback in chunks sounds the same as one long render. The
// settings are pushed again only when the project changed; a module keeps its state wherever it
// moves on its strip.
import { SEND_COMP_BANDS, type ChainHandle, type StandinHandle, type Engine, type EngineBuffer } from "@md/engine-wasm";
import { NO_FORMAT_GAINS, type FormatGains } from "./formatgains.ts";
import { isRendered, measureDetector, measureWindowMs, type Module, type Project, type Track } from "@md/project";

/** A module's measured auto-gain (owner's notes, 2026-12-10): the one gain, in dB, that holds its
 *  output as loud as its input over the whole song, and the setting it was measured for. */
export interface AutoGainValue {
  readonly db: number;
  readonly sig: string;
}

/** A module's setting as auto-gain sees it: everything but its id. A measured value holds only
 *  while this is unchanged. */
export function autoGainSig(m: Module): string {
  const { id: _id, ...rest } = m;
  return JSON.stringify(rest);
}

/** Whether a module runs auto-gain on the live path: an EQ or a Compressor with it switched on. */
export function autoGained(m: Module): boolean {
  return (m.kind === "eq" || m.kind === "comp") && m.autoGain === true;
}

/** A channel's binaural render as the mixer reads it. */
export interface Rendering {
  readonly l: Float32Array;
  readonly r: Float32Array;
}

export class LiveChains {
  /** The measured values new chains start with. The render worker sets these for each job from
   *  its last whole-song measure (`measureAutoGains`); the page gives its own chains theirs with
   *  `useAutoGains`. */
  static autoGains: ReadonlyMap<string, AutoGainValue> = new Map();

  readonly #engine: Engine;
  readonly #rate: number;
  readonly #chains = new Map<string, ChainHandle>();
  /** What each chain was last set from, so unchanged strips are not pushed again. */
  readonly #from = new Map<string, Track>();
  /** The send-compensation layer each chain last ran, by its gains. */
  readonly #comp = new Map<string, string>();
  /** Where each chain's compensation layer starts. */
  readonly #layerAt = new Map<string, number>();
  /** Chains whose latency has been filled since the last reset (see `renderChannel`). */
  readonly #primed = new Set<string>();
  /** Each chain's latency when it was last set, so a change starts it over. */
  readonly #latency = new Map<string, number>();
  /** Each channel's binaural stand-in states (one per side of a stereo pair), made the first time
   *  it plays the stand-in, with the strip they belong to. */
  readonly #standins = new Map<string, { readonly strip: string; readonly h: StandinHandle }>();
  /** The sample each stand-in expects next; any other start clears it first. */
  readonly #standinNext = new Map<string, number>();
  /** What each channel played last in Binaural (its render, or null for the stand-in), the sample
   *  its last switch happened at, what it played before that switch, and the sample it expects
   *  next (owner's notes, 2026-12-10: "glitchy"). */
  readonly #binaural = new Map<string, { cur: Rendering | null; prev: Rendering | null | undefined; at: number; next: number }>();
  /** Measured auto-gain by module id, and whether to use them whatever the setting now (both
   *  sides of a difference must match exactly, so neither runs a stand-in of its own). */
  #values: ReadonlyMap<string, AutoGainValue> = LiveChains.autoGains;
  #fixedOnly = false;
  /** PAN+'s measured format gains (Keep level per channel and Match loudness) this mix uses: none
   *  until given (`useFormats`): the worker gives a measure's, the page the worker's last reply. */
  #formats: FormatGains = NO_FORMAT_GAINS;
  /** The format gains last heard, the ones before them while a new measure fades in, where that
   *  fade began, and the sample the next block is expected at. */
  #fmtHeard: FormatGains | null = null;
  #fmtPrev: FormatGains | null = null;
  #fmtAt = 0;
  #fmtNext = -1;

  constructor(engine: Engine, rate: number) {
    this.#engine = engine;
    this.#rate = rate;
  }

  /** Bring every chain in line with the project; strips that are gone are freed. `comp` holds the
   *  send-compensation layer per channel (pp. 69–71): three broad bands after the inserts. It is
   *  left out where the sends tap (an aux render), since compensation never reaches what the aux
   *  hears. */
  sync(project: Project, comp?: ReadonlyMap<string, { readonly gains: readonly [number, number, number]; readonly offset: number }>): void {
    const e = this.#engine;
    const strips = [...project.tracks, ...project.auxes, ...(project.groups ?? [])];
    for (const [id, c] of this.#chains) {
      if (!strips.some((t) => t.id === id)) {
        e.chainFree(c);
        this.#chains.delete(id);
        this.#from.delete(id);
        this.#comp.delete(id);
        this.#layerAt.delete(id);
        this.#primed.delete(id);
        this.#latency.delete(id);
      }
    }
    for (const [key, v] of this.#standins) {
      if (!strips.some((t) => t.id === v.strip)) {
        e.standinFree(v.h);
        this.#standins.delete(key);
        this.#standinNext.delete(key);
      }
    }
    for (const id of this.#binaural.keys()) {
      if (!strips.some((t) => t.id === id)) this.#binaural.delete(id);
    }
    for (const t of strips) {
      let c = this.#chains.get(t.id);
      if (c === undefined) {
        c = e.chainNew(this.#rate);
        this.#chains.set(t.id, c);
      } else if (this.#from.get(t.id)?.utility === t.utility && this.#from.get(t.id)?.modules === t.modules && (this.#comp.get(t.id) ?? "") === (comp?.has(t.id) ? `${comp.get(t.id)!.gains.join()}|${comp.get(t.id)!.offset}` : "")) {
        continue;
      }
      // Rendered modules (Reverb) run before playback; only live ones sit in the chain.
      const had = this.#from.get(t.id);
      const before = (had?.modules ?? []).filter((m) => !isRendered(m));
      const live = t.modules.filter((m) => !isRendered(m));
      this.#from.set(t.id, t);
      // The compensation layer: an EQ slot with the three broad bands, then a Utility slot with
      // the offset, which ramps (p. 70: inserts → compensation layer → fader).
      const layer = comp?.get(t.id);
      const was = this.#layerAt.get(t.id) ?? -1;
      const slot = 1 + live.length;
      // The chain's slots follow the modules first: each one keeps its state wherever it moves
      // (one added or taken out before it, or dragged elsewhere), so it plays on without a gap,
      // and the layer goes with its place after them. A module new to the strip gets an empty
      // slot and starts from silence.
      if (had) {
        const order = [0, ...live.map((m) => 1 + before.findIndex((b) => b.id === m.id)).map((j) => (j >= 1 ? j : -1)), ...(layer ? (was >= 1 ? [was, was + 1] : [-1, -1]) : [])];
        const held = 1 + before.length + (was >= 1 ? 2 : 0);
        if (order.length !== held || order.some((o, k) => o !== k)) e.chainReorder(c, order);
      }
      e.chainUtility(c, 0, t.utility.db, t.utility.bypass);
      const early = (project.groups ?? []).some((g) => g.id === t.id);
      live.forEach((m, i) => {
        push(e, c!, i + 1, m, early);
        // The same module with a new setting: until it is measured, the stand-in matches the
        // new sound from here. (Compared by value: an audition makes new objects every block.)
        const old = before.find((b) => b.id === m.id);
        if (old && old !== m && autoGainSig(old) !== autoGainSig(m)) e.chainAutoGainRestart(c!, i + 1);
        this.#value(c!, i + 1, m);
      });
      if (layer) {
        e.chainEq(c, slot, false);
        // The layer is never matched: a module's auto-gain once in this slot must not undo it.
        e.chainAutoGain(c, slot, false);
        e.chainUtility(c, slot + 1, layer.offset, false);
        e.chainAutoGain(c, slot + 1, false);
        SEND_COMP_BANDS.forEach((b, k) => {
          e.chainEqBand(c, slot, k, 3, "peaking", b.freq, b.q, layer.gains[k]!, true);
          e.chainEqBandMore(c, slot, k);
        });
        this.#comp.set(t.id, `${layer.gains.join()}|${layer.offset}`);
        this.#layerAt.set(t.id, slot);
      } else {
        this.#comp.delete(t.id);
        this.#layerAt.delete(t.id);
      }
      e.chainTruncate(c, 1 + live.length + (layer ? 2 : 0));
      // A new latency (Saturation added, removed or at another quality) moves the chain's timing:
      // it starts over and fills again, rather than playing early or late.
      const lat = e.chainLatency(c);
      if (lat !== (this.#latency.get(t.id) ?? 0)) {
        e.chainReset(c);
        this.#primed.delete(t.id);
      }
      this.#latency.set(t.id, lat);
    }
  }

  /** Give each auto-gained module its measured value (owner's notes, 2026-12-10). A value
   *  measured for the setting the module has now is used as it is; otherwise it is where the
   *  stand-in starts, until the new measure comes. `fixedOnly` uses each value whatever the
   *  setting, and unity where there is none, so two chains heard as a difference match. */
  /** PAN+'s format gains these chains' mixes use. */
  get formats(): FormatGains {
    return this.#formats;
  }

  useFormats(values: FormatGains): void {
    this.#formats = values;
  }

  /** The format gains a block hears: the current ones and, while a new measure fades in over
   *  `fade` samples from the first block that heard it, the ones before (a step would click). A
   *  block that does not follow the last one starts afresh, with no fade. */
  formatsNow(from: number, length: number, fade: number): { readonly cur: FormatGains; readonly prev: FormatGains | null; readonly at: number } {
    const cur = this.#formats;
    if (this.#fmtHeard === null || this.#fmtNext !== from) {
      this.#fmtHeard = cur;
      this.#fmtPrev = null;
      this.#fmtAt = from;
    } else if (this.#fmtHeard !== cur) {
      this.#fmtPrev = this.#fmtHeard;
      this.#fmtHeard = cur;
      this.#fmtAt = from;
    }
    this.#fmtNext = from + length;
    if (this.#fmtPrev && from >= this.#fmtAt + fade) this.#fmtPrev = null;
    return { cur, prev: this.#fmtPrev, at: this.#fmtAt };
  }

  useAutoGains(values: ReadonlyMap<string, AutoGainValue>, project: Project, opts: { readonly fixedOnly?: boolean } = {}): void {
    this.#values = values;
    this.#fixedOnly = opts.fixedOnly === true;
    for (const t of [...project.tracks, ...project.auxes, ...(project.groups ?? [])]) {
      const c = this.#chains.get(t.id);
      if (c === undefined || this.#from.get(t.id)?.modules !== t.modules) continue;
      t.modules.filter((m) => !isRendered(m)).forEach((m, i) => this.#value(c, i + 1, m));
    }
  }

  #value(c: ChainHandle, slot: number, m: Module): void {
    if (!autoGained(m)) return;
    const v = this.#values.get(m.id);
    const db = v && Number.isFinite(v.db) ? v.db : 0;
    this.#engine.chainAutoGainValue(c, slot, db, this.#fixedOnly || (v !== undefined && v.sig === autoGainSig(m)));
  }

  /** What each auto-gained module on the project's strips measured since the last reset, by
   *  module id (see `measureAutoGains`). */
  measuredAutoGains(project: Project): Map<string, AutoGainValue> {
    const out = new Map<string, AutoGainValue>();
    for (const t of [...project.tracks, ...project.auxes, ...(project.groups ?? [])]) {
      const c = this.#chains.get(t.id);
      if (c === undefined) continue;
      t.modules.filter((m) => !isRendered(m)).forEach((m, i) => {
        if (!autoGained(m)) return;
        const db = this.#engine.chainAutoGainMeasured(c, i + 1);
        if (Number.isFinite(db)) out.set(m.id, { db, sig: autoGainSig(m) });
      });
    }
    return out;
  }

  /** Clear every chain's state, as at the start of a render or after a jump. */
  reset(): void {
    for (const c of this.#chains.values()) this.#engine.chainReset(c);
    for (const v of this.#standins.values()) this.#engine.standinReset(v.h);
    this.#standinNext.clear();
    this.#binaural.clear();
    this.#primed.clear();
  }

  /** A channel's binaural stand-in state for the block [from, from + length), kept across
   *  blocks like its chain. A block that does not follow the last one it played (a jump, or the
   *  channel muted, auditioned or rendered in between) starts from silence, so no stale tail is
   *  heard. */
  standin(trackId: string, from: number, length: number, side: 0 | 1 = 0): StandinHandle {
    const key = side ? `${trackId} right` : trackId;
    let v = this.#standins.get(key);
    if (v === undefined) {
      v = { strip: trackId, h: this.#engine.standinNew(this.#rate) };
      this.#standins.set(key, v);
    } else if (this.#standinNext.get(key) !== from) {
      this.#engine.standinReset(v.h);
    }
    this.#standinNext.set(key, from + length);
    return v.h;
  }

  /** Which binaural rendering a channel plays in [from, from + length) (`now`: its render, or
   *  null for the stand-in), and, while a switch is still fading, the one it is leaving and the
   *  sample the switch happened at. A switch fades over `fade` samples (20 ms), so the stand-in
   *  passes into the render, and one render into the next, without a click. A block that does not
   *  follow the last one starts clean, with nothing to fade from. */
  binauralSwitch(trackId: string, from: number, length: number, now: Rendering | null, fade: number): { readonly prev: Rendering | null; readonly at: number } | null {
    const s = this.#binaural.get(trackId);
    if (!s || s.next !== from) {
      this.#binaural.set(trackId, { cur: now, prev: undefined, at: from, next: from + length });
      return null;
    }
    if (s.cur !== now) {
      if (s.prev !== undefined && now === s.prev && from < s.at + fade) {
        // Back to what was fading out (an edit undone while playing): the fade turns round where
        // it stands. The curve is symmetric, w(1 − u) = 1 − w(u), so the blend carries on.
        s.prev = s.cur;
        s.cur = now;
        s.at = 2 * from - s.at - fade;
      } else {
        s.prev = s.cur;
        s.cur = now;
        s.at = from;
      }
    }
    s.next = from + length;
    if (s.prev === undefined) return null;
    if (from >= s.at + fade) {
      s.prev = undefined;
      return null;
    }
    return { prev: s.prev, at: s.at };
  }

  /** Samples a strip's chain output is late by (Saturation's oversampling). */
  latency(trackId: string): number {
    return this.#latency.get(trackId) ?? 0;
  }

  /** Whether the chain has been fed its latency's worth since it started. */
  primed(trackId: string): boolean {
    return this.#primed.has(trackId);
  }

  markPrimed(trackId: string): void {
    this.#primed.add(trackId);
  }

  process(trackId: string, l: EngineBuffer, r: EngineBuffer | null): void {
    const c = this.#chains.get(trackId);
    if (c !== undefined) this.#engine.chainProcess(c, l, r);
  }

  /** How far point `band` of a strip's EQ has moved now, in dB (a dynamic point; 0 otherwise). */
  eqMoved(project: Project, trackId: string, moduleId: string, band: number): number {
    const c = this.#chains.get(trackId);
    const t = [...project.tracks, ...project.auxes, ...(project.groups ?? [])].find((x) => x.id === trackId);
    if (c === undefined || !t) return 0;
    const slot = 1 + t.modules.filter((m) => !isRendered(m)).findIndex((m) => m.id === moduleId);
    return slot >= 1 ? this.#engine.chainEqMoved(c, slot, band) : 0;
  }

  /** The last gain change of the compressor at module position `i` on a strip, in dB. */
  compGain(trackId: string, i: number): number {
    const c = this.#chains.get(trackId);
    return c === undefined ? 0 : this.#engine.chainCompGain(c, i + 1);
  }

  /** The gain auto-gain applies after the live module at position `i` on a strip now, in dB. */
  autoGainDb(trackId: string, i: number): number {
    const c = this.#chains.get(trackId);
    return c === undefined ? 0 : this.#engine.chainAutoGainDb(c, i + 1);
  }

  dispose(): void {
    for (const c of this.#chains.values()) this.#engine.chainFree(c);
    for (const v of this.#standins.values()) this.#engine.standinFree(v.h);
    this.#standins.clear();
    this.#standinNext.clear();
    this.#binaural.clear();
    this.#chains.clear();
    this.#from.clear();
    this.#comp.clear();
    this.#layerAt.clear();
    this.#primed.clear();
    this.#latency.clear();
  }
}

/** Put a live module into a chain's slot. `early`: the strip is a group bus, whose lateness is
 *  not made up, so a module that would be late runs on time instead. */
export function push(e: Engine, c: ChainHandle, slot: number, m: Module, early = false): void {
  if (m.kind === "reverb" || m.kind === "noise" || m.kind === "rider" || m.kind === "pitch" || m.kind === "bloom" || m.kind === "chorus" || m.kind === "spectral" || m.kind === "delay" || m.kind === "tape" || m.kind === "polarity" || m.kind === "reverse" || m.kind === "dither") return;
  if (m.kind === "eq") {
    e.chainEq(c, slot, m.bypass);
    // An EQ with no points still holds one switched-off band so the slot stays an EQ.
    if (m.bands.length === 0) e.chainEqBand(c, slot, 0, 0, "peaking", 1_000, 1, 0, false);
    m.bands.forEach((b, k) => {
      e.chainEqBand(c, slot, k, m.bands.length, b.kind, b.freq, b.q, b.gainDb, b.on);
      e.chainEqBandMore(c, slot, k, b.place, b.dynamic ?? null);
    });
    // Auto-gain (owner's notes, 2026-12-10): held as loud as its input, in loudness.
    e.chainAutoGain(c, slot, m.autoGain === true);
    return;
  }
  if (m.kind === "sat") {
    // Saturation matches itself (its own Auto-gain, after the Saturator demo).
    e.chainSat(c, slot, m.bypass, m);
    e.chainAutoGain(c, slot, false);
    return;
  }
  if (m.design === "loom") {
    // The LUFS compressor and gate (owner's artifact, 2026-12-10). On a group bus it runs on time
    // without lookahead: a group's lateness is not made up yet. With auto-gain on, its manual
    // makeup is not heard (the artifact greys it out); auto-gain matches instead.
    e.chainCompLoom(c, slot, m.bypass, m.autoGain === true ? { ...m, makeupDb: 0 } : m, early);
    e.chainAutoGain(c, slot, m.autoGain === true);
    return;
  }
  e.chainComp(c, slot, m.bypass, m.attackMs, m.releaseMs, m.outDb, measureWindowMs(m), measureDetector(m));
  m.nodes.forEach((n, k) => e.chainCompNode(c, slot, k, m.nodes.length, n.in, n.out));
  e.chainAutoGain(c, slot, m.autoGain === true);
}
