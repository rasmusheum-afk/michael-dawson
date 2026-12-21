// Rendering the project's mix (draft pp. 23–24): resolve each channel into pieces, render the
// pieces with the engine, then add each channel with its gain and pan. Mute and solo are applied
// here. The engine does every multiply; this file only decides what goes where, in a fixed order.
import { automatedAt, hasParamLanes, paramPieces } from "./params.ts";
import type { Engine, EngineBuffer } from "@md/engine-wasm";
import { heardPans, MASTER_ID, masterOf, gainToDb, activePoints, turnPath, formatOf, panPlusMixOf, type OutFormat, type Samples, type SendSolution, type LanePoint, barOfBeat, beatAt, beatTime, effectsOf, fxAutoGain, fxGroupOf, fxSetOf, fxSourceId, fxTrimDb, resolveTrack, type Clip, type Project, type Track } from "@md/project";
import { LiveChains, type HeardFormat, type Rendering } from "./chains.ts";
import { binauralParams, binauralPath, type BinauralAudio } from "./binaural.ts";
import type { HeardGains } from "./formatgains.ts";
import { addPanned } from "./panner.ts";
import { panStatsAdd, type PanChannelAcc } from "./panstats.ts";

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
export function fxMatchGain(engine: Engine, project: Project, clip: Clip, sources: ReadonlyMap<string, SourceAudio>): number {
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

/** The gain a processed clip plays at: auto-gain's, and on top of it the Output trim of each
 *  Spectral Attenuator it runs after the High-End Tamer artifact (the artifact's "Applied to
 *  Processed when you listen, on top of Match level"). */
export function fxGain(engine: Engine, project: Project, clip: Clip, sources: ReadonlyMap<string, SourceAudio>): number {
  const trim = fxTrimDb(project, clip);
  return fxMatchGain(engine, project, clip, sources) * (trim === 0 ? 1 : engine.dbToGain(trim));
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
    if (!c || effectsOf(project, c).length === 0) continue;
    // A set's members on this channel run its effects wholesale: the leader's render holds them
    // all, so the others are silent once it is ready (and play as they are until then).
    const group = fxGroupOf(project, track, id);
    if (group && group.leader !== id) {
      const lead = sources.get(fxSourceId(group.leader));
      if (lead && lead.channels.length > 0) processed.add(id);
      continue;
    }
    const fx = sources.get(fxSourceId(id));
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
    // Solo through groups (owner's list for version 8): a soloed channel plays through its group's
    // chain even when the group is muted, as solo wins over mute.
    if (!throughMutedGroups && t.out !== undefined && muted.has(t.out) && !t.solo) return false;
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
  /** While a switch of format fades: what each format fading out played in place of its sum in
   *  its last block heard (its master render, or null for none: the sum without the master). */
  readonly masters?: ReadonlyMap<OutFormat, { readonly l: Float32Array; readonly r: Float32Array } | null>;
  /** Stop before the master: no master render and no master fader (what the master chain reads). */
  readonly premaster?: boolean;
  /** While the format heard takes up a new master render (or none) as playback goes on, as the
   *  owner's Master EQ artifact swaps a new render in: what it played before (its render, or null
   *  for the sum without the master) and the project sample the switch began at. It fades over
   *  the switch length. Playback only. */
  readonly masterWas?: { readonly audio: { readonly l: Float32Array; readonly r: Float32Array } | null; readonly since: number };
  /** The Master EQ window's audition (playback only): the format heard plays `wet` × what its
   *  master plays plus `dry` × the mix before the master, gliding from `was` over the switch
   *  length when either changes. Original is 0 and 1; only what the master changes is 1/k and −1,
   *  k being the gain the render added after the EQ (Match loudness and Output). */
  readonly audition?: { readonly wet: number; readonly dry: number; readonly was?: { readonly wet: number; readonly dry: number; readonly since: number } };
  /** What each format last played with besides its master (the audition's weights): a format
   *  fading out of a switch keeps them, as it keeps its render (`masters`). */
  readonly auditions?: ReadonlyMap<OutFormat, { readonly wet: number; readonly dry: number }>;
  /** Filled with what each Keep-level channel's fold keeps and loses over this block (PAN+), by
   *  channel id, added to what is there: summed over the song, they give Keep level's lift. */
  readonly foldEnergy?: Map<string, [number, number]>;
  /** PAN+'s window: each channel's figures gathered over the stretch rendered (its Stereo
   *  panner's output and its own audio, before the fader). */
  readonly panStats?: Map<string, PanChannelAcc>;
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

/** Render the stereo mix over [from, from + length). Parameter lanes (version 8) move the live
 *  modules at each step of `PARAM_STEP` samples on the time line: the range is rendered a step at
 *  a time through the same chains, so a whole render and playback in blocks hear the same. */
export function renderMix(engine: Engine, given: Project, sources: ReadonlyMap<string, SourceAudio>, from: number, length: number, options: MixOptions = {}): { l: Float32Array<ArrayBuffer>; r: Float32Array<ArrayBuffer> } {
  if (!hasParamLanes(given) || length === 0) return renderMixOnce(engine, given, sources, from, length, options);
  const own = options.chains ? null : new LiveChains(engine, given.rate);
  const opts = { ...options, chains: options.chains ?? own! };
  try {
    const l = new Float32Array(length);
    const r = new Float32Array(length);
    for (const piece of paramPieces(from, length)) {
      const out = renderMixOnce(engine, automatedAt(given, piece.from), sources, piece.from, piece.length, opts);
      l.set(out.l, piece.from - from);
      r.set(out.r, piece.from - from);
    }
    return { l, r };
  } finally {
    own?.dispose();
  }
}

function renderMixOnce(engine: Engine, given: Project, sources: ReadonlyMap<string, SourceAudio>, from: number, length: number, options: MixOptions = {}): { l: Float32Array<ArrayBuffer>; r: Float32Array<ArrayBuffer> } {
  // A panned group bus places its channels (owner's list, 2026-12-19).
  const project = heardPans(given);
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(length) || from < 0 || length < 0) {
    throw new RangeError(`The range must be whole samples from zero, got ${from} + ${length}.`);
  }
  const own = options.chains ? null : new LiveChains(engine, project.rate);
  const chains = options.chains ?? own!;
  const comp = options.compensation;
  chains.sync(project, comp ? new Map([...comp].map(([id, x]) => [id, { gains: x.gainsDb, offset: x.offsetDb }])) : undefined);
  const mixL = engine.alloc(length);
  const mixR = engine.alloc(length);
  const format = formatOf(project);
  // PAN+ after the owner's artifact: its gains measured over the song (Keep level, Match
  // loudness), gliding in over 20 ms when a new measure arrives while playing, and its settings
  // for the mix.
  const fade = engine.switchLength(project.rate);
  const mixSet = panPlusMixOf(project);
  // The formats heard: the project's alone, except while a switch of format fades (a tab, Hold
  // for mono). The owner's artifact plays its three bounces at once and switches between them by
  // gain, so in such a block each format heard is mixed on its own buses and the mixes are summed,
  // each weighted by its fade. One format heard whole mixes straight into the mix, as always.
  // What the format heard is heard with: Keep level's lift for each channel that has it on, Match
  // loudness when on and measured for this format, and the Stereo bounce's width. A change of any
  // (a new measure, Match or Keep level turned on or off, a Width drag) glides in over the switch
  // length, as a step would click.
  const measured = chains.formats;
  const keep = new Map<string, number>();
  for (const t of [...project.tracks, ...project.auxes, ...(project.groups ?? [])]) if (t.panPlus?.keep) keep.set(t.id, measured.keep.get(t.id) ?? 1);
  const heardWith: HeardGains = { keep, matchDb: format !== "stereo" && mixSet.match && measured.format === format ? measured.matchDb : 0, width: format === "stereo" ? mixSet.width : 1 };
  const formats = chains.formatsHeard(format, heardWith, from, length, fade);
  const settled = formats.length === 1 && formats[0]!.full;
  const owned: EngineBuffer[] = [];
  const bufPair = (): [EngineBuffer, EngineBuffer] => {
    const pair: [EngineBuffer, EngineBuffer] = [engine.alloc(length), engine.alloc(length)];
    owned.push(...pair);
    return pair;
  };
  const mixes = new Map<OutFormat, [EngineBuffer, EngineBuffer]>(settled ? [[format, [mixL, mixR]]] : formats.map((h) => [h.format, bufPair()]));
  const mixOf = (f: OutFormat) => mixes.get(f)!;
  const heardIn = settled ? [format] : formats.map((h) => h.format);
  // Each group bus sums its channels here (per format heard), then runs its chain and fader into
  // the mix. Holding D (only what a ride removed) leaves the groups out, as it does the auxes and
  // the master.
  const groups = options.rideRemoved !== undefined ? [] : (project.groups ?? []);
  const groupBufs = new Map<string, Map<OutFormat, [EngineBuffer, EngineBuffer]>>();
  for (const g of groups) groupBufs.set(g.id, new Map(heardIn.map((f) => [f, bufPair()])));
  const busOf = (t: Track, f: OutFormat): [EngineBuffer, EngineBuffer] => (t.out !== undefined ? groupBufs.get(t.out)?.get(f) : undefined) ?? mixOf(f);
  /** Add a format's part, weighted by its fade, into (dl, dr): the one heard rises from weight
   *  `from` to whole, any other falls from `from` to nothing (faded in place). */
  let zeros: EngineBuffer | null = null;
  const addWeighted = (dl: EngineBuffer, dr: EngineBuffer, h: HeardFormat, l: EngineBuffer, r: EngineBuffer) => {
    if (h.full) return engine.addChannel(dl, dr, l, r, 1, 0, true);
    if (!h.up) {
      zeros ??= bufPair()[0];
      engine.switchFade(l, zeros, from, h.at, project.rate);
      engine.switchFade(r, zeros, from, h.at, project.rate);
      return engine.addChannel(dl, dr, l, r, h.from, 0, true);
    }
    if (h.from > 0) engine.addChannel(dl, dr, l, r, h.from, 0, true);
    const [wl, wr] = bufPair();
    engine.switchFade(wl, l, from, h.at, project.rate);
    engine.switchFade(wr, r, from, h.at, project.rate);
    engine.addChannel(dl, dr, wl, wr, 1 - h.from, 0, true);
  };
  // What each format is heard with: its own gains and, while a change of its own glides in, the
  // ones before (chains.formatsHeard).
  const sideOf = (f: OutFormat): HeardFormat => formats.find((h) => h.format === f)!;
  const keepOf = (g: HeardGains, strip: Track) => g.keep.get(strip.id) ?? 1;
  const bounceOf = (f: OutFormat): "mono" | "stereo" => (f === "mono" ? "mono" : "stereo");
  // Each strip through its panner (a PAN+ channel through the artifact's: in Mono its fold,
  // otherwise its Stereo panner) in format `f`; a pan lane, when one plays, takes the pan's place.
  const add = (ml: EngineBuffer, mr: EngineBuffer, l: EngineBuffer, r: EngineBuffer, gain: number, strip: Track, stereo: boolean, bounce: "mono" | "stereo", f: OutFormat) => {
    const side = sideOf(f);
    const k1 = keepOf(side.gains, strip);
    const k0 = side.before ? keepOf(side.before, strip) : k1;
    if (bounce === "mono" && stereo && k0 !== k1) {
      // A new Keep level fades in, as a binaural switch does.
      const bufs = [engine.alloc(length), engine.alloc(length), engine.alloc(length), engine.alloc(length)] as const;
      try {
        addPanned(engine, project, strip, bufs[0], bufs[1], l, r, gain, stereo, from, bounce, k0);
        addPanned(engine, project, strip, bufs[2], bufs[3], l, r, gain, stereo, from, bounce, k1);
        engine.switchFade(bufs[0], bufs[2], from, side.since, project.rate);
        engine.switchFade(bufs[1], bufs[3], from, side.since, project.rate);
        engine.addChannel(ml, mr, bufs[0], bufs[1], 1, 0, true);
      } finally {
        for (const b of bufs) engine.free(b);
      }
      return;
    }
    addPanned(engine, project, strip, ml, mr, l, r, gain, stereo, from, bounce, k1);
  };
  try {
    const heard = new Set(audible(project).map((t) => t.id));
    // A channel a muted group silences still feeds that group's chain, unheard.
    const feeds = new Set(audible(project, true).map((t) => t.id));
    for (const track of project.tracks) {
      // Every strip's chain runs, heard or not, so unmuting never brings back stale state.
      if (!feeds.has(track.id) && track.modules.length === 0) continue;
      const t = renderChannel(engine, project, track, sources, chains, from, length);
      try {
        if (!feeds.has(track.id)) continue;
        // Unheard here means only its muted group silences it: it goes into the group, unmetered.
        const metered = heard.has(track.id) ? options.peaks : undefined;
        // How the channel is panned: as its audio is (a reverb on a mono clip makes it stereo).
        const ps = t.stereo;
        // Keep level's measure reads the fold of what leaves the chain, before the fader.
        if (options.foldEnergy && track.panPlus?.keep && ps) {
          const [et, ea] = engine.foldEnergy(t.l, t.r, track.panPlus.fold);
          const was = options.foldEnergy.get(track.id) ?? [0, 0];
          options.foldEnergy.set(track.id, [was[0] + et, was[1] + ea]);
        }
        if (options.panStats) panStatsAdd(engine, project, track, t, from, length, options.panStats);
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
            for (const f of heardIn) {
              const [bl, br] = busOf(track, f);
              add(bl, br, t.l, t.r, gain, track, ps, bounceOf(f), f);
              add(bl, br, rl, rr, -gain, track, ps, bounceOf(f), f);
            }
          } finally {
            engine.free(rl);
            if (t.stereo) engine.free(rr);
          }
          continue;
        }
        // The ride joins the fader once, for every format: in Binaural for the stand-in and the
        // parts in the head alike (the render has its own copy below).
        if (ride?.length) engine.gainLane(t.l, t.stereo ? t.r : null, from, ride);
        for (const f of heardIn) {
          const [busL, busR] = busOf(track, f);
          const meter = f === format ? metered : undefined;
          if (f !== "binaural") {
            add(busL, busR, t.l, t.r, gain, track, ps, bounceOf(f), f);
            if (meter) {
              const pl = peakOf(engine, t.l, gain);
              meter.set(track.id, [pl, t.stereo ? peakOf(engine, t.r, gain) : pl]);
            }
            continue;
          }
          const b = options.binaural?.get(track.id);
          const now = b && b.l.length > 0 ? b : null;
          // PAN+'s Binaural amount: a mono channel's pan in the head against its render, a stereo
          // channel's blend of its fold, its stereo and its render, at one power. An older channel
          // is its render alone.
          const w = track.panPlus ? engine.binauralWeights(ps, track.panPlus.t, track.panPlus.blend) : { fold: 0, stereo: 0, render: 1 };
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
                engine.addChannel(ol, or, bl, br, gain * w.render, 0, true);
              } finally {
                engine.free(bl);
                engine.free(br);
              }
              return;
            }
            // The stand-in: the time and level differences between the ears with head shadow
            // (design chat p. 80), following the path sample by sample; a stereo channel as two
            // virtual speakers, its spread apart, as its render places it.
            const path = binauralPath(engine, project, track);
            if (t.stereo) {
              const spread = binauralParams(project, track).spread;
              engine.standinAdd(chains.standin(track.id, from, length), ol, or, t.l, gain * w.render, from, turnPath(path, -spread / 2));
              engine.standinAdd(chains.standin(track.id, from, length, 1), ol, or, t.r, gain * w.render, from, turnPath(path, spread / 2));
            } else {
              engine.standinAdd(chains.standin(track.id, from, length), ol, or, t.l, gain * w.render, from, path);
            }
          };
          if (now === null && w.render > 0) options.standins?.add(track.id);
          // A switch (the stand-in to the render, or one render to the next) fades over 20 ms
          // (owner's notes, 2026-12-10: "glitchy").
          const sw = chains.binauralSwitch(track.id, from, length, now, engine.switchLength(project.rate));
          const ol = engine.alloc(length);
          const or = engine.alloc(length);
          const xl = sw ? engine.alloc(length) : null;
          const xr = sw ? engine.alloc(length) : null;
          try {
            let [hl, hr] = [ol, or];
            if (w.render > 0) {
              play(now, ol, or);
              if (sw && xl && xr) {
                play(sw.prev, xl, xr);
                engine.switchFade(xl, ol, from, sw.at, project.rate);
                engine.switchFade(xr, or, from, sw.at, project.rate);
                [hl, hr] = [xl, xr];
              }
            }
            // What stays in the head: a channel's Stereo panner and a stereo channel's fold,
            // which reaches both ears.
            if (track.panPlus) {
              if (w.stereo > 0) add(hl, hr, t.l, t.r, gain * w.stereo, track, ps, "stereo", f);
              if (w.fold > 0 && ps) add(hl, hr, t.l, t.r, gain * w.fold, track, true, "mono", f);
            }
            engine.addChannel(busL, busR, hl, hr, 1, 0, true);
            if (meter) meter.set(track.id, [peakOf(engine, hl, 1), peakOf(engine, hr, 1)]);
          } finally {
            engine.free(ol);
            engine.free(or);
            if (xl) engine.free(xl);
            if (xr) engine.free(xr);
          }
        }
      } finally {
        freeTrack(engine, t);
      }
    }
    // Group buses, in Desk order: their chain (live modules), their fader and lane, their pan. A
    // muted group's chain runs too, on what its channels send it; only its output is left out.
    // In Binaural the channels are already placed around the head, so a group adds no pan. While
    // a switch of format fades, the chain runs once, on its formats' buses weighted by their fades.
    for (const g of groups) {
      const per = groupBufs.get(g.id)!;
      let [gl, gr] = per.get(heardIn[0]!)!;
      if (!settled) {
        [gl, gr] = bufPair();
        for (const h of formats) addWeighted(gl, gr, h, ...per.get(h.format)!);
      }
      chains.process(g.id, gl, gr);
      // A muted group still carries a channel soloed inside it (solo through groups, version 8).
      if (g.mute && !project.tracks.some((t) => t.solo && t.out === g.id)) continue;
      const lane = activePoints(g);
      const gain = lane.length ? 1 : g.gain;
      if (lane.length) engine.gainLane(gl, gr, from, lane);
      for (const f of heardIn) {
        const [ml, mr] = mixOf(f);
        if (f === "binaural") engine.addChannel(ml, mr, gl, gr, gain, 0, true);
        else add(ml, mr, gl, gr, gain, g, true, bounceOf(f), f);
      }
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
        for (const f of heardIn) add(...mixOf(f), l, r, gain, aux, true, bounceOf(f), f);
        if (options.peaks) options.peaks.set(aux.id, [peakOf(engine, l, gain), peakOf(engine, r, gain)]);
      } finally {
        engine.free(l);
        engine.free(r);
      }
    }
    // Each format's mix to the master: PAN+'s width on the Stereo bounce (its side scaled, the
    // artifact's stereo bus); in Mono both sides become their mean, before the master, so each
    // bounce is mastered on its own (p. 76; a PAN+ channel is already the same on both); then
    // Match loudness, and the format's master render in place of the sum.
    for (const f of heardIn) {
      const [ml, mr] = mixOf(f);
      const side = sideOf(f);
      // The width (Stereo's own; 1 in the others): a new width glides in, as a new Keep level does.
      const w1 = side.gains.width;
      const w0 = side.before ? side.before.width : w1;
      if (w0 !== w1) {
        const [nl, nr] = bufPair();
        engine.addChannel(nl, nr, ml, mr, 1, 0, true);
        engine.width(ml, mr, w0);
        engine.width(nl, nr, w1);
        engine.switchFade(ml, nl, from, side.since, project.rate);
        engine.switchFade(mr, nr, from, side.since, project.rate);
      } else if (w1 !== 1) engine.width(ml, mr, w1);
      if (f === "mono") engine.monoFold(ml, mr);
      // Match loudness: Mono and Binaural as loud as Stereo, by the gain measured over the song. A
      // change (a new measure, Match turned on or off) glides in over 20 ms, and goes on gliding
      // while the format falls or comes back; a format first heard starts at its own, as its fade
      // brings it in.
      if (options.rideRemoved === undefined) {
        const m1 = side.gains.matchDb;
        const m0 = side.before ? side.before.matchDb : m1;
        if (m0 !== m1) engine.gainLane(ml, mr, from, [{ at: side.since as Samples, db: m0 }, { at: (side.since + fade) as Samples, db: m1 }]);
        else if (m1 !== 0) engine.gainLane(ml, mr, from, [{ at: 0 as Samples, db: m1 }]);
      }
      if (!options.premaster && options.rideRemoved === undefined) {
        const m = f === format ? options.master : (options.masters?.get(f) ?? undefined);
        const sw = f === format ? options.masterWas : undefined;
        const au: MixOptions["audition"] = f === format ? options.audition : options.auditions?.get(f);
        if (!sw && !au) {
          if (m) {
            const zero = new Float32Array(length);
            const end = from + length < m.l.length ? from + length : m.l.length;
            engine.write(ml, zero);
            engine.write(mr, zero);
            if (from < m.l.length) {
              engine.write(ml, m.l.subarray(from, end));
              engine.write(mr, m.r.subarray(from, end));
            }
          }
        } else {
          // The mix before the master, kept for the switch and the audition.
          const [dl, dr] = bufPair();
          engine.addChannel(dl, dr, ml, mr, 1, 0, true);
          const put = (src: { readonly l: Float32Array; readonly r: Float32Array } | null | undefined, l: EngineBuffer, r: EngineBuffer) => {
            if (!src) engine.addChannel(l, r, dl, dr, 1, 0, true);
            else if (from < src.l.length) {
              const end = from + length < src.l.length ? from + length : src.l.length;
              engine.write(l, src.l.subarray(from, end));
              engine.write(r, src.r.subarray(from, end));
            }
          };
          // What the master plays: its render, or the sum without it; a switch fades from what
          // it played before.
          let [hl, hr] = bufPair();
          put(m, hl, hr);
          if (sw) {
            const [ol, or] = bufPair();
            put(sw.audio, ol, or);
            engine.switchFade(ol, hl, from, sw.since, project.rate);
            engine.switchFade(or, hr, from, sw.since, project.rate);
            hl = ol;
            hr = or;
          }
          const zero = new Float32Array(length);
          engine.write(ml, zero);
          engine.write(mr, zero);
          if (!au) engine.addChannel(ml, mr, hl, hr, 1, 0, true);
          else {
            engine.addChannel(ml, mr, hl, hr, au.wet, 0, true);
            engine.addChannel(ml, mr, dl, dr, au.dry, 0, true);
            if (au.was) {
              const [pl, pr] = bufPair();
              engine.addChannel(pl, pr, hl, hr, au.was.wet, 0, true);
              engine.addChannel(pl, pr, dl, dr, au.was.dry, 0, true);
              engine.switchFade(pl, ml, from, au.was.since, project.rate);
              engine.switchFade(pr, mr, from, au.was.since, project.rate);
              engine.write(ml, zero);
              engine.write(mr, zero);
              engine.addChannel(ml, mr, pl, pr, 1, 0, true);
            }
          }
        }
      }
    }
    if (!settled) for (const h of formats) addWeighted(mixL, mixR, h, ...mixOf(h.format));
    if (!options.premaster && options.rideRemoved === undefined) {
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
    for (const b of owned) engine.free(b);
    own?.dispose();
  }
}
