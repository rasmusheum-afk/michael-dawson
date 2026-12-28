// The master chain (build prompt, render graph: Master reads every bus and aux and produces the
// mix, then the format switch). Its modules run on the rendered path over the whole song, so the
// Maximizer looks ahead and its ceiling is checked on every sample; playback reads the render in
// place of the sum. The fader comes after the chain.
import { BINAURAL_DEFAULTS, type Engine, type EngineBuffer, type MasterEqReport, type MaximizerReport, type MaxReport, type MeqAnalysis, type MeqNodeArgs, type MeqReport } from "@md/engine-wasm";
import { heardModules, activeMaster, formatOf, masterModulesFor, MASTER_ID, type MasterEqBand, type OutFormat, type Project, type SendSolution, type Track } from "@md/project";
import { LiveChains } from "./chains.ts";

/** The block the Master Compressor runs in over the whole song (any size gives the same samples). */
const BLOCK = 4096;

export interface MasterAudio {
  readonly l: Float32Array<ArrayBuffer>;
  readonly r: Float32Array<ArrayBuffer>;
  /** The Maximizer's readouts, when it ran: version one's, or after the artifact what its window
   *  draws too. */
  readonly report: MaximizerReport | MaxReport | null;
  /** The Master EQ's readouts, when it ran: version one's, or after the artifact its analysis too. */
  readonly eq: MasterEqReport | MeqReport | null;
  /** Where the chain began reading the song, in project samples (the pre-roll before it is
   *  silent): the Master EQ's analysis covers the render from here to its end. */
  readonly start?: number;
  /** The gain this render added after the Master EQ's own render (Match loudness and Output), which
   *  the Master EQ window's What changed takes back out; 1 when the Master Compressor or the
   *  Maximizer is in the chain (What changed is then the whole master's) or there is no Master EQ
   *  after the artifact. */
  readonly meqK?: number;
  /** The playback gain the Maximizer window's Match loudness when comparing asks for (the
   *  artifact's matchDb): the loudness going into the Maximizer less what comes out, within
   *  ±18 dB, as a gain; 1 with no Maximizer after the artifact in the chain. */
  readonly maxK?: number;
  /** Loudness-matched X (version 8): the gain that brings the mix before the master to the
   *  master render's integrated loudness, within ±18 dB, for the windows' Original; 1 when either
   *  is silent. */
  readonly matchK?: number;
  /** The same, in dB, as the compare says it. */
  readonly matchDb?: number;
}

/** What the master render is made from: the whole project except what cannot change its sound
 *  (counters, switched-off ids, the master fader, Master Metrics, which only reads), the engine
 *  and any frozen compensation; null when the master has no module that is on. Master Metrics on
 *  its own still asks for a render (the mix as it reaches the master), which it reads. */
export function masterKey(p: Project, engineVersion: number, compensation?: ReadonlyMap<string, SendSolution>): string | null {
  if (activeMaster(p).length === 0) return null;
  const { version: _v, nextId: _n, ho: _h, ...rest } = p;
  void _v;
  void _n;
  void _h;
  // The modules as this format reads them, so an edit to another format's copy keeps this key.
  const body = { ...rest, tracks: p.tracks.map((t) => { const modules = heardModules(t.modules); return modules === t.modules ? t : { ...t, modules }; }), master: { gain: 1, modules: masterModulesFor(p).filter((m) => m.kind !== "metrics") } };
  return JSON.stringify([engineVersion, body, compensation ? [...compensation].sort((a, b) => (a[0] < b[0] ? -1 : 1)) : []]);
}

/** A band as the Master EQ after the artifact reads it: a cut without a slope is 24 dB per
 *  octave (the artifact's default). */
export function meqNode(b: MasterEqBand): MeqNodeArgs {
  return { kind: b.kind, freq: b.freq, gainDb: b.gainDb, q: b.q, slope: b.slope ?? 24, acts: b.acts, on: b.on, dynamic: b.dynamic ? { dir: b.dynamic.dir, thresholdDb: b.dynamic.thresholdDb, rangeDb: b.dynamic.rangeDb } : null };
}

/** Run the master's modules, in the master order, over the whole pre-master mix. */
export function applyMasterChain(engine: Engine, p: Project, l: Float32Array<ArrayBuffer>, r: Float32Array<ArrayBuffer>): MasterAudio {
  let report: MaximizerReport | MaxReport | null = null;
  let eq: MasterEqReport | MeqReport | null = null;
  let outL = l;
  let outR = r;
  for (const m of activeMaster(p)) {
    if (m.kind === "metrics") {
      // Read-only: its window reads this render (see the mix worker's `metrics` job).
      continue;
    } else if (m.kind === "meq") {
      // One band set on the master sum. After the owner's artifact: zero-phase, analysed first so
      // its dynamic bands follow the song; the Mono bounce is one signal, its bands those on Both
      // and Mid. Before it: the EQ's engine with Mid/Side paths and dynamic bands.
      const bl = engine.load(outL);
      const br = engine.load(outR);
      try {
        const lin = m.linear;
        eq = lin ? engine.meqRender(bl, br, p.rate, { mono: formatOf(p) === "mono", ms: lin.proc === "ms", amount: lin.amount, matched: lin.match, outDb: lin.outDb, nodes: m.bands.map(meqNode) }) : engine.masterEqRender(bl, br, p.rate, m.bands);
        outL = engine.read(bl);
        outR = engine.read(br);
      } finally {
        engine.free(bl);
        engine.free(br);
      }
    } else if (m.kind === "comp") {
      // The Master Compressor is the Compressor's engine on the stereo bus (p. 72), run over the
      // whole song in blocks, in a chain of its own.
      const chains = new LiveChains(engine, p.rate);
      const strip: Track = { id: MASTER_ID, name: "Master", hue: 0, gain: 1, pan: 0, mute: false, solo: false, utility: { db: 0, bypass: false }, modules: [m], sends: [], lanes: [], clips: [], family: null };
      chains.sync({ ...p, tracks: [strip], auxes: [] });
      // The LUFS compressor is late by its lookahead: it runs that far past the end, and its
      // output is kept from there on, so the master stays on time and nothing is cut.
      const lat = chains.latency(MASTER_ID);
      const total = outL.length + lat;
      const bl = engine.alloc(BLOCK);
      const br = engine.alloc(BLOCK);
      const nl = new Float32Array(outL.length);
      const nr = new Float32Array(outR.length);
      try {
        for (let at = 0; at < total; at += BLOCK) {
          const n = at + BLOCK <= total ? BLOCK : total - at;
          const zero = new Float32Array(BLOCK);
          engine.write(bl, zero);
          engine.write(br, zero);
          if (at < outL.length) {
            engine.write(bl, outL.subarray(at, Math.min(outL.length, at + n)));
            engine.write(br, outR.subarray(at, Math.min(outR.length, at + n)));
          }
          chains.process(MASTER_ID, bl, br);
          // Output sample `at + i` belongs `lat` earlier.
          const from = Math.max(0, lat - at);
          if (from < n) {
            nl.set(engine.read(bl).subarray(from, Math.min(n, outL.length + lat - at)), at + from - lat);
            nr.set(engine.read(br).subarray(from, Math.min(n, outR.length + lat - at)), at + from - lat);
          }
        }
      } finally {
        engine.free(bl);
        engine.free(br);
        chains.dispose();
      }
      outL = nl;
      outR = nr;
    } else if (m.kind === "maximizer") {
      // After the owner's artifact: the whole song's loudness sets Lift, Squeeze and the push (or
      // the gain that reaches the target); the Mono bounce is one signal. Before it: version one.
      const bl = engine.load(outL);
      const br = engine.load(outR);
      try {
        const s = m.loudness;
        report = s ? engine.maxRender(bl, br, p.rate, { mono: formatOf(p) === "mono", feel: s.feel, lift: s.lift, squeeze: s.squeeze, limit: s.limit }) : engine.maximizerRender(bl, br, p.rate, m);
        outL = engine.read(bl);
        outR = engine.read(br);
      } finally {
        engine.free(bl);
        engine.free(br);
      }
    }
  }
  const shaped = activeMaster(p).some((m) => m.kind === "comp" || m.kind === "maximizer");
  const meqK = eq && "linear" in eq && !shaped ? engine.dbToGain(eq.matchDb + eq.outDb) : 1;
  const maxK = report && "loudness" in report ? engine.dbToGain(Math.min(18, Math.max(-18, report.inLufs - report.outLufs))) : 1;
  const lufs = (a: Float32Array<ArrayBuffer>, b: Float32Array<ArrayBuffer>): number => {
    const bl = engine.load(a);
    const br = engine.load(b);
    try {
      return engine.integratedLoudness(bl, br, p.rate);
    } finally {
      engine.free(bl);
      engine.free(br);
    }
  };
  const before = lufs(l, r);
  const after = outL === l && outR === r ? before : lufs(outL, outR);
  const matchDb = before > -199 && after > -199 ? Math.min(18, Math.max(-18, after - before)) : 0;
  return { l: outL, r: outR, report, eq, meqK, maxK, matchK: engine.dbToGain(matchDb), matchDb };
}

/** How much of a reference track the Master EQ reads (the artifact's: its first 5 minutes, as at
 *  most 240 moments), the shortest it reads (the artifact's 20 000 samples at 48 kHz), and the
 *  excerpt its Binaural reading places in front of the head (20 s from the middle). */
export const MEQ_REF_MAX_S = 300;
export const MEQ_REF_FRAMES = 240;
export const meqRefMin = (rate: number): number => Math.round((20_000 * rate) / 48_000);
export const MEQ_REF_BIN_S = 20;

/** The Master EQ artifact's analysis of a reference track for one bounce (its `anaJob`): Mono
 *  reads the mean of the track's sides, Stereo its sides as they are, Binaural a 20 s excerpt from
 *  its middle rendered in front of the head with PAN+'s defaults (a stereo track as two speakers
 *  60° apart, a mono one as a point) as a loop, and read as a loop. Display only. */
export function meqRefAnalyse(engine: Engine, channels: readonly Float32Array[], rate: number, format: OutFormat): MeqAnalysis {
  const [l, r] = channels;
  if (!l || l.length === 0) throw new RangeError("There is no audio to analyse.");
  if (r && r.length !== l.length) throw new RangeError("Both sides of a track must be the same length.");
  const track = { looped: false, maxFrames: MEQ_REF_FRAMES };
  if (format === "stereo") return engine.meqAnalyse(l, r ?? null, rate, track);
  if (format === "mono") {
    if (!r) return engine.meqAnalyse(l, null, rate, track);
    let bl: EngineBuffer | null = null;
    let br: EngineBuffer | null = null;
    try {
      bl = engine.load(l);
      br = engine.load(r);
      engine.monoFold(bl, br);
      engine.free(br);
      br = null;
      return engine.meqAnalyse(engine.read(bl), null, rate, track);
    } finally {
      if (bl) engine.free(bl);
      if (br) engine.free(br);
    }
  }
  const len = Math.min(l.length, Math.round(MEQ_REF_BIN_S * rate));
  const at = Math.floor((l.length - len) / 2);
  const params = r ? BINAURAL_DEFAULTS : { ...BINAURAL_DEFAULTS, spread: 0 };
  // The render starts at the direct sound. Silence ahead of the excerpt (more than the render's
  // base delay at any rate) keeps what comes before it, as the nearer ear leads.
  const pad = Math.round((64 * rate) / 48_000) + 8;
  const total = pad + len + engine.binauralReach(rate, params);
  const held: EngineBuffer[] = [];
  const hold = (b: EngineBuffer): EngineBuffer => (held.push(b), b);
  try {
    const ins = (r ? [l, r] : [l]).map((x) => {
      const padded = new Float32Array(pad + len);
      padded.set(x.subarray(at, at + len), pad);
      return hold(engine.load(padded));
    });
    const [wl, wr, ol, or] = [hold(engine.alloc(total)), hold(engine.alloc(total)), hold(engine.alloc(len)), hold(engine.alloc(len))];
    engine.binauralRender(ins, rate, params, [{ at: 0, az: 0, el: 0, dist: 1.2 }], wl, wr);
    // The artifact renders the excerpt as a loop (its circular convolution): the room's tail past
    // its end wraps once onto its start, and what comes before the direct sound round to its end.
    const piece = { gain: 1, fadeIn: 0, fadeOut: 0, rootFadeIn: false };
    for (const [o, w] of [[ol, wl], [or, wr]] as const) {
      engine.addPiece(o, 0, w, { ...piece, sourceStart: pad, start: 0, length: len });
      engine.addPiece(o, 0, w, { ...piece, sourceStart: pad + len, start: 0, length: len });
      engine.addPiece(o, 0, w, { ...piece, sourceStart: 0, start: len - pad, length: pad });
    }
    return engine.meqAnalyse(engine.read(ol), engine.read(or), rate, { looped: true, maxFrames: 0 });
  } finally {
    for (const b of held) engine.free(b);
  }
}
