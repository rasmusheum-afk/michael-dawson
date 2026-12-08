// Send compensation on the render graph (docs/spec/modules/aux.md; draft pp. 69–71). Two renders
// are measured instead of predicting: the channel's dry contribution (its clips through its
// inserts, at its fader and pan) and the return its sends add (each aux it feeds, rendered from
// this channel's sends alone, through the aux's own chain, fader and pan). An aux's rendered
// modules are linear, so this is the marginal return p. 70 asks for. Every send of the channel is
// summed into one return and solved jointly, so the caps apply to the total. Smart-rider's ride is
// left out of the dry: it is short and relative, and the level solve reads slow loudness (p. 71).
import type { Engine, EngineBuffer, SendSolve } from "@md/engine-wasm";
import { activePoints, isRendered, lanePoints, PAN, resolveTrack, sendCompOf, type Project, type Track } from "@md/project";
import { LiveChains } from "./chains.ts";
import { clipFxKey, fxEnd } from "./clipfx.ts";
import { renderAux } from "./aux.ts";
import { freeTrack, renderTrack, type SourceAudio } from "./mix.ts";

/** What the solve reads: null when compensation is off, locked, or the channel sends nowhere. */
export function sendCompKey(p: Project, t: Track, engineVersion: number): string | null {
  const c = sendCompOf(t);
  if (c.mode === "off" || c.locked || t.sends.length === 0 || !p.tracks.includes(t)) return null;
  const fp = (id: string) => p.pool.find((x) => x.id === id)?.fingerprint ?? id;
  const pieces = resolveTrack(t, p.rate).map((x) => ({ s: fp(x.source), ss: x.sourceStart, at: x.start, n: x.length, g: x.gain, fi: x.fadeIn, fo: x.fadeOut, sh: x.fadeInShape }));
  const fx = [...t.clips, ...t.takes].map((cl) => clipFxKey(p, t, cl, engineVersion));
  const live = t.modules.filter((m) => !isRendered(m)).map(({ id: _id, ...rest }) => rest);
  const sends = t.sends.map((s) => ({ ...s, lane: lanePoints(t, { target: "send", aux: s.aux }) }));
  const auxes = p.auxes.filter((a) => t.sends.some((s) => s.aux === a.id)).map((a) => ({ id: a.id, modules: a.modules.map(({ id: _id, ...rest }) => rest), utility: a.utility, gain: a.gain, pan: a.pan, mute: a.mute, fader: activePoints(a), panLane: lanePoints(a, PAN) }));
  return JSON.stringify({ v: engineVersion, rate: p.rate, pieces, fx, utility: t.utility, live, gain: t.gain, fader: activePoints(t), pan: t.pan, panLane: lanePoints(t, PAN), sends, auxes, mode: c.mode, strength: c.strength });
}

/** Solve a channel's compensation over the whole song. */
export function solveSendComp(engine: Engine, p: Project, t: Track, sources: ReadonlyMap<string, SourceAudio>): SendSolve {
  const c = sendCompOf(t);
  const total = fxEnd(p, sources);
  // The return: this channel's sends alone (every other channel's sends left out, and only this
  // channel heard).
  const solo: Project = {
    ...p,
    tracks: p.tracks.map((x) => (x.id === t.id ? { ...x, mute: false } : { ...x, sends: [], lanes: x.lanes.filter((l) => l.target !== "send") })),
  };
  const returns = solo.auxes.filter((a) => t.sends.some((s) => s.aux === a.id)).map((a) => ({ a, audio: renderAux(engine, solo, a.id, sources) }));
  const n = Math.max(total, ...returns.map((r) => r.audio.l.length));
  if (n === 0) return { gainsDb: [0, 0, 0], offsetDb: 0, residualLu: 0, toneResidualDb: 0, limited: false };
  const bufs: EngineBuffer[] = [];
  const alloc = (len: number) => {
    const b = engine.alloc(len);
    bufs.push(b);
    return b;
  };
  const chains = new LiveChains(engine, p.rate);
  try {
    chains.sync(solo);
    // The dry contribution: clips, inserts, fader and pan (their lanes too), as the mix adds it.
    const dl = alloc(n);
    const dr = alloc(n);
    const tr = renderTrack(engine, solo, t, sources, 0, n);
    try {
      chains.process(t.id, tr.l, tr.stereo ? tr.r : null);
      // The fader, or its lane when one plays, as the mix applies it.
      const fader = activePoints(t);
      if (fader.length) engine.gainLane(tr.l, tr.stereo ? tr.r : null, 0, fader);
      const gain = fader.length ? 1 : t.gain;
      const pan = lanePoints(t, PAN);
      if (pan.length) engine.addChannelPanLane(dl, dr, tr.l, tr.r, gain, 0, pan, tr.stereo);
      else engine.addChannel(dl, dr, tr.l, tr.r, gain, t.pan, tr.stereo);
    } finally {
      freeTrack(engine, tr);
    }
    // The return, through each aux's own chain, fader and pan.
    const rl = alloc(n);
    const rr = alloc(n);
    for (const { a, audio } of returns) {
      if (a.mute || audio.l.length === 0) continue;
      const al = alloc(n);
      const ar = alloc(n);
      engine.write(al, audio.l.subarray(0, Math.min(n, audio.l.length)));
      engine.write(ar, audio.r.subarray(0, Math.min(n, audio.r.length)));
      chains.process(a.id, al, ar);
      const fader = activePoints(a);
      if (fader.length) engine.gainLane(al, ar, 0, fader);
      const gain = fader.length ? 1 : a.gain;
      const pan = lanePoints(a, PAN);
      if (pan.length) engine.addChannelPanLane(rl, rr, al, ar, gain, 0, pan, true);
      else engine.addChannel(rl, rr, al, ar, gain, a.pan, true);
    }
    return engine.sendCompSolve(dl, dr, rl, rr, p.rate, c.mode, c.strength);
  } finally {
    for (const b of bufs) engine.free(b);
    chains.dispose();
  }
}
