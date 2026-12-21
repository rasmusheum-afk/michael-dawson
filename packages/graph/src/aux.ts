// Aux renders (docs/spec/modules/aux.md, reverb.md; draft pp. 63–71). An aux runs on the
// rendered path: its input is the sum of the sends that feed it, each tapped after the channel's
// inserts and before its fader, then its rendered modules (Reverb) run over the whole song plus
// the tail. Playback reads the result like a clip. The render is pure: the same project and
// sources give the same bits.
import type { Engine, EngineBuffer } from "@md/engine-wasm";
import { heardPans, isRendered, lanePoints, projectLength, samples, type Clip, type EqBand, type EqModule, type Module, type Project, type ReverbModule, type Send, type Track } from "@md/project";
import { LiveChains } from "./chains.ts";
import { freeTrack, renderChannel, type SourceAudio } from "./mix.ts";
import { fxEnd, renderClipFx } from "./clipfx.ts";
import { renderReverb, reverbLook, type ReverbLook } from "./reverb.ts";
import { addPanned } from "./panner.ts";

export interface AuxAudio {
  readonly l: Float32Array<ArrayBuffer>;
  readonly r: Float32Array<ArrayBuffer>;
}

/** The channels that send to an aux, in channel order. Muted channels do not send. */
export function feedersOf(project: Project, auxId: string): Track[] {
  return project.tracks.filter((t) => !t.mute && t.sends.some((s) => s.aux === auxId));
}

/** Render an aux over the whole song plus its tail. With `looks`, each Reverb after the Quad
 *  Reverb artifact adds what its window draws, by module id (display only). */
export function renderAux(engine: Engine, given: Project, auxId: string, sources: ReadonlyMap<string, SourceAudio>, looks?: Map<string, ReverbLook>): AuxAudio {
  const project = heardPans(given);
  const aux = project.auxes.find((a) => a.id === auxId);
  if (!aux) throw new RangeError("That aux is no longer in the project.");
  const total = fxEnd(project, sources);
  const feeders = feedersOf(project, auxId);
  if (total === 0 || feeders.length === 0) return { l: new Float32Array(0), r: new Float32Array(0) };
  // Version 8: a send's own filters run at the end of the channel's chain, for this aux only.
  const shaped = sendShaped(project, auxId);
  const chains = new LiveChains(engine, project.rate);
  chains.sync(shaped);
  let l: EngineBuffer = engine.alloc(total);
  let r: EngineBuffer = engine.alloc(total);
  try {
    for (const t of feedersOf(shaped, auxId)) {
      const send = t.sends.find((s) => s.aux === auxId)!;
      const tr = renderChannel(engine, shaped, t, sources, chains, 0, total);
      try {
        // A send lane, when one plays, takes the send level's place; the send follows the pan,
        // and its lane, as it is tapped after the pan.
        const sendLane = lanePoints(t, { target: "send", aux: auxId });
        if (sendLane.length) engine.gainLane(tr.l, tr.stereo ? tr.r : null, 0, sendLane);
        // Post fader (version 8): the fader, or its lane when one plays, after the send level.
        if (send.post) {
          const fader = lanePoints(t, { target: "fader" });
          if (fader.length) engine.gainLane(tr.l, tr.stereo ? tr.r : null, 0, fader);
        }
        const g = (sendLane.length ? 1 : engine.dbToGain(send.db)) * (send.post && lanePoints(t, { target: "fader" }).length === 0 ? t.gain : 1);
        if (!send.mono && !send.ms && !send.lr) {
          addPanned(engine, shaped, t, l, r, tr.l, tr.r, g, tr.stereo, 0, "stereo");
          continue;
        }
        // Mono, or a mid-side or left-right balance: panned into its own pair, then mixed in.
        const pl = engine.alloc(total);
        const pr = engine.alloc(total);
        try {
          addPanned(engine, shaped, t, pl, pr, tr.l, tr.r, g, tr.stereo, 0, "stereo");
          const [ll, lr, rl, rr] = sendMatrix(send);
          const piece = (gain: number) => ({ sourceStart: 0, start: 0, length: total, gain, fadeIn: 0, fadeOut: 0, rootFadeIn: false });
          if (ll !== 0) engine.addPiece(l, 0, pl, piece(ll));
          if (lr !== 0) engine.addPiece(l, 0, pr, piece(lr));
          if (rl !== 0) engine.addPiece(r, 0, pl, piece(rl));
          if (rr !== 0) engine.addPiece(r, 0, pr, piece(rr));
        } finally {
          engine.free(pl);
          engine.free(pr);
        }
      } finally {
        freeTrack(engine, tr);
      }
    }
    for (const m of aux.modules) {
      if (!isRendered(m) || m.bypass) continue;
      if (m.kind === "chorus" || m.kind === "delay" || m.kind === "bloom") {
        // Chorus, Delay and Bloom on an aux (owner's list for version 8) render as they do on a
        // clip: the aux's input is one clip covering the song, with the module as its effect.
        const out = renderOnBus(engine, project, aux, m, l, r, sources);
        engine.free(l);
        engine.free(r);
        l = engine.load(out[0]!);
        r = engine.load(out[1] ?? out[0]!);
        continue;
      }
      const rv = m as ReverbModule;
      if (looks && rv.quadReverb) looks.set(m.id, reverbLook(engine, rv.quadReverb, l, r, project.rate, sources));
      const [ol, or] = renderReverb(engine, rv, l, r, project.rate, sources);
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

/** The project as one aux hears its feeders (version 8): a send with a high-pass or low-pass
 *  adds a plain EQ with those cuts after the channel's own modules. */
export function sendShaped(p: Project, auxId: string): Project {
  let changed = false;
  const tracks = p.tracks.map((t) => {
    const s = t.sends.find((x) => x.aux === auxId);
    if (!s || (s.hpHz === undefined && s.lpHz === undefined)) return t;
    changed = true;
    const bands: EqBand[] = [];
    if (s.hpHz !== undefined) bands.push({ kind: "highpass", freq: s.hpHz, q: 0.7071, gainDb: 0, on: true, slope: 24 });
    if (s.lpHz !== undefined) bands.push({ kind: "lowpass", freq: s.lpHz, q: 0.7071, gainDb: 0, on: true, slope: 24 });
    const eq: EqModule = { id: `${t.id}:send:${auxId}:eq`, kind: "eq", bypass: false, bands };
    return { ...t, modules: [...t.modules, eq] };
  });
  return changed ? { ...p, tracks } : p;
}

/** How a send's two sides reach the aux's (version 8): [left from left, left from right, right
 *  from left, right from right]. Mono sends the sides' mean to both. Mid-side balance −1 keeps only
 *  the mid, +1 only the side; left-right balance −1 only the left, +1 only the right. */
export function sendMatrix(s: Send): readonly [number, number, number, number] {
  if (s.mono) {
    const lg = s.lr && s.lr > 0 ? 1 - s.lr : 1;
    const rg = s.lr && s.lr < 0 ? 1 + s.lr : 1;
    return [0.5 * lg, 0.5 * lg, 0.5 * rg, 0.5 * rg];
  }
  const ms = s.ms ?? 0;
  const mid = ms > 0 ? 1 - ms : 1;
  const side = ms < 0 ? 1 + ms : 1;
  const a = (mid + side) / 2;
  const b = (mid - side) / 2;
  const lg = s.lr && s.lr > 0 ? 1 - s.lr : 1;
  const rg = s.lr && s.lr < 0 ? 1 + s.lr : 1;
  return [lg * a, lg * b, rg * b, rg * a];
}

/** One rendered module (Chorus, Delay or Bloom) over a bus's audio, as a clip's effect: the audio
 *  is a clip from the song's start, the module its one effect, and the render runs on by its tail. */
export function renderOnBus(engine: Engine, project: Project, bus: Track, m: Module, l: EngineBuffer, r: EngineBuffer, sources: ReadonlyMap<string, SourceAudio>): Float32Array<ArrayBuffer>[] {
  const n = l.length;
  const src = `bus:${bus.id}:${m.id}`;
  const clip: Clip = { id: `busclip:${bus.id}`, name: bus.name, source: src, sourceStart: samples(0), start: samples(0), length: samples(n), gain: 1, fadeIn: samples(0), fadeOut: samples(0), fadeInOffset: samples(0), fadeOutOffset: samples(0), anchor: null, joinNext: null, magic: null, effects: [m] };
  const track: Track = { ...bus, clips: [clip], takes: [], modules: [], sends: [], lanes: [] };
  const q: Project = { ...project, tracks: [track], sets: [], pool: [...project.pool, { id: src, name: bus.name, fingerprint: src, length: samples(n), channels: 2 } as Project["pool"][number]] };
  const s = new Map(sources);
  s.set(src, { channels: [l, r] });
  const out = renderClipFx(engine, q, track, clip, s);
  if (!out) return [engine.read(l), engine.read(r)];
  return out;
}
