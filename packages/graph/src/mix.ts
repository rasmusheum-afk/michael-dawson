// Rendering the project's mix (draft pp. 23–24): resolve each channel into pieces, render the
// pieces with the engine, then add each channel with its gain and pan. Mute and solo are applied
// here. The engine does every multiply; this file only decides what goes where, in a fixed order.
import type { Engine, EngineBuffer } from "@md/engine-wasm";
import { MASTER_ID, masterOf, gainToDb, activePoints, lanePoints, PAN, PAIR_SPREAD, turnPath, formatOf, type Samples, type SendSolution, pathOf, type LanePoint, barOfBeat, beatAt, beatTime, effectsOf, fxAutoGain, fxSetOf, fxSourceId, resolveTrack, type Clip, type Project, type Track } from "@md/project";
import { LiveChains, type Rendering } from "./chains.ts";
import type { BinauralAudio } from "./binaural.ts";

/** A source's audio, loaded into the engine's memory: one buffer per channel (1 or 2). */
export interface SourceAudio {
  readonly channels: readonly EngineBuffer[];
  /** A processed clip's cache only: the K-weighted power (ΣE) of the clip's own audio and of the
   *  processed audio, each as the channel plays it, for auto-gain (owner's notes, 2026-12-10). */
  readonly energy?: { readonly dry: number; readonly wet: number };
}

/** Whether a channel is stereo by its own recordings and renders, processed caches aside. */
export function stereoByAudio(project: Project, track: Track): boolean {
  return [...track.clips, ...track.takes].some((c) => (project.pool.find((s) => s.id === c.source)?.channels ?? 1) > 1);
}

/** The gain auto-gain gives a processed clip (owner's notes, 2026-12-10): one per selection,
 *  sqrt(ΣE_dry / ΣE_wet) over every member of the clip's host, so a set's effect keeps its
 *  leveling between the clips and only its average level is matched, as the owner's LUFS
 *  compressor artifact does over a whole file. 1 when off, or before anything is measured. */
export function fxGain(engine: Engine, project: Project, clip: Clip, sources: ReadonlyMap<string, SourceAudio>): number {
  if (!fxAutoGain(project, clip)) return 1;
  const set = fxSetOf(project, clip);
  let dry = 0;
  let wet = 0;
  for (const id of set ? set.ids : [clip.id]) {
    const e = sources.get(fxSourceId(id))?.energy;
    if (!e) continue;
    dry += e.dry;
    wet += e.wet;
  }
  return engine.matchGain(dry, wet);
}

export interface RenderedTrack {
  readonly l: EngineBuffer;
  readonly r: EngineBuffer;
  readonly stereo: boolean;
}

function isStereo(project: Project, track: Track, sources: ReadonlyMap<string, SourceAudio>): boolean {
  // A take counts too: a render put in over a mono clip may be stereo (a reverb makes it so).
  if ([...track.clips, ...track.takes].some((c) => (sources.get(c.source)?.channels.length ?? 1) > 1)) return true;
  // A processed clip's cache, when it is heard, may be stereo (a reverb makes it so).
  return [...track.clips, ...track.takes].some((c) => (sources.get(fxSourceId(c.id))?.channels.length ?? 1) > 1 && effectsOf(project, c).length > 0);
}

/** Render one channel's clips over [from, from + length). Free the result with `freeTrack`. */
export function renderTrack(engine: Engine, project: Project, track: Track, sources: ReadonlyMap<string, SourceAudio>, from: number, length: number): RenderedTrack {
  const stereo = isStereo(project, track, sources);
  const l = engine.alloc(length);
  const r = stereo ? engine.alloc(length) : l;
  const pieces = resolveTrack(track, project.rate);
  // A clip with effects is heard from its cache, from where its audio starts (the clip layer).
  const byId = new Map<string, Clip>([...track.clips, ...track.takes].map((c) => [c.id, c]));
  const processed = new Set<string>();
  for (const id of new Set(pieces.map((x) => x.clip))) {
    const c = byId.get(id);
    const fx = c && effectsOf(project, c).length > 0 ? sources.get(fxSourceId(id)) : undefined;
    if (!fx || fx.channels.length === 0) continue;
    processed.add(id);
    let at = -1;
    for (const x of pieces) if (x.clip === id && (at < 0 || x.start < at)) at = x.start;
    const args = { sourceStart: 0, start: at, length: fx.channels[0]!.length, gain: fxGain(engine, project, c!, sources), fadeIn: 0, fadeOut: 0, rootFadeIn: false };
    engine.addPiece(l, from, fx.channels[0]!, args);
    if (stereo) engine.addPiece(r, from, fx.channels[1] ?? fx.channels[0]!, args);
  }
  for (const p of pieces) {
    if (processed.has(p.clip)) continue;
    const src = sources.get(p.source);
    if (!src || src.channels.length === 0) continue; // a missing file is flagged by the Library, not here
    const args = { sourceStart: p.sourceStart, start: p.start, length: p.length, gain: p.gain, fadeIn: p.fadeIn, fadeOut: p.fadeOut, rootFadeIn: p.fadeInShape === "root" };
    engine.addPiece(l, from, src.channels[0]!, args);
    if (stereo) engine.addPiece(r, from, src.channels[1] ?? src.channels[0]!, args);
  }
  return { l, r, stereo };
}

/** Render one channel over [from, from + length) through its live chain, on time. A chain late by
 *  L samples (Saturation's oversampling) reads its input L samples ahead; after a reset it is
 *  first fed [from, from + L), whose output is dropped, so its first samples are the song's and
 *  not silence. Free the result with `freeTrack`. */
export function renderChannel(engine: Engine, project: Project, track: Track, sources: ReadonlyMap<string, SourceAudio>, chains: LiveChains, from: number, length: number): RenderedTrack {
  const lat = chains.latency(track.id);
  if (lat > 0 && !chains.primed(track.id)) {
    const pre = renderTrack(engine, project, track, sources, from, lat);
    try {
      chains.process(track.id, pre.l, pre.stereo ? pre.r : null);
    } finally {
      freeTrack(engine, pre);
    }
  }
  chains.markPrimed(track.id);
  const t = renderTrack(engine, project, track, sources, from + lat, length);
  try {
    chains.process(track.id, t.l, t.stereo ? t.r : null);
  } catch (e) {
    freeTrack(engine, t);
    throw e;
  }
  return t;
}

export function freeTrack(engine: Engine, t: RenderedTrack): void {
  engine.free(t.l);
  if (t.stereo) engine.free(t.r);
}

/** Which channels are heard: solo wins over everything else, then mute (p. 24). A soloed group
 *  bus solos the channels it sums; a muted one silences them. With `throughMutedGroups`, the
 *  channels a muted group silences count too: they still feed that group's chain, unheard, so
 *  unmuting it never brings back stale state. */
export function audible(project: Project, throughMutedGroups = false): Track[] {
  const groups = project.groups ?? [];
  const soloedGroup = new Set(groups.filter((g) => g.solo).map((g) => g.id));
  const muted = new Set(groups.filter((g) => g.mute).map((g) => g.id));
  const soloed = project.tracks.some((t) => t.solo) || project.auxes.some((a) => a.solo) || soloedGroup.size > 0;
  return project.tracks.filter((t) => {
    if (!throughMutedGroups && t.out !== undefined && muted.has(t.out)) return false;
    return soloed ? t.solo || (t.out !== undefined && soloedGroup.has(t.out)) : !t.mute;
  });
}

export interface MixOptions {
  /** Live chains that carry state from the previous block (playback). Without them the render
   *  uses fresh chains, as a render from silence. */
  readonly chains?: LiveChains;
  /** Filled with each heard strip's post-fader peak per side, for the meters. */
  readonly peaks?: Map<string, [number, number]>;
  /** Rendered auxes (rendered path), read like clips. An aux without a render is silent. */
  readonly auxes?: ReadonlyMap<string, { readonly l: Float32Array; readonly r: Float32Array }>;
  /** Mix in the metronome click on the grid's beats (p. 24), for playback when Click is on. */
  readonly click?: boolean;
  /** Smart-rider's rides (relative dB), applied at each strip's fader after its lane (p. 67). */
  readonly rides?: ReadonlyMap<string, readonly LanePoint[]>;
  /** Hold D in Smart-rider's window (p. 69): only what this strip's ride removed (dry minus
   *  ridden), from one pass through its chain; every other strip, the auxes and the click are
   *  left out. */
  readonly rideRemoved?: string;
  /** The Binaural format's renders per channel (PAN+). A channel without one plays the stand-in. */
  readonly binaural?: ReadonlyMap<string, BinauralAudio>;
  /** Filled with the channels that played the binaural stand-in in this block. */
  readonly standins?: Set<string>;
  /** Send compensation per channel (pp. 69–71): its EQ layer runs after the inserts and its
   *  offset joins the fader. The sends tap before it. */
  readonly compensation?: ReadonlyMap<string, SendSolution>;
  /** The master chain's render of the whole song (rendered path), read in place of the sum. Absent
   *  while it is out of date: the sum is heard without the master's modules (the stand-in). */
  readonly master?: { readonly l: Float32Array; readonly r: Float32Array };
  /** Stop before the master: no master render and no master fader (what the master chain reads). */
  readonly premaster?: boolean;
}

/** The click's beats that sound in [from, from + length): every beat line, the bar accented. A
 *  burst lasts 20 ms, so one that began just before the block is carried into it. */
export function clickBeats(project: Project, from: number, length: number): { at: number; accent: boolean }[] {
  const out: { at: number; accent: boolean }[] = [];
  const reach = Math.round((CLICK_MS * project.rate) / 1000);
  for (let k = Math.floor(beatAt(project, Math.max(0, from - reach))); ; k++) {
    const t = Math.round(beatTime(project, k));
    if (t >= from + length) break;
    if (t < 0 || t + reach <= from) continue;
    out.push({ at: t, accent: barOfBeat(project, k).beat === 1 });
  }
  return out;
}

const CLICK_MS = 20;

/** Auxes are heard unless muted; when any aux is soloed, only soloed auxes are heard. Auxes
 *  stay heard when a channel is soloed (solo-safe). */
export function audibleAuxes(project: Project): Track[] {
  const soloed = project.auxes.some((a) => a.solo);
  return project.auxes.filter((a) => !a.mute && (!soloed || a.solo));
}

function peakOf(engine: Engine, b: EngineBuffer, gain: number): number {
  const a = engine.read(b);
  let m = 0;
  for (let i = 0; i < a.length; i++) {
    const v = a[i]! < 0 ? -a[i]! : a[i]!;
    if (v > m) m = v;
  }
  return m * gain;
}

/** Render the stereo mix over [from, from + length). */
export function renderMix(engine: Engine, project: Project, sources: ReadonlyMap<string, SourceAudio>, from: number, length: number, options: MixOptions = {}): { l: Float32Array<ArrayBuffer>; r: Float32Array<ArrayBuffer> } {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(length) || from < 0 || length < 0) {
    throw new RangeError(`The range must be whole samples from zero, got ${from} + ${length}.`);
  }
  const own = options.chains ? null : new LiveChains(engine, project.rate);
  const chains = options.chains ?? own!;
  const comp = options.compensation;
  chains.sync(project, comp ? new Map([...comp].map(([id, x]) => [id, { gains: x.gainsDb, offset: x.offsetDb }])) : undefined);
  const mixL = engine.alloc(length);
  const mixR = engine.alloc(length);
  // Each group bus sums its channels here, then runs its chain and fader into the mix. Holding
  // D (only what a ride removed) leaves the groups out, as it does the auxes and the master.
  const groupBufs = new Map<string, [EngineBuffer, EngineBuffer]>();
  const groups = options.rideRemoved !== undefined ? [] : (project.groups ?? []);
  for (const g of groups) groupBufs.set(g.id, [engine.alloc(length), engine.alloc(length)]);
  const busOf = (t: Track): [EngineBuffer, EngineBuffer] => (t.out !== undefined ? groupBufs.get(t.out) : undefined) ?? [mixL, mixR];
  const format = formatOf(project);
  // A pan lane, when one plays, takes the pan's place, sample by sample (pp. 78–79).
  const add = (ml: EngineBuffer, mr: EngineBuffer, l: EngineBuffer, r: EngineBuffer, gain: number, strip: Track, stereo: boolean) => {
    const pan = lanePoints(strip, PAN);
    if (pan.length) engine.addChannelPanLane(ml, mr, l, r, gain, from, pan, stereo);
    else engine.addChannel(ml, mr, l, r, gain, strip.pan, stereo);
  };
  try {
    const heard = new Set(audible(project).map((t) => t.id));
    // A channel a muted group silences still feeds that group's chain, unheard.
    const feeds = new Set(audible(project, true).map((t) => t.id));
    for (const track of project.tracks) {
      // Every strip's chain runs, heard or not, so unmuting never brings back stale state.
      if (!feeds.has(track.id) && track.modules.length === 0) continue;
      const t = renderChannel(engine, project, track, sources, chains, from, length);
      const [busL, busR] = busOf(track);
      try {
        if (!feeds.has(track.id)) continue;
        // Unheard here means only its muted group silences it: it goes into the group, unmetered.
        const metered = heard.has(track.id) ? options.peaks : undefined;
        // A fader lane, when one plays, takes the fader's place (pp. 78–79).
        const lane = activePoints(track);
        const gain = lane.length ? 1 : track.gain;
        if (lane.length) engine.gainLane(t.l, t.stereo ? t.r : null, from, lane);
        // Smart-rider's ride shares the fader lane: final gain is the fader plus the ride (p. 68).
        const ride = options.rides?.get(track.id);
        if (options.rideRemoved !== undefined) {
          if (options.rideRemoved !== track.id || !ride?.length) continue;
          // The same chain output, once as it is and once ridden; the difference is what was removed.
          const rl = engine.alloc(length);
          const rr = t.stereo ? engine.alloc(length) : rl;
          try {
            engine.write(rl, engine.read(t.l));
            if (t.stereo) engine.write(rr, engine.read(t.r));
            engine.gainLane(rl, t.stereo ? rr : null, from, ride);
            add(busL, busR, t.l, t.r, gain, track, t.stereo);
            add(busL, busR, rl, rr, -gain, track, t.stereo);
          } finally {
            engine.free(rl);
            if (t.stereo) engine.free(rr);
          }
          continue;
        }
        if (format === "binaural") {
          const b = options.binaural?.get(track.id);
          const now = b && b.l.length > 0 ? b : null;
          // One rendering of this channel for the block, after its fader, into (ol, or): its render
          // with the fader, its lane and the ride applied as gains, or the stand-in.
          const play = (r: Rendering | null, ol: EngineBuffer, or: EngineBuffer) => {
            if (r) {
              const bl = engine.alloc(length);
              const br = engine.alloc(length);
              try {
                if (from < r.l.length) {
                  const end = from + length < r.l.length ? from + length : r.l.length;
                  engine.write(bl, r.l.subarray(from, end));
                  engine.write(br, r.r.subarray(from, end));
                }
                if (lane.length) engine.gainLane(bl, br, from, lane);
                if (ride?.length) engine.gainLane(bl, br, from, ride);
                // The bounce is rendered without the compensation layer; its offset is applied here.
                const offset = comp?.get(track.id)?.offsetDb ?? 0;
                if (offset !== 0) engine.gainLane(bl, br, from, [{ at: 0 as Samples, db: offset }]);
                engine.addChannel(ol, or, bl, br, gain, 0, true);
              } finally {
                engine.free(bl);
                engine.free(br);
              }
              return;
            }
            // The stand-in: the time and level differences between the ears with head shadow
            // (design chat p. 80), following the path sample by sample; a stereo channel as two
            // virtual speakers, as its render places it.
            if (ride?.length) engine.gainLane(t.l, t.stereo ? t.r : null, from, ride);
            const path = pathOf(track);
            if (t.stereo) {
              engine.standinAdd(chains.standin(track.id, from, length), ol, or, t.l, gain, from, turnPath(path, -PAIR_SPREAD / 2));
              engine.standinAdd(chains.standin(track.id, from, length, 1), ol, or, t.r, gain, from, turnPath(path, PAIR_SPREAD / 2));
            } else {
              engine.standinAdd(chains.standin(track.id, from, length), ol, or, t.l, gain, from, path);
            }
          };
          if (now === null) options.standins?.add(track.id);
          // A switch (the stand-in to the render, or one render to the next) fades over 20 ms
          // (owner's notes, 2026-12-10: "glitchy").
          const sw = chains.binauralSwitch(track.id, from, length, now, engine.switchLength(project.rate));
          const ol = engine.alloc(length);
          const or = engine.alloc(length);
          const xl = sw ? engine.alloc(length) : null;
          const xr = sw ? engine.alloc(length) : null;
          try {
            play(now, ol, or);
            let [hl, hr] = [ol, or];
            if (sw && xl && xr) {
              play(sw.prev, xl, xr);
              engine.switchFade(xl, ol, from, sw.at, project.rate);
              engine.switchFade(xr, or, from, sw.at, project.rate);
              [hl, hr] = [xl, xr];
            }
            engine.addChannel(busL, busR, hl, hr, 1, 0, true);
            if (metered) metered.set(track.id, [peakOf(engine, hl, 1), peakOf(engine, hr, 1)]);
          } finally {
            engine.free(ol);
            engine.free(or);
            if (xl) engine.free(xl);
            if (xr) engine.free(xr);
          }
          continue;
        }
        if (ride?.length) engine.gainLane(t.l, t.stereo ? t.r : null, from, ride);
        add(busL, busR, t.l, t.r, gain, track, t.stereo);
        if (metered) {
          const pl = peakOf(engine, t.l, gain);
          metered.set(track.id, [pl, t.stereo ? peakOf(engine, t.r, gain) : pl]);
        }
      } finally {
        freeTrack(engine, t);
      }
    }
    // Group buses, in Desk order: their chain (live modules), their fader and lane, their pan. A
    // muted group's chain runs too, on what its channels send it; only its output is left out.
    // In Binaural the channels are already placed around the head, so a group adds no pan.
    for (const g of groups) {
      const [gl, gr] = groupBufs.get(g.id)!;
      chains.process(g.id, gl, gr);
      if (g.mute) continue;
      const lane = activePoints(g);
      const gain = lane.length ? 1 : g.gain;
      if (lane.length) engine.gainLane(gl, gr, from, lane);
      if (format === "binaural") engine.addChannel(mixL, mixR, gl, gr, gain, 0, true);
      else add(mixL, mixR, gl, gr, gain, g, true);
      if (options.peaks) options.peaks.set(g.id, [peakOf(engine, gl, gain), peakOf(engine, gr, gain)]);
    }
    for (const aux of options.rideRemoved !== undefined ? [] : audibleAuxes(project)) {
      const a = options.auxes?.get(aux.id);
      if (!a) continue;
      const l = engine.alloc(length);
      const r = engine.alloc(length);
      try {
        if (from < a.l.length) {
          const end = from + length < a.l.length ? from + length : a.l.length;
          engine.write(l, a.l.subarray(from, end));
          engine.write(r, a.r.subarray(from, end));
        }
        chains.process(aux.id, l, r);
        const lane = activePoints(aux);
        const gain = lane.length ? 1 : aux.gain;
        if (lane.length) engine.gainLane(l, r, from, lane);
        add(mixL, mixR, l, r, gain, aux, true);
        if (options.peaks) options.peaks.set(aux.id, [peakOf(engine, l, gain), peakOf(engine, r, gain)]);
      } finally {
        engine.free(l);
        engine.free(r);
      }
    }
    // The Mono format: both sides become their mean, before the master, so each bounce is
    // mastered on its own (p. 76).
    if (format === "mono") engine.monoFold(mixL, mixR);
    if (!options.premaster && options.rideRemoved === undefined) {
      const m = options.master;
      if (m) {
        const zero = new Float32Array(length);
        const end = from + length < m.l.length ? from + length : m.l.length;
        engine.write(mixL, zero);
        engine.write(mixR, zero);
        if (from < m.l.length) {
          engine.write(mixL, m.l.subarray(from, end));
          engine.write(mixR, m.r.subarray(from, end));
        }
      }
      // The master fader, after the master's chain.
      const g = masterOf(project).gain;
      if (g !== 1) engine.gainLane(mixL, mixR, from, [{ at: 0 as Samples, db: gainToDb(g) }]);
      if (options.peaks) options.peaks.set(MASTER_ID, [peakOf(engine, mixL, 1), peakOf(engine, mixR, 1)]);
    }
    if (options.click && options.rideRemoved === undefined) for (const c of clickBeats(project, from, length)) engine.addClick(mixL, mixR, c.at - from, c.accent, project.rate);
    return { l: engine.read(mixL), r: engine.read(mixR) };
  } finally {
    engine.free(mixL);
    engine.free(mixR);
    for (const [l, r] of groupBufs.values()) {
      engine.free(l);
      engine.free(r);
    }
    own?.dispose();
  }
}
