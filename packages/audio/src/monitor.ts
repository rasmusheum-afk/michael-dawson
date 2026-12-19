// The listening setups (owner's list, 2026-12-19, and the owner's monitoring notes): what you
// listen through, after the mix and never in it. Export renders in the workers and never passes
// here. The chain is the notes' order: crossfeed first (stereo only), then the room, then the
// speaker's curve.
//
// - Mix Cubes: a sealed 5.25" full-range box, useful from 90 Hz to 17 kHz, a little middle-heavy.
// - NS10s: a sealed box, −3 dB at 70 Hz, forward mids and low-mids (with the desk's reflection in
//   the upper bass), a harsh top.
// - Bedroom, Kitchen and Stairwell: a room heard on headphones, rebuilt from crossfeed (the far
//   speaker about 0.3 ms later, low-passed and a few dB down, the near path a little lower), a
//   reverb of the room's decay and brightness, and its bass resonances.
//
// The notes call their figures typical estimates, not measurements; so are these. They are view
// settings, so they use the browser's own audio nodes; nothing here is rendered or exported.

export type MonitorSetup = "flat" | "cubes" | "ns10" | "bedroom" | "kitchen" | "stairwell";

interface Band {
  readonly type: BiquadFilterType;
  readonly f: number;
  readonly q?: number;
  readonly db?: number;
}

interface Room {
  /** Decay to −60 dB, in seconds (the notes' table). */
  readonly rt60: number;
  /** Share of the room in what is heard (a small critical distance hears mostly room). */
  readonly wet: number;
  /** How much the highs are absorbed in the tail: 0 bright, near 1 dull. */
  readonly dull: number;
  /** Flutter echo between parallel walls, its period in ms (0: none). */
  readonly flutterMs: number;
  /** A metallic ring, its period in ms (0: none). */
  readonly ringMs: number;
  /** The room's bass: modes and the speaker-boundary null. */
  readonly modes: readonly Band[];
  /** The seed of the tail's noise, so a room always sounds the same. */
  readonly seed: number;
}

/** Each speaker's curve. */
export const SPEAKER_BANDS: Readonly<Record<"cubes" | "ns10", readonly Band[]>> = {
  cubes: [
    { type: "highpass", f: 90, q: 0.707 },
    { type: "highpass", f: 90, q: 0.707 },
    { type: "lowpass", f: 17_000, q: 0.707 },
    { type: "peaking", f: 1_200, q: 0.8, db: 3 },
  ],
  ns10: [
    { type: "highpass", f: 70, q: 0.707 },
    { type: "peaking", f: 250, q: 1, db: 2 },
    { type: "peaking", f: 1_500, q: 0.9, db: 3 },
    { type: "peaking", f: 3_500, q: 1.2, db: 3 },
  ],
};

/** Each room, from the notes' table. */
export const ROOMS: Readonly<Record<"bedroom" | "kitchen" | "stairwell", Room>> = {
  // Dull small bedroom: 0.2–0.4 s, highs absorbed, a 3 m wall's mode near 57 Hz, a null near
  // 170 Hz from a speaker 0.5 m from the wall, reflections under 5 ms.
  bedroom: { rt60: 0.3, wet: 0.22, dull: 0.85, flutterMs: 0, ringMs: 0, modes: [{ type: "peaking", f: 57, q: 6, db: 7 }, { type: "peaking", f: 170, q: 4, db: -8 }], seed: 11 },
  // Medium kitchen: 0.5–0.9 s, bright and harsh, flutter between parallel walls, moderate modes.
  kitchen: { rt60: 0.7, wet: 0.35, dull: 0.15, flutterMs: 9, ringMs: 0, modes: [{ type: "peaking", f: 72, q: 4, db: 3 }, { type: "peaking", f: 115, q: 4, db: 2 }], seed: 23 },
  // Metal stairwell: 2–4 s, a metallic ring, long-ringing low modes, the image collapses (the
  // critical distance is about 0.3 m, so mostly room).
  stairwell: { rt60: 3, wet: 0.75, dull: 0.3, flutterMs: 23, ringMs: 3.1, modes: [{ type: "peaking", f: 46, q: 10, db: 6 }, { type: "peaking", f: 92, q: 8, db: 3 }], seed: 37 },
};

/** Crossfeed's figures (the notes: 0.2–0.35 ms, 700 Hz–2 kHz, a few dB down). */
export const CROSSFEED = { delayMs: 0.3, lowpassHz: 1_000, crossDb: -4.5, directDb: -1 } as const;

/** The room's impulse response: a decaying, seeded noise with the room's brightness, flutter and
 *  ring. Two channels, decorrelated. Listening only. */
export function roomImpulse(room: Room, rate: number): Float32Array[] {
  const n = Math.max(1, Math.round(room.rt60 * 1.2 * rate));
  const out: Float32Array[] = [];
  for (let ch = 0; ch < 2; ch++) {
    const x = new Float32Array(n);
    let s = (room.seed * 7919 + ch * 104_729) >>> 0;
    let lp = 0;
    const flutter = room.flutterMs > 0 ? Math.round((room.flutterMs / 1000) * rate) : 0;
    const ring = room.ringMs > 0 ? Math.round((room.ringMs / 1000) * rate) : 0;
    for (let i = 0; i < n; i++) {
      s = (s * 1_664_525 + 1_013_904_223) >>> 0;
      const noise = (s / 4_294_967_296) * 2 - 1;
      const t = i / rate;
      const env = Math.exp((-6.907755 * t) / room.rt60);
      // Highs die faster in a dull room: the smoothing grows along the tail.
      const a = Math.min(0.995, room.dull * (0.4 + 0.6 * Math.min(1, t / room.rt60)));
      lp = a * lp + (1 - a) * noise;
      let v = lp * env;
      if (flutter > 0 && i % flutter === 0) v += 0.6 * env * (ch === 0 ? 1 : -1);
      if (ring > 0 && i >= ring) v += 0.55 * x[i - ring]!;
      x[i] = v;
    }
    // A short gap before the first reflection keeps the direct sound clear.
    const gap = Math.round(0.002 * rate);
    for (let i = 0; i < gap && i < n; i++) x[i] = 0;
    let e = 0;
    for (let i = 0; i < n; i++) e += x[i]! * x[i]!;
    const k = e > 0 ? 1 / Math.sqrt(e) : 0;
    for (let i = 0; i < n; i++) x[i] = x[i]! * k;
    out.push(x);
  }
  return out;
}

/** The chain between the player and the speakers. `set` rebuilds it for another setup. */
export class Monitor {
  readonly #ctx: BaseAudioContext;
  readonly input: GainNode;
  readonly output: GainNode;
  #nodes: AudioNode[] = [];
  #setup: MonitorSetup = "flat";
  #stereo = true;

  constructor(ctx: BaseAudioContext) {
    this.#ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.input.connect(this.output);
  }

  get setup(): MonitorSetup {
    return this.#setup;
  }

  /** Choose a setup; `stereo` says whether the heard format is Stereo (crossfeed only then). */
  set(setup: MonitorSetup, stereo = true): void {
    if (setup === this.#setup && stereo === this.#stereo) return;
    this.#setup = setup;
    this.#stereo = stereo;
    this.input.disconnect();
    for (const n of this.#nodes) n.disconnect();
    this.#nodes = [];
    const ctx = this.#ctx;
    const keep = <T extends AudioNode>(n: T): T => {
      this.#nodes.push(n);
      return n;
    };
    const chain = (from: AudioNode, bands: readonly Band[]): AudioNode => {
      let at = from;
      for (const b of bands) {
        const f = keep(ctx.createBiquadFilter());
        f.type = b.type;
        f.frequency.value = b.f;
        if (b.q !== undefined) f.Q.value = b.q;
        if (b.db !== undefined) f.gain.value = b.db;
        at.connect(f);
        at = f;
      }
      return at;
    };
    if (setup === "flat") {
      this.input.connect(this.output);
      return;
    }
    if (setup === "cubes" || setup === "ns10") {
      chain(this.input, SPEAKER_BANDS[setup]).connect(this.output);
      return;
    }
    const room = ROOMS[setup];
    let at: AudioNode = this.input;
    if (stereo) at = this.#crossfeed(at, keep);
    const dry = keep(ctx.createGain());
    dry.gain.value = Math.sqrt(1 - room.wet);
    const wet = keep(ctx.createGain());
    wet.gain.value = Math.sqrt(room.wet);
    const conv = keep(ctx.createConvolver());
    conv.normalize = false;
    const ir = roomImpulse(room, ctx.sampleRate);
    const buf = ctx.createBuffer(2, ir[0]!.length, ctx.sampleRate);
    buf.copyToChannel(ir[0]! as Float32Array<ArrayBuffer>, 0);
    buf.copyToChannel(ir[1]! as Float32Array<ArrayBuffer>, 1);
    conv.buffer = buf;
    const sum = keep(ctx.createGain());
    at.connect(dry).connect(sum);
    at.connect(conv).connect(wet).connect(sum);
    chain(sum, room.modes).connect(this.output);
  }

  /** Each channel to the far ear, later, low-passed and lower; the near path a little lower. */
  #crossfeed(from: AudioNode, keep: <T extends AudioNode>(n: T) => T): AudioNode {
    const ctx = this.#ctx;
    const split = keep(ctx.createChannelSplitter(2));
    const merge = keep(ctx.createChannelMerger(2));
    const db = (d: number) => 10 ** (d / 20);
    from.connect(split);
    for (const [src, dst] of [[0, 0], [1, 1]] as const) {
      const g = keep(ctx.createGain());
      g.gain.value = db(CROSSFEED.directDb);
      split.connect(g, src);
      g.connect(merge, 0, dst);
    }
    for (const [src, dst] of [[0, 1], [1, 0]] as const) {
      const d = keep(ctx.createDelay(0.01));
      d.delayTime.value = CROSSFEED.delayMs / 1000;
      const lp = keep(ctx.createBiquadFilter());
      lp.type = "lowpass";
      lp.frequency.value = CROSSFEED.lowpassHz;
      const g = keep(ctx.createGain());
      g.gain.value = db(CROSSFEED.crossDb);
      split.connect(d, src);
      d.connect(lp).connect(g);
      g.connect(merge, 0, dst);
    }
    return merge;
  }
}
