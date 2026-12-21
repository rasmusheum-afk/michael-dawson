// The clip layer (build prompt §13; docs/spec/systems/recording-clips-notes.md): a clip with
// effects, its own or a set's, runs them before the channel chain. Its input is the clip as the
// channel resolves it (gain and fades, crossfades with its neighbours included), rendered alone;
// the result, with any reverb tail after it, is the clip's cache. Playback adds the cache where
// the clip's audio starts instead of the clip's pieces. The cache is keyed by what the render
// reads, relative to where the clip starts, so moving a clip keeps it.
import { CHORUS_BEAT_HOP, SPECTRAL_ROWS, type BloomLoomParams, type BloomLoomStats, type BloomStats, type ChorusQuadParams, type ChorusQuadStats, type ChorusStats, type SpectralStats, type SpectralParams, type DelayParams, type Engine, type EngineBuffer, type NoiseStats, type PitchStats, type GuideNote } from "@md/engine-wasm";

/** What a clip's rendered modules report to their windows. */
export type ClipStats = NoiseClipStats | PitchStats | BloomStats | BloomLoomClipStats | ChorusStats | ChorusQuadClipStats | ReverbQuadClipStats | SpectralStats;

/** What the Reverb after the owner's Quad Reverb artifact reports to its window from a clip's
 *  render: what it draws, and the reverb alone at its level (stereo, tail included): what "Reverb
 *  only" (D) plays. */
export interface ReverbQuadClipStats extends ReverbLook {
  readonly kind: "reverb-quad";
  /** The clip's samples and the render's, its tail included. */
  readonly length: number;
  readonly total: number;
  readonly wet: readonly [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];
}

/** What the Chorus after the owner's Quad Chorus artifact reports to its window: the engine's
 *  report, and what the Chorus adds (stereo, tail included): what "Chorus only" (D) plays. */
export interface ChorusQuadClipStats extends ChorusQuadStats {
  /** The clip's samples and the render's, its tail included. */
  readonly length: number;
  readonly total: number;
  readonly wet: readonly [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];
}

/** What Bloom after the owner's Loom B artifact reports to its window: the engine's count, the
 *  artifact's waveform lane (the clip's first channel and the resonance at its gain, lowest and
 *  highest sample per column over the clip) and the resonance itself at its gain, ring included:
 *  what "Resonance only" plays. */
export interface BloomLoomClipStats extends BloomLoomStats {
  /** The clip's samples (the lanes' span) and the render's, its ring included. */
  readonly length: number;
  readonly total: number;
  /** Samples per column of the waveform lane. */
  readonly hop: number;
  readonly inLo: Float32Array<ArrayBuffer>;
  readonly inHi: Float32Array<ArrayBuffer>;
  readonly wetLo: Float32Array<ArrayBuffer>;
  readonly wetHi: Float32Array<ArrayBuffer>;
  readonly wet: Float32Array<ArrayBuffer>;
}

/** Columns the waveform lane keeps at most: the window draws them at its own width. */
export const BLOOM_LOOM_COLUMNS = 4_096;

/** Lowest and highest sample of each `hop` samples of `x` over its first `n`. */
function columns(x: Float32Array, n: number, hop: number): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const cols = Math.ceil(n / hop);
  const lo = new Float32Array(cols);
  const hi = new Float32Array(cols);
  for (let c = 0; c < cols; c++) {
    let mn = 0;
    let mx = 0;
    for (let i = c * hop, e = Math.min(n, (c + 1) * hop); i < e; i++) {
      const v = x[i]!;
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    lo[c] = mn;
    hi[c] = mx;
  }
  return [lo, hi];
}

/** Bloom's Loom B settings as the engine takes them. */
export function bloomLoomParams(l: BloomLoom): BloomLoomParams {
  return { harmonics: l.harmonics, bias: l.bias, q: l.q, decay: l.decay, dampers: l.dampers, wet: l.wet, gainDb: l.gainDb, strings: l.strings, lanes: l.lanes };
}

/** What the Noise editor reports to its window from a clip's render (after the owner's
 *  Spectrogram Noise Editor artifact): the engine's measures and model rows, the artifact's three
 *  pictures of the render (the input, the output and what was taken out, over the render's
 *  buffer) and how long it took (display only). */
export interface NoiseClipStats extends NoiseStats {
  readonly pics: NoisePics | null;
  /** Why the pictures are missing when the render itself stood (their memory could not be had). */
  readonly picsWhy?: string;
  readonly ms?: number;
}

/** The Noise editor's pictures: `cols × rows` bytes each, row 0 the lowest on a log axis from
 *  `fmin` to `fmax`, over `length` samples of the render's buffer. */
export interface NoisePics {
  readonly cols: number;
  readonly rows: number;
  readonly fmin: number;
  readonly fmax: number;
  readonly length: number;
  readonly x: Uint8Array<ArrayBuffer>;
  readonly y: Uint8Array<ArrayBuffer>;
  readonly r: Uint8Array<ArrayBuffer>;
}

/** The Noise editor's display rows (pitch up), its model's too: the artifact's 360 and a third
 *  more, so a zoomed pitch view keeps its detail. */
export const NOISE_ROWS = 480;
export const NOISE_FMIN = 20;
/** The artifact's top, 22 kHz, or the rate's Nyquist frequency when that is lower. */
export const noiseFmax = (rate: number): number => Math.min(22_000, rate / 2);
/** Columns of the Noise editor's pictures: the artifact's 1200, and one every 21 ms (a quarter
 *  of the display window) for a clip longer than 25 s, up to 4800. */
export function noiseCols(length: number, rate: number): number {
  return Math.min(4800, Math.max(1200, Math.round((length / rate) * 48)));
}

/** The Noise editor over `input`, into `output`: its measures, model rows and pictures. */
function noiseRun(engine: Engine, rate: number, input: readonly EngineBuffer[], areas: readonly { noise: boolean; from: number; to: number; low: number; high: number }[], m: NoiseModule, output: readonly EngineBuffer[], part: { from: number; length: number }, look: boolean, clock?: () => number): NoiseClipStats {
  const t0 = clock?.() ?? 0;
  const fmax = noiseFmax(rate);
  // The model rows and the pictures are for the window, so only made when its stats are kept.
  const st = engine.noiseRender(input, rate, areas, m, output, look ? { rows: NOISE_ROWS, fmin: NOISE_FMIN, fmax } : undefined);
  // The pictures are of this clip's part of the buffer (a set's render reads its noise samples
  // ahead of it). They are display only: when their memory cannot be had the render still stands
  // and the window says the pictures are missing.
  const cut = (b: EngineBuffer): EngineBuffer => ({ ptr: b.ptr + part.from * 4, length: part.length });
  let pics: NoisePics | null = null;
  if (look && part.length >= 2) {
    const cols = noiseCols(part.length, rate);
    try {
      const got = engine.noisePictures(input.map(cut), output.map(cut), rate, cols, NOISE_ROWS, NOISE_FMIN, fmax);
      pics = { cols, rows: NOISE_ROWS, fmin: NOISE_FMIN, fmax, length: part.length, ...got };
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
      return { ...st, pics: null, picsWhy: e.message, ...(clock ? { ms: clock() - t0 } : {}) };
    }
  }
  return { ...st, pics, ...(clock ? { ms: clock() - t0 } : {}) };
}

/** Columns of the Spectral Attenuator's pictures kept for its window (time across): the High-End
 *  Tamer artifact's 800. */
export const SPECTRAL_COLS = 800;
export { SPECTRAL_ROWS };
import { followSchedule, gainCurveLane, fxGroupOf, type BloomLoom, melodiesOf, type PitchModule, type NoiseModule, type ChorusModule, type ChorusQuad, type ClipSet, chorusNote, gridBpm, tempoAt, measureDetector, measureWindowMs, beatAt, chordSpans, chordsIn, effectsOf, fxSourceId, projectLength, resolveTrack, type Clip, type Module, type Piece, type Project, type ReverbModule, type SpectralModule, type DelayModule, type DelayTime, type Track, spectralThresholdDb, DELAY_MAX_MS, beatTime } from "@md/project";
import { stereoByAudio, type SourceAudio } from "./mix.ts";
import { renderQuadReverbWet, renderReverb, reverbLook, reverbTail, type ReverbLook } from "./reverb.ts";

/** The earliest start and latest end of a run of pieces, in a fixed order. */
function bounds(pieces: readonly Piece[]): { from: number; end: number } {
  let from = pieces[0]!.start;
  let end = pieces[0]!.start + pieces[0]!.length;
  for (const x of pieces) {
    if (x.start < from) from = x.start;
    if (x.start + x.length > end) end = x.start + x.length;
  }
  return { from, end };
}

/** Where the project's sound ends: its last clip, or a processed clip's tail after it. */
export function fxEnd(p: Project, sources: ReadonlyMap<string, SourceAudio>): number {
  let end = projectLength(p);
  for (const t of p.tracks) {
    const pieces = resolveTrack(t, p.rate, p.pool);
    for (const c of t.clips) {
      const fx = sources.get(fxSourceId(c.id));
      if (!fx || fx.channels.length === 0 || effectsOf(p, c).length === 0) continue;
      const mine = pieces.filter((x) => x.clip === c.id);
      if (mine.length === 0) continue;
      const e = bounds(mine).from + fx.channels[0]!.length;
      if (e > end) end = e;
    }
  }
  return end;
}

/** The pieces a clip resolves into on its channel. */
export function clipPieces(p: Project, track: Track, clipId: string): Piece[] {
  return resolveTrack(track, p.rate, p.pool).filter((x) => x.clip === clipId);
}

/** The pieces a processed clip's render reads: its own, or for the leader of a set's members on
 *  one channel all of theirs (`fxGroupOf`: the set's effects run wholesale), and none for the
 *  other members, whose audio is in the leader's render. */
export function fxPieces(p: Project, track: Track, clipId: string): Piece[] {
  const g = fxGroupOf(p, track, clipId);
  if (!g) return clipPieces(p, track, clipId);
  if (g.leader !== clipId) return [];
  const ids = new Set(g.ids);
  return resolveTrack(track, p.rate, p.pool).filter((x) => ids.has(x.clip));
}

/** The set whose effects hold this module, if any: its Noise editor works in timeline samples
 *  over the whole set (owner's notes, 2026-12-09). */
export function setOfModule(p: Project, moduleId: string): ClipSet | null {
  return p.sets.find((s) => s.effects.some((m) => m.id === moduleId)) ?? null;
}

/** Follow chords' schedule for a buffer of `n` samples starting at timeline sample `from`, on
 *  Bloom's lanes' axis (where the buffer's first sample is `origin`). */
export function bloomFollow(p: Project, from: number, n: number, origin: number): { at: number; strings: string }[] {
  return followSchedule(chordsIn(p, from, from + n), from, from + n).map((e) => ({ at: origin + (e.at - from), strings: e.strings }));
}

/** Where the lanes of Bloom after the owner's Loom B artifact start, for a buffer that starts at
 *  timeline sample `from`. A clip's own Bloom reads its lanes in the clip's source samples, so they
 *  stay with the audio when the clip is trimmed or moved; a set's Bloom reads them in timeline
 *  samples over the whole set, as the set's Noise editor does. */
export function bloomLaneOrigin(p: Project, clip: Clip, moduleId: string, from: number): number {
  return setOfModule(p, moduleId) ? from : clip.sourceStart + (from - clip.start);
}

/** The timeline span a set's clips cover, and their pieces. */
export function setPieces(p: Project, set: ClipSet): { from: number; to: number; pieces: Piece[] } | null {
  const pieces: Piece[] = [];
  for (const t of p.tracks) for (const c of t.clips) if (set.ids.includes(c.id)) pieces.push(...clipPieces(p, t, c.id));
  if (pieces.length === 0) return null;
  const { from, end } = bounds(pieces);
  return { from, to: end, pieces };
}

/** A set's audio as it plays, summed on the timeline over [from, from + n): one or two channels. */
export function setAudio(engine: Engine, p: Project, set: ClipSet, sources: ReadonlyMap<string, SourceAudio>, from: number, n: number, mono = false): EngineBuffer[] {
  const sp = setPieces(p, set);
  const stereo = !mono && !!sp && sp.pieces.some((x) => (sources.get(x.source)?.channels.length ?? 1) > 1);
  const out = [engine.alloc(n), ...(stereo ? [engine.alloc(n)] : [])];
  for (const x of sp?.pieces ?? []) {
    const src = sources.get(x.source);
    if (!src || src.channels.length === 0) continue;
    const args = { sourceStart: x.sourceStart, start: x.start, length: x.length, gain: x.gain, fadeIn: x.fadeIn, fadeOut: x.fadeOut, rootFadeIn: x.fadeInShape === "root" };
    // Mono out of a stereo recording: the sum of its two channels at half gain, left then right.
    if (mono && src.channels.length > 1) for (const ch of src.channels.slice(0, 2)) engine.addPiece(out[0]!, from, ch, { ...args, gain: x.gain * 0.5 });
    else out.forEach((b, i) => engine.addPiece(b, from, src.channels[i] ?? src.channels[0]!, args));
  }
  return out;
}

/** The span the Chorus's lanes and speed changes run along, 0 to 1: the clip from its first
 *  piece (`from`, `n` samples), or a set's clips from the first start to the last end. */
export function chorusSpan(p: Project, moduleId: string, from: number, n: number): { from: number; length: number } {
  const set = setOfModule(p, moduleId);
  const sp = set ? setPieces(p, set) : null;
  return sp ? { from: sp.from, length: Math.max(1, sp.to - sp.from) } : { from, length: Math.max(1, n) };
}

/** The Chorus after the Quad Chorus artifact as the engine takes it, for a buffer starting at
 *  timeline sample `at` inside `span`: the Choir's take as its seed and, when its Chorus module is
 *  on and synced, the rate as the nearest tempo note at the tempo where the span starts. */
export function chorusQuadParams(q: ChorusQuad, p: Project, span: { from: number; length: number }, at: number): ChorusQuadParams {
  const syncBeats = q.chr.sync && q.pow[2] ? chorusNote(q.chr.rate, tempoAt(p, span.from)).beats : 0;
  return { ...q, cho: { ...q.cho, seed: q.cho.takes[q.cho.take] ?? q.cho.takes[0]! }, chr: { ...q.chr, syncBeats }, spanFrom: Math.max(0, at - span.from), spanLen: span.length };
}

/** Whether a Chorus reads the tempo map: its sweep is synced (and, after the artifact, on). */
function chorusSynced(m: ChorusModule): boolean {
  return m.quad ? m.quad.chr.sync && m.quad.pow[2] : m.sweep.syncBeats > 0;
}

/** Samples the clip's effects add after its audio (the reverbs' tails, one after another). A
 *  Reverb's Space made from a file reads it from `sources`. */
export function fxTail(engine: Engine, fx: readonly Module[], rate: number, p: Project, at: number, sources?: ReadonlyMap<string, SourceAudio>): number {
  let n = 0;
  for (const m of fx) {
    if (m.kind === "delay") n += engine.delayTail(rate, delayParams(m, p, at, rate));
    else if (m.kind === "reverb") n += reverbTail(engine, m, rate, sources);
    else if (m.kind === "bloom") n += m.loom ? engine.bloomLoomTail(bloomLoomParams(m.loom), rate) : engine.bloomTail(m.decayS, rate);
    else if (m.kind === "chorus") n += m.quad ? engine.chorusQuadTail(rate, chorusQuadParams(m.quad, p, { from: at, length: 1 }, at)) : engine.chorusTail(rate, m);
  }
  return n;
}

/** The tempo map's beat at every `CHORUS_BEAT_HOP` samples over [from, from + length], for a
 *  Chorus synced to it. */
export function chorusBeats(p: Project, from: number, length: number): number[] {
  const out: number[] = [];
  for (let i = 0; i <= Math.ceil(length / CHORUS_BEAT_HOP) + 1; i++) out.push(beatAt(p, from + i * CHORUS_BEAT_HOP));
  return out;
}

/** How far past a clip a Chorus can read the tempo map: its longest tail, 120 ms plus 0.9
 *  feedback ringing on a 53.6 ms delay (about 3.5 s), and before it Bloom's ring (up to 8 s), the
 *  only clip effect ahead of Chorus with a tail. */
const CHORUS_KEY_REACH_S = 4;
const BLOOM_RING_S = 8;

/** The tempo map's beats that a render over [from, to) reads, with one either side; null on the
 *  straight grid. */
function gridKey(p: Project, from: number, to: number): number[] | null {
  const b = p.grid.beats;
  if (!b) return null;
  let i = 0;
  while (i < b.length - 1 && b[i + 1]! < from) i++;
  let j = i;
  while (j < b.length - 1 && b[j]! < to) j++;
  return b.slice(Math.max(0, i - 1), j + 2);
}

/** The key of a processed clip's cache, or null when the clip runs no effects (or is not heard). */
export function clipFxKey(p: Project, track: Track, clip: Clip, engineVersion: number): string | null {
  const fx = effectsOf(p, clip);
  if (fx.length === 0) return null;
  const pieces = fxPieces(p, track, clip.id);
  if (pieces.length === 0) return null;
  const at = bounds(pieces).from;
  const fp = (id: string) => p.pool.find((s) => s.id === id)?.fingerprint ?? id;
  return JSON.stringify({
    v: engineVersion,
    rate: p.rate,
    pieces: pieces.map((x) => ({ s: fp(x.source), ss: x.sourceStart, at: x.start - at, n: x.length, g: x.gain, fi: x.fadeIn, fo: x.fadeOut, sh: x.fadeInShape })),
    // Pitch's colours (its grid and named stretches) only change how its window draws.
    // After the High-End Tamer artifact the Spectral Attenuator's trim is heard when the clip
    // plays, not rendered.
    fx: fx.map(({ id: _id, ...rest }) => (rest.kind === "spectral" && rest.tamer ? (({ trimDb: _t, ...r }) => r)(rest) : rest)),
    // How the channel plays a mono clip (auto-gain's measure of it as heard, owner's notes,
    // 2026-12-10): on both sides at full level on a stereo channel, at −3 dB each on a mono one.
    ns: stereoByAudio(p, track),
    // A set's Noise editor works in timeline samples and learns from the whole set: where this
    // clip sits and the set's pieces matter.
    ...(fx.some((m) => m.kind === "noise" && setOfModule(p, m.id)) ? { t0: at, sn: fx.flatMap((m) => { const s = m.kind === "noise" ? setOfModule(p, m.id) : null; const sp = s ? setPieces(p, s) : null; return sp ? [sp.pieces.map((x) => [fp(x.source), x.sourceStart, x.start, x.length, x.gain, x.fadeIn, x.fadeOut, x.fadeInShape])] : []; }) } : {}),
    // The Pitch guide reads the melody lane under the clip, relative to where the clip starts.
    // A set's clip gain points are timeline samples: where the clip sits matters. A clip's own
    // are samples of its recording, which the pieces already name.
    ...(fx.some((m) => m.kind === "gaincurve" && setOfModule(p, m.id)) ? { gt0: at } : {}),
    ...(fx.some((m) => m.kind === "pitch") ? { ml: fx.flatMap((m) => (m.kind === "pitch" ? [guideNotes(p, m, at, bounds(pieces).end - at)] : [])) } : {}),
    // Chorus runs its LFOs and rotors on timeline time: where the clip sits matters, and a synced
    // Chorus reads the tempo map over the clip and its tail.
    // On the straight grid its tempo and origin are what the beats come from; tempo nodes (K)
    // bend the map, so they are part of it, at their beat from beat 0.
    ...(fx.some((m) => m.kind === "chorus") ? { t0: at, ...(fx.some((m) => m.kind === "chorus" && chorusSynced(m)) ? { gb: gridKey(p, at, bounds(pieces).end + Math.round((CHORUS_KEY_REACH_S + (fx.some((m) => m.kind === "bloom") ? BLOOM_RING_S : 0)) * p.rate)) ?? [gridBpm(p), p.grid.origin ?? 0], ...(p.grid.nodes?.length ? { gn: p.grid.nodes.map((n) => [(p.grid.bar1 ?? 0) + n.pos, n.at]) } : {}) } : {}) } : {}),
    // After the Quad Chorus artifact its lanes run along the clip or the set (where this clip sits
    // in it matters), and a synced sweep takes its note from the tempo where that span starts.
    ...(fx.some((m) => m.kind === "chorus" && m.quad) ? { cq: fx.flatMap((m) => { if (m.kind !== "chorus" || !m.quad) return []; const sp = chorusSpan(p, m.id, at, bounds(pieces).end - at); const cp = chorusQuadParams(m.quad, p, sp, at); return [[cp.spanFrom, cp.spanLen, cp.chr.syncBeats]]; }) } : {}),
    // Delay's tempo notes are resolved at the clip's start: the samples each side waits.
    ...(fx.some((m) => m.kind === "delay") ? { dl: fx.flatMap((m) => (m.kind === "delay" ? [[delaySamples(m.left, p, at, p.rate), delaySamples(m.right, p, at, p.rate)]] : [])) } : {}),
    // Bloom from before Loom B reads the chords through its ring too: root, tones and extensions.
    ...(fx.some((m) => m.kind === "bloom" && !m.loom) ? { bl: chordsIn(p, at, bounds(pieces).end + fx.reduce((n, m) => n + (m.kind === "bloom" && !m.loom ? Math.round(m.decayS * p.rate) : 0), 0)).map((c) => [c.from - at, c.to - at, c.root, c.tones, c.extensions]) } : {}),
    // After Loom B it reads only its own settings and lanes, from where its lanes start.
    ...(fx.some((m) => m.kind === "bloom" && m.loom) ? { bo: fx.flatMap((m) => (m.kind === "bloom" && m.loom ? [bloomLaneOrigin(p, clip, m.id, at)] : [])) } : {}),
    // Following the chords, it reads the chord lane over the clip and its ring.
    ...(fx.some((m) => m.kind === "bloom" && m.loom?.follow) ? { bf: followSchedule(chordsIn(p, at, bounds(pieces).end + Math.round(BLOOM_RING_S * p.rate)), at, bounds(pieces).end + Math.round(BLOOM_RING_S * p.rate)).map((e) => [e.at - at, e.strings]) } : {}),
  });
}

/** Where a processed clip's cache sounds on the timeline: from its first piece, for its audio and
 *  its effects' tail. Null when the clip is not heard. */
export function clipFxSpan(engine: Engine, p: Project, track: Track, clip: Clip, sources?: ReadonlyMap<string, SourceAudio>): { from: number; length: number } | null {
  const pieces = fxPieces(p, track, clip.id);
  if (pieces.length === 0) return null;
  const { from, end } = bounds(pieces);
  return { from, length: end - from + fxTail(engine, effectsOf(p, clip), p.rate, p, from, sources) };
}

/** Render a processed clip: its pieces alone, then its effects in chain order. Returns one
 *  channel, or two when the clip is stereo or a reverb made it so. Null when it is not heard.
 *  `energy`, when given, receives the K-weighted power (ΣE) of the clip's own audio and of the
 *  result, each as the channel plays it, tail included: auto-gain (owner's notes, 2026-12-10)
 *  then holds the selection as loud as it was with one gain (`fxGain`). `clock`, when given,
 *  times the Spectral Attenuator and the Noise editor for their windows' Render time (display
 *  only: nothing rendered reads it). */
export function renderClipFx(engine: Engine, p: Project, track: Track, clip: Clip, sources: ReadonlyMap<string, SourceAudio>, stats?: Map<string, ClipStats>, energy?: { dry: number; wet: number }, clock?: () => number): Float32Array<ArrayBuffer>[] | null {
  const pieces = fxPieces(p, track, clip.id);
  const fx = effectsOf(p, clip);
  if (pieces.length === 0 || fx.length === 0) return null;
  const { from, end } = bounds(pieces);
  const n = end - from;
  const stereoIn = pieces.some((x) => (sources.get(x.source)?.channels.length ?? 1) > 1);
  let l: EngineBuffer = engine.alloc(n);
  let r: EngineBuffer | null = stereoIn ? engine.alloc(n) : null;
  const chain = engine.chainNew(p.rate);
  try {
    for (const x of pieces) {
      const src = sources.get(x.source);
      if (!src || src.channels.length === 0) continue;
      const args = { sourceStart: x.sourceStart, start: x.start, length: x.length, gain: x.gain, fadeIn: x.fadeIn, fadeOut: x.fadeOut, rootFadeIn: x.fadeInShape === "root" };
      engine.addPiece(l, from, src.channels[0]!, args);
      if (r) engine.addPiece(r, from, src.channels[1] ?? src.channels[0]!, args);
    }
    // The clip's own audio as heard, before any effect: one channel counts twice on a stereo
    // channel (both sides at full level) and once on a mono one (−3 dB each side).
    if (energy) energy.dry = engine.kEnergy(l, r, p.rate) * (!r && stereoByAudio(p, track) ? 2 : 1);
    // Runs of live modules go through a chain; a reverb renders the whole clip plus its tail.
    let slot = 0;
    const flush = () => {
      if (slot === 0) return;
      const lat = engine.chainLatency(chain);
      if (lat === 0) engine.chainProcess(chain, l, r);
      else {
        // Saturation's oversampling makes the chain late by `lat`: run L zeros past the end and
        // keep the output from `lat` on, so the clip stays on time and nothing is cut.
        const n = l.length;
        const xl = engine.alloc(n + lat);
        const xr = r ? engine.alloc(n + lat) : null;
        try {
          engine.write(xl, engine.read(l));
          if (xr && r) engine.write(xr, engine.read(r));
          engine.chainProcess(chain, xl, xr);
          engine.write(l, engine.read(xl).subarray(lat));
          if (xr && r) engine.write(r, engine.read(xr).subarray(lat));
        } finally {
          engine.free(xl);
          if (xr) engine.free(xr);
        }
      }
      engine.chainReset(chain);
      engine.chainTruncate(chain, 0);
      slot = 0;
    };
    for (const m of fx) {
      if (m.kind === "reverb" && stats && (m as ReverbModule).quadReverb) {
        // After the Quad Reverb artifact: its window's look and its reverb alone come with it.
        flush();
        const q = (m as ReverbModule).quadReverb!;
        const look = reverbLook(engine, q, l, r ?? l, p.rate, sources);
        const { out, wet } = renderQuadReverbWet(engine, q, l, r ?? l, p.rate, sources);
        try {
          stats.set(m.id, { kind: "reverb-quad", ...look, length: l.length, total: out[0].length, wet: [engine.read(wet[0]), engine.read(wet[1])] });
        } finally {
          engine.free(wet[0]);
          engine.free(wet[1]);
        }
        engine.free(l);
        if (r) engine.free(r);
        l = out[0];
        r = out[1];
        continue;
      }
      if (m.kind === "reverb") {
        flush();
        const [ol, or] = renderReverb(engine, m as ReverbModule, l, r ?? l, p.rate, sources);
        engine.free(l);
        if (r) engine.free(r);
        l = ol;
        r = or;
        continue;
      }
      if (m.kind === "noise" && setOfModule(p, m.id)) {
        // A set's Noise editor (owner's notes, 2026-12-09): areas are in timeline samples over the
        // whole set. Its noise samples may lie in another clip of the set, so they are taken from
        // the set's audio and put before this clip's buffer to learn from; the prefix is dropped.
        flush();
        const set = setOfModule(p, m.id)!;
        const samplesOf = m.areas.filter((a) => a.kind === "noise" && a.to > a.from);
        const pre = samplesOf.reduce((k, a) => k + (a.to - a.from), 0);
        const len = l.length;
        const jl = new Float32Array(pre + len);
        const jr = r ? new Float32Array(pre + len) : null;
        const areas: { noise: boolean; from: number; to: number; low: number; high: number }[] = [];
        let k = 0;
        for (const a of samplesOf) {
          const part = setAudio(engine, p, set, sources, a.from, a.to - a.from, !r);
          try {
            jl.set(engine.read(part[0]!), k);
            if (jr) jr.set(engine.read(part[1] ?? part[0]!), k);
          } finally {
            for (const b of part) engine.free(b);
          }
          areas.push({ noise: true, from: k, to: k + (a.to - a.from), low: a.low, high: a.high });
          k += a.to - a.from;
        }
        jl.set(engine.read(l), pre);
        if (jr && r) jr.set(engine.read(r), pre);
        const xl = engine.load(jl);
        const xr = jr ? engine.load(jr) : null;
        for (const a of m.areas) {
          if (a.kind !== "treat") continue;
          const f0 = a.from - from < 0 ? 0 : a.from - from;
          const t0 = a.to - from > len ? len : a.to - from;
          if (t0 > f0) areas.push({ noise: false, from: pre + f0, to: pre + t0, low: a.low, high: a.high });
        }
        const ol = engine.alloc(pre + len);
        const or = r ? engine.alloc(pre + len) : null;
        let st: NoiseClipStats;
        try {
          st = noiseRun(engine, p.rate, xr ? [xl, xr] : [xl], areas, m, or ? [ol, or] : [ol], { from: pre, length: len }, stats !== undefined, clock);
          engine.write(l, engine.read(ol).subarray(pre));
          if (r && or) engine.write(r, engine.read(or).subarray(pre));
        } finally {
          engine.free(xl);
          if (xr) engine.free(xr);
          engine.free(ol);
          if (or) engine.free(or);
        }
        stats?.set(m.id, st);
        continue;
      }
      if (m.kind === "noise") {
        // Areas are in source time; the buffer starts at the clip's first piece (`from`).
        flush();
        const at = clip.start - clip.sourceStart - from;
        // Clamped to the buffer: an area left outside the clip by a trim learns and treats nothing there.
        const len = l.length;
        const areas = m.areas
          .map((a) => ({ noise: a.kind === "noise", from: a.from + at < 0 ? 0 : a.from + at, to: a.to + at > len ? len : a.to + at, low: a.low, high: a.high }))
          .filter((a) => a.to > a.from);
        const ol = engine.alloc(l.length);
        const or = r ? engine.alloc(r.length) : null;
        let st: NoiseClipStats;
        try {
          st = noiseRun(engine, p.rate, r ? [l, r] : [l], areas, m, or ? [ol, or] : [ol], { from: 0, length: len }, stats !== undefined, clock);
        } catch (e) {
          engine.free(ol);
          if (or) engine.free(or);
          engine.free(l);
          if (r) engine.free(r);
          throw e;
        }
        stats?.set(m.id, st);
        engine.free(l);
        if (r) engine.free(r);
        l = ol;
        r = or;
        continue;
      }
      if (m.kind === "bloom" && m.loom) {
        // After the owner's Loom B artifact: the strings ring from the clip's mono sum, its lanes
        // read on the clip's source samples (a set's on the timeline), and the ring runs on after.
        flush();
        const len = l.length;
        const origin = bloomLaneOrigin(p, clip, m.id, from);
        const tailN = engine.bloomLoomTail(bloomLoomParams(m.loom), p.rate);
        const bp = { ...bloomLoomParams(m.loom), ...(m.loom.follow ? { follow: bloomFollow(p, from, len + tailN, origin) } : {}) };
        const total = len + tailN;
        const ol = engine.alloc(total);
        const or = r ? engine.alloc(total) : null;
        const wet = stats ? engine.alloc(total) : undefined;
        try {
          const st = engine.bloomLoomRender(r ? [l, r] : [l], p.rate, bp, or ? [ol, or] : [ol], wet, origin);
          if (stats && wet) {
            const hop = Math.max(1, Math.ceil(len / BLOOM_LOOM_COLUMNS));
            const w = engine.read(wet);
            const [inLo, inHi] = columns(engine.read(l), len, hop);
            const [wetLo, wetHi] = columns(w, len, hop);
            stats.set(m.id, { ...st, length: len, total, hop, inLo, inHi, wetLo, wetHi, wet: w });
          }
        } catch (e) {
          engine.free(ol);
          if (or) engine.free(or);
          throw e;
        } finally {
          if (wet) engine.free(wet);
        }
        engine.free(l);
        if (r) engine.free(r);
        l = ol;
        r = or;
        continue;
      }
      if (m.kind === "bloom") {
        // The chord lane under the clip and past it (its tail), in samples of the buffer.
        flush();
        const len = l.length;
        const chords = chordsIn(p, from, from + len + engine.bloomTail(m.decayS, p.rate)).map((c) => ({ ...c, from: Math.max(0, c.from - from), to: c.to - from }));
        const total = len + engine.bloomTail(m.decayS, p.rate);
        const ol = engine.alloc(total);
        const or = r ? engine.alloc(total) : null;
        let st: BloomStats;
        try {
          st = engine.bloomRender(r ? [l, r] : [l], p.rate, m, chords, or ? [ol, or] : [ol]);
        } catch (e) {
          engine.free(ol);
          if (or) engine.free(or);
          throw e;
        }
        stats?.set(m.id, st);
        engine.free(l);
        if (r) engine.free(r);
        l = ol;
        r = or;
        continue;
      }
      if (m.kind === "chorus" && m.quad) {
        // After the owner's Quad Chorus artifact: its modules on the clip's mono sum, its lanes
        // along the clip (a set's along the set), its LFOs and rotors on timeline time.
        flush();
        const len = l.length;
        const cp = chorusQuadParams(m.quad, p, chorusSpan(p, m.id, from, n), from);
        const total = len + engine.chorusQuadTail(p.rate, cp);
        const ol = engine.alloc(total);
        const or = engine.alloc(total);
        const wet = stats ? ([engine.alloc(total), engine.alloc(total)] as const) : undefined;
        try {
          const st = engine.chorusQuadRender(r ? [l, r] : [l], p.rate, from, cp, chorusSynced(m) ? chorusBeats(p, from, total) : [], [ol, or], wet);
          if (stats && wet) stats.set(m.id, { ...st, length: len, total, wet: [engine.read(wet[0]), engine.read(wet[1])] });
        } catch (e) {
          engine.free(ol);
          engine.free(or);
          throw e;
        } finally {
          if (wet) for (const b of wet) engine.free(b);
        }
        engine.free(l);
        if (r) engine.free(r);
        l = ol;
        r = or;
        continue;
      }
      if (m.kind === "chorus") {
        flush();
        const len = l.length + engine.chorusTail(p.rate, m);
        const ol = engine.alloc(len);
        const or = engine.alloc(len);
        let st: ChorusStats;
        try {
          st = engine.chorusRender(r ? [l, r] : [l], p.rate, from, m, m.sweep.syncBeats > 0 ? chorusBeats(p, from, len) : [], [ol, or]);
        } catch (e) {
          engine.free(ol);
          engine.free(or);
          throw e;
        }
        stats?.set(m.id, st);
        engine.free(l);
        if (r) engine.free(r);
        l = ol;
        r = or;
        continue;
      }
      if (m.kind === "tape") {
        // Speed and pitch from rest at the start and to rest at the end (the clip's own length).
        flush();
        const ms = (x: number) => Math.round((x * p.rate) / 1000);
        engine.tape(l, ms(m.startMs), ms(m.stopMs));
        if (r) engine.tape(r, ms(m.startMs), ms(m.stopMs));
        continue;
      }
      if (m.kind === "gaincurve") {
        // Clip gain (version 8): a clip's points are samples of its recording (format 41), so the
        // line moves with the clip; a set's are timeline samples. The buffer starts at `from`.
        flush();
        if (m.points.length) engine.gainLane(l, r, setOfModule(p, m.id) ? from : clip.sourceStart + (from - clip.start), gainCurveLane(m.points, p.rate));
        continue;
      }
      if (m.kind === "reverse") {
        flush();
        engine.reverse(l);
        if (r) engine.reverse(r);
        continue;
      }
      if (m.kind === "polarity") {
        flush();
        engine.invert(l);
        if (r) engine.invert(r);
        continue;
      }
      if (m.kind === "dither") {
        // Each side its own noise, from the seed in the recipe.
        flush();
        engine.requantize(l, m.bits, m.seed, 0);
        if (r) engine.requantize(r, m.bits, m.seed, 1);
        continue;
      }
      if (m.kind === "delay") {
        flush();
        const dp = delayParams(m, p, from, p.rate);
        const len = l.length + engine.delayTail(p.rate, dp);
        const ol = engine.alloc(len);
        const or = engine.alloc(len);
        try {
          engine.delayRender(r ? [l, r] : [l], p.rate, dp, [ol, or]);
        } catch (e) {
          engine.free(ol);
          engine.free(or);
          throw e;
        }
        engine.free(l);
        if (r) engine.free(r);
        l = ol;
        r = or;
        continue;
      }
      if (m.kind === "spectral") {
        // As long as the clip: the window is centred, so nothing comes late and nothing rings on.
        flush();
        const ol = engine.alloc(l.length);
        const or = r ? engine.alloc(l.length) : null;
        let st: SpectralStats;
        try {
          const t0 = clock?.() ?? 0;
          st = engine.spectralRender(r ? [l, r] : [l], p.rate, spectralParams(m), or ? [ol, or] : [ol], SPECTRAL_COLS);
          if (clock) st = { ...st, ms: clock() - t0 };
        } catch (e) {
          engine.free(ol);
          if (or) engine.free(or);
          throw e;
        }
        stats?.set(m.id, st);
        engine.free(l);
        if (r) engine.free(r);
        l = ol;
        r = or;
        continue;
      }
      if (m.kind === "pitch") {
        // In place on the clip as it stands, against the melody lane under it (buffer time).
        flush();
        // The melody over the clip's own span, as the cache key reads it (a tail adds no notes).
        const given = guideNotes(p, m, from, n);
        const st = engine.guideRender(r ? [l, r] : [l], p.rate, m, given);
        stats?.set(m.id, { ...st, origin: from, given });
        continue;
      }
      if (m.kind === "sat" && m.autoGain && m.match) {
        // Rendered on the clip, Saturation is matched to the clip's own loudness (chat pp. 24–25):
        // it runs alone with Output at 0 dB, the result is matched to its input, and Output then
        // trims after the match, so 0 dB means matched.
        flush();
        const il = engine.alloc(l.length);
        const ir = r ? engine.alloc(r.length) : null;
        try {
          engine.write(il, engine.read(l));
          if (ir && r) engine.write(ir, engine.read(r));
          engine.chainSat(chain, 0, false, { ...m, outDb: 0 });
          slot = 1;
          flush();
          engine.loudMatch(il, ir, l, r, p.rate, m.match);
          if (m.outDb !== 0) engine.gainLane(l, r, 0, [{ at: 0, db: m.outDb }]);
        } finally {
          engine.free(il);
          if (ir) engine.free(ir);
        }
        continue;
      }
      if (m.kind === "eq") {
        engine.chainEq(chain, slot, false);
        if (m.bands.length === 0) engine.chainEqBand(chain, slot, 0, 0, "peaking", 1_000, 1, 0, false);
        m.bands.forEach((b, k) => {
          engine.chainEqBand(chain, slot, k, m.bands.length, b.kind, b.freq, b.q, b.gainDb, b.on);
          engine.chainEqBandMore(chain, slot, k, b.place, b.dynamic ?? null, b.slope);
        });
      } else if (m.kind === "comp" && m.design === "loom") {
        // Late by its lookahead: `flush` runs it past the clip's end and keeps it on time.
        engine.chainCompLoom(chain, slot, false, m, false);
      } else if (m.kind === "comp") {
        engine.chainComp(chain, slot, false, m.attackMs, m.releaseMs, m.outDb, measureWindowMs(m), measureDetector(m));
        m.nodes.forEach((nd, k) => engine.chainCompNode(chain, slot, k, m.nodes.length, nd.in, nd.out));
      } else if (m.kind === "sat") {
        engine.chainSat(chain, slot, false, m);
      }
      slot++;
    }
    flush();
    // The result as heard, its tail included: a mono result plays like the clip did; a stereo
    // one (a reverb made it so) on both sides at full level, the channel being stereo then.
    if (energy) energy.wet = engine.kEnergy(l, r, p.rate) * (!r && stereoByAudio(p, track) ? 2 : 1);
    return r ? [engine.read(l), engine.read(r)] : [engine.read(l)];
  } finally {
    engine.chainFree(chain);
    engine.free(l);
    if (r) engine.free(r);
  }
}

/** The project's Spectral Attenuator settings in engine units. After the High-End Tamer artifact
 *  its Output trim is a gain on the processed clip when it plays (`fxGain`), not part of the
 *  render, so the render takes 0 dB; version one renders its trim. */
export function spectralParams(m: SpectralModule): SpectralParams {
  return {
    depth: m.depth,
    thresholdDb: spectralThresholdDb(m),
    speed: m.speed,
    sharpness: m.sharpness,
    lo: m.lo,
    hi: m.hi,
    coupled: m.stereo === "coupled",
    mix: m.mix,
    trimDb: m.tamer ? 0 : m.trimDb,
    version: m.tamer ? m.tamer.mode : "one",
  };
}

/** The samples one side of a Delay waits: its time in ms, or its tempo note at `at` on the tempo
 *  map (so a tempo change moves it), held to 1 sample and to `DELAY_MAX_MS`. The limit is the same
 *  expression as the engine's (`ceil(MAX_MS × rate / 1000)` in crates/modules/src/delay.rs). */
export function delaySamples(t: DelayTime, p: Project | undefined, at: number, rate: number): number {
  const most = Math.ceil((DELAY_MAX_MS * rate) / 1000);
  const n = t.beats > 0 && p ? Math.round(beatTime(p, beatAt(p, at) + t.beats)) - at : Math.round((t.ms * rate) / 1000);
  return Math.min(most, Math.max(1, n));
}

/** The project's Delay settings in engine units, resolved at `at`. */
export function delayParams(m: DelayModule, p: Project | undefined, at: number, rate: number): DelayParams {
  return { mode: m.mode, left: delaySamples(m.left, p, at, rate), right: delaySamples(m.right, p, at, rate), feedback: m.feedback, lowCutHz: m.lowCutHz, highCutHz: m.highCutHz, mix: m.mix };
}

/** The Pitch guide's melody (owner's notes, 2026-12-19): the notes of its melody lane that reach
 *  into [from, from + length) of project time, in samples from `from`, each with its fine pitch,
 *  its glide and this clip's trim. */
export function guideNotes(p: Project, m: PitchModule, from: number, length: number): GuideNote[] {
  const lanes = melodiesOf(p);
  const lane = lanes.find((x) => x.id === m.melody) ?? lanes[0];
  if (!lane) return [];
  const pad = Math.round(p.rate);
  const out: GuideNote[] = [];
  const notes = lane.notes;
  const inside = (n: { start: number; length: number }) => !(n.start + n.length < from - pad || n.start > from + length + pad);
  notes.forEach((n, i) => {
    // A note just outside that glides into one inside is given too, so the glide is kept.
    const next = notes[i + 1];
    if (!inside(n) && !(n.glide && next && inside(next))) return;
    const g = n.glide && next ? { off: n.glide.offset, len: n.glide.length, x1: n.glide.x1, y1: n.glide.y1, x2: n.glide.x2, y2: n.glide.y2 } : null;
    out.push({ start: n.start - from, length: n.length, cents: n.key * 100 + (n.fine ?? 0), glide: g, trim: m.trims.find((t) => t.at === n.start && t.key === n.key)?.cents ?? 0 });
  });
  return out;
}
