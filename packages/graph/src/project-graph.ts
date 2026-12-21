// The project's render graph (docs/spec/systems/engine.md; draft pp. 3–4, 69). Channels run on
// the live path; each send and each aux is a node on the rendered path. A send reads its channel
// and its aux's settings, because the send is measured against the aux (p. 69), so changing a
// shared aux marks every channel that feeds it out of date. The graph is rebuilt from the project
// on each change; a node whose key did not change keeps its state.
import { effectsOf, isRendered, lanePoints, PAN, projectLength, type Project, type Track } from "@md/project";
import { RenderGraph, type RenderState } from "./graph.ts";
import { clipFxKey } from "./clipfx.ts";
import { rideKey } from "./ride.ts";
import { binauralKey } from "./binaural.ts";
import { sendCompKey } from "./sendcomp.ts";
import { panLaneKey, stereoPanKey } from "./panner.ts";

export const chNode = (id: string) => `ch:${id}`;
export const auxCfgNode = (id: string) => `auxcfg:${id}`;
export const sendNode = (ch: string, aux: string) => `send:${ch}>${aux}`;
export const auxNode = (id: string) => `aux:${id}`;
/** A processed clip's cache (the clip layer): rendered path, keyed by what its render reads. */
export const clipNode = (id: string) => `clip:${id}`;
/** A strip's Smart-rider analysis: rendered path, keyed by the signal at its slot. */
export const rideNode = (stripId: string) => `ride:${stripId}`;
/** A channel's binaural bounce (PAN+, Binaural format): rendered path, keyed by what it reads. */
export const binNode = (stripId: string) => `bin:${stripId}`;
/** A channel's send compensation solve (pp. 69–71): rendered path, keyed by what it reads. */
export const scNode = (stripId: string) => `sc:${stripId}`;

function channelRecipe(p: Project, t: Track): unknown {
  const sources = [...new Set(t.clips.map((c) => c.source))].map((id) => p.pool.find((s) => s.id === id)?.fingerprint ?? id);
  // Each clip's and take's effects, a set's included, so a set edit marks what the channel feeds.
  const fx = [...t.clips, ...t.takes].map((c) => effectsOf(p, c));
  // The pan and its lane reach the sends (tapped after the pan); the fader's lane does not.
  return { rate: p.rate, clips: t.clips, takes: t.takes, fx, sources, utility: t.utility, modules: t.modules, pan: t.pan, panLane: panLaneKey(p, t), panner: stereoPanKey(p, t), mute: t.mute };
}

export class ProjectGraph {
  readonly #engineVersion: number;
  #g: RenderGraph;
  #project: Project | null = null;

  constructor(engineVersion: number) {
    this.#engineVersion = engineVersion;
    this.#g = new RenderGraph(engineVersion);
  }

  /** Rebuild from the project. Returns the rendered-path nodes that are newly out of date. */
  sync(p: Project): string[] {
    if (p === this.#project) return [];
    const old = this.#g;
    const g = new RenderGraph(this.#engineVersion);
    for (const t of p.tracks) g.add({ id: chNode(t.id), recipe: channelRecipe(p, t), upstream: [] });
    for (const t of p.tracks) {
      for (const c of [...t.clips, ...t.takes]) {
        const key = clipFxKey(p, t, c, this.#engineVersion);
        if (key !== null) g.add({ id: clipNode(c.id), recipe: key, upstream: [] });
      }
    }
    for (const t of p.tracks) {
      const key = rideKey(p, t, this.#engineVersion);
      if (key !== null) g.add({ id: rideNode(t.id), recipe: key, upstream: [] });
    }
    for (const t of p.tracks) {
      const key = binauralKey(p, t, this.#engineVersion);
      if (key !== null) g.add({ id: binNode(t.id), recipe: key, upstream: [] });
    }
    for (const t of p.tracks) {
      const key = sendCompKey(p, t, this.#engineVersion);
      if (key !== null) g.add({ id: scNode(t.id), recipe: key, upstream: [] });
    }
    for (const a of p.auxes) g.add({ id: auxCfgNode(a.id), recipe: { modules: a.modules.filter(isRendered) }, upstream: [] });
    for (const a of p.auxes) {
      const sends: string[] = [];
      for (const t of p.tracks) {
        const s = t.sends.find((x) => x.aux === a.id);
        if (!s) continue;
        const id = sendNode(t.id, a.id);
        // A send lane, when it plays, takes the level's place, so the level is then not read.
        const lane = lanePoints(t, { target: "send", aux: a.id });
        // The send's own settings (version 8); post fader, the fader and its lane too.
        const { aux: _a, db: _d, ...shape } = s;
        const fader = s.post ? { gain: t.gain, lane: lanePoints(t, { target: "fader" }) } : null;
        g.add({ id, recipe: { ...(lane.length ? { lane } : { db: s.db }), ...shape, ...(fader ? { fader } : {}) }, upstream: [chNode(t.id), auxCfgNode(a.id)] });
        sends.push(id);
      }
      g.add({ id: auxNode(a.id), recipe: { aux: a.id, length: projectLength(p) }, upstream: [auxCfgNode(a.id), ...sends] });
    }
    const marked: string[] = [];
    for (const id of g.ids()) {
      const kept = old.has(id) && old.key(id) === g.key(id) ? old.state(id) : "hatched";
      g.setState(id, kept);
      if (kept === "hatched" && (!old.has(id) || old.state(id) !== "hatched") && (id.startsWith("send:") || id.startsWith("aux:") || id.startsWith("clip:") || id.startsWith("ride:") || id.startsWith("bin:") || id.startsWith("sc:"))) marked.push(id);
    }
    // Live-path channel and settings nodes have no render of their own.
    for (const id of g.ids()) if (id.startsWith("ch:") || id.startsWith("auxcfg:")) g.setState(id, "solid");
    this.#g = g;
    this.#project = p;
    return marked;
  }

  state(id: string): RenderState {
    return this.#g.has(id) ? this.#g.state(id) : "hatched";
  }

  key(id: string): string {
    return this.#g.key(id);
  }

  has(id: string): boolean {
    return this.#g.has(id);
  }

  /** Processed clips whose cache is out of date. */
  staleClips(): string[] {
    return this.#g.ids().filter((id) => id.startsWith("clip:") && this.#g.state(id) === "hatched").map((id) => id.slice(5));
  }

  /** A processed clip's render with this key started (in the worker). */
  clipRendering(clipId: string, key: string): boolean {
    const id = clipNode(clipId);
    if (!this.#g.has(id) || this.#g.key(id) !== key) return false;
    this.#g.setState(id, "progress");
    return true;
  }

  /** A processed clip's render with this key failed: it is out of date again (it plays dry). */
  clipFailed(clipId: string, key: string): boolean {
    const id = clipNode(clipId);
    if (!this.#g.has(id) || this.#g.key(id) !== key) return false;
    this.#g.setState(id, "hatched");
    return true;
  }

  /** A processed clip's cache for this key is in place. Ignored if the clip changed since. */
  clipRendered(clipId: string, key: string): boolean {
    const id = clipNode(clipId);
    if (!this.#g.has(id) || this.#g.key(id) !== key) return false;
    this.#g.setState(id, "solid");
    return true;
  }

  /** Strips whose Smart-rider analysis is out of date. */
  staleRides(): string[] {
    return this.#g.ids().filter((id) => id.startsWith("ride:") && this.#g.state(id) === "hatched").map((id) => id.slice(5));
  }

  /** A Smart-rider analysis with this key started, failed (back to out of date) or arrived. */
  rideState(stripId: string, key: string, state: RenderState): boolean {
    const id = rideNode(stripId);
    if (!this.#g.has(id) || this.#g.key(id) !== key) return false;
    this.#g.setState(id, state);
    return true;
  }

  /** Channels whose binaural bounce is out of date (they play the stand-in). */
  staleBins(): string[] {
    return this.#g.ids().filter((id) => id.startsWith("bin:") && this.#g.state(id) === "hatched").map((id) => id.slice(4));
  }

  /** A binaural bounce with this key started, failed (back to out of date) or arrived. */
  binState(stripId: string, key: string, state: RenderState): boolean {
    const id = binNode(stripId);
    if (!this.#g.has(id) || this.#g.key(id) !== key) return false;
    this.#g.setState(id, state);
    return true;
  }

  /** Channels whose send compensation is out of date. */
  staleSendComps(): string[] {
    return this.#g.ids().filter((id) => id.startsWith("sc:") && this.#g.state(id) === "hatched").map((id) => id.slice(3));
  }

  /** A compensation solve with this key started, failed (back to out of date) or arrived. */
  scState(stripId: string, key: string, state: RenderState): boolean {
    const id = scNode(stripId);
    if (!this.#g.has(id) || this.#g.key(id) !== key) return false;
    this.#g.setState(id, state);
    return true;
  }

  /** Auxes whose render is out of date. */
  staleAuxes(): string[] {
    return this.#g.ids().filter((id) => id.startsWith("aux:") && this.#g.state(id) === "hatched").map((id) => id.slice(4));
  }

  /** A render of the aux with this key started: its node and its sends show progress. */
  rendering(auxId: string, key: string): void {
    this.#mark(auxId, key, "progress");
  }

  /** A render of the aux with this key finished. Ignored if the aux changed since. */
  rendered(auxId: string, key: string): boolean {
    return this.#mark(auxId, key, "solid");
  }

  /** A render of the aux with this key failed: it is out of date again (what it last made plays). */
  auxFailed(auxId: string, key: string): boolean {
    return this.#mark(auxId, key, "hatched");
  }

  #mark(auxId: string, key: string, state: RenderState): boolean {
    const id = auxNode(auxId);
    if (!this.#g.has(id) || this.#g.key(id) !== key) return false;
    for (const u of this.#g.upstreamOf(id)) if (u.startsWith("send:")) this.#g.setState(u, state);
    this.#g.setState(id, state);
    return true;
  }
}
