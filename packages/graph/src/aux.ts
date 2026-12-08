// Aux renders (docs/spec/modules/aux.md, reverb.md; draft pp. 63–71). An aux runs on the
// rendered path: its input is the sum of the sends that feed it, each tapped after the channel's
// inserts and before its fader, then its rendered modules (Reverb) run over the whole song plus
// the tail. Playback reads the result like a clip. The render is pure: the same project and
// sources give the same bits.
import type { Engine, EngineBuffer } from "@md/engine-wasm";
import { isRendered, lanePoints, PAN, projectLength, type Project, type ReverbModule, type Track } from "@md/project";
import { LiveChains } from "./chains.ts";
import { freeTrack, renderTrack, type SourceAudio } from "./mix.ts";
import { fxEnd } from "./clipfx.ts";

export interface AuxAudio {
  readonly l: Float32Array<ArrayBuffer>;
  readonly r: Float32Array<ArrayBuffer>;
}

/** The channels that send to an aux, in channel order. Muted channels do not send. */
export function feedersOf(project: Project, auxId: string): Track[] {
  return project.tracks.filter((t) => !t.mute && t.sends.some((s) => s.aux === auxId));
}

export function renderAux(engine: Engine, project: Project, auxId: string, sources: ReadonlyMap<string, SourceAudio>): AuxAudio {
  const aux = project.auxes.find((a) => a.id === auxId);
  if (!aux) throw new RangeError("That aux is no longer in the project.");
  const total = fxEnd(project, sources);
  const feeders = feedersOf(project, auxId);
  if (total === 0 || feeders.length === 0) return { l: new Float32Array(0), r: new Float32Array(0) };
  const chains = new LiveChains(engine, project.rate);
  chains.sync(project);
  let l: EngineBuffer = engine.alloc(total);
  let r: EngineBuffer = engine.alloc(total);
  try {
    for (const t of feeders) {
      const send = t.sends.find((s) => s.aux === auxId)!;
      const tr = renderTrack(engine, project, t, sources, 0, total);
      try {
        chains.process(t.id, tr.l, tr.stereo ? tr.r : null);
        // A send lane, when one plays, takes the send level's place; the send follows the pan,
        // and its lane, as it is tapped after the pan.
        const sendLane = lanePoints(t, { target: "send", aux: auxId });
        if (sendLane.length) engine.gainLane(tr.l, tr.stereo ? tr.r : null, 0, sendLane);
        const g = sendLane.length ? 1 : engine.dbToGain(send.db);
        const pan = lanePoints(t, PAN);
        if (pan.length) engine.addChannelPanLane(l, r, tr.l, tr.r, g, 0, pan, tr.stereo);
        else engine.addChannel(l, r, tr.l, tr.r, g, t.pan, tr.stereo);
      } finally {
        freeTrack(engine, tr);
      }
    }
    for (const m of aux.modules) {
      if (!isRendered(m) || m.bypass) continue;
      const v = m as ReverbModule;
      const n = l.length + engine.reverbTail(v.decayS, v.predelayMs, project.rate);
      const ol = engine.alloc(n);
      const or = engine.alloc(n);
      engine.reverbRender(l, r, ol, or, project.rate, { decayS: v.decayS, density: v.density, predelayMs: v.predelayMs, mix: v.mix, seed: v.seed });
      engine.free(l);
      engine.free(r);
      l = ol;
      r = or;
    }
    return { l: engine.read(l), r: engine.read(r) };
  } finally {
    engine.free(l);
    engine.free(r);
    chains.dispose();
  }
}
