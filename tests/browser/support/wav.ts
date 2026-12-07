// Small WAV files for the Deck tests: a 16-bit PCM sine, written in memory.
export function sineWav(seconds: number, hz: number, rate = 48_000, amplitude = 0.5, channels = 1): Buffer {
  const frames = Math.round(seconds * rate);
  const data = Buffer.alloc(frames * channels * 2);
  for (let i = 0; i < frames; i++) {
    const v = Math.round(amplitude * 32767 * Math.sin((2 * Math.PI * hz * i) / rate));
    for (let c = 0; c < channels; c++) data.writeInt16LE(v, (i * channels + c) * 2);
  }
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * channels * 2, 28);
  h.writeUInt16LE(channels * 2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

/** Decaying 220 Hz notes starting at the given seconds, in silence: material with clear hits and
 *  gaps, for Snap and Quantize. */
export function hitsWav(seconds: number, starts: readonly number[], rate = 48_000): Buffer {
  const frames = Math.round(seconds * rate);
  const x = new Float64Array(frames);
  for (const s of starts) {
    const s0 = Math.round(s * rate);
    for (let k = 0; k < Math.round(0.08 * rate) && s0 + k < frames; k++) {
      const t = k / rate;
      x[s0 + k] = 0.8 * Math.exp(-t * 40) * Math.sin(2 * Math.PI * 220 * t);
    }
  }
  const data = Buffer.alloc(frames * 2);
  for (let i = 0; i < frames; i++) data.writeInt16LE(Math.round(x[i]! * 32767), i * 2);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

/** A 16-bit mono WAV of samples in -1..1. */
export function monoWav(x: ArrayLike<number>, rate = 48_000): Buffer {
  const data = Buffer.alloc(x.length * 2);
  for (let i = 0; i < x.length; i++) data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i]!)) * 32767), i * 2);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

/** The draft's drifting band (p. 24) as a drum part, the Deck demo's synthetic session made a
 *  fixture: 8 bars from 0.06 s, 100 → 104 → 102 bpm, slowing to 78 at the end; kick, snare, hats
 *  swung at 58 %, toms in the last bar, a few ms of seeded human timing, and the snare and hats
 *  dropping out around beat 23. Returns the WAV and the played beat times in seconds. */
export function drumsWav(rate = 48_000, late = 0): { wav: Buffer; beats: number[] } {
  const tempoAt = (b: number) => (b < 12 ? 100 + (4 * b) / 12 : b < 26 ? 104 - (2 * (b - 12)) / 14 : 102 - 24 * Math.pow(Math.min(1, Math.max(0, (b - 26) / 6)), 1.6));
  const NB = 32;
  const R = 64;
  const T = [0.06];
  for (let i = 1; i <= NB * R; i++) T.push(T[i - 1]! + 60 / tempoAt((i - 0.5) / R) / R);
  const beats = Array.from({ length: NB + 1 }, (_, b) => T[b * R]!);
  const tOf = (b: number) => {
    const i = Math.floor(b);
    return i + 1 >= beats.length ? beats[beats.length - 1]! : beats[i]! + (b - i) * (beats[i + 1]! - beats[i]!);
  };
  let seed = 0x9e3779b9;
  const rnd = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  const gauss = () => {
    let s = 0;
    for (let k = 0; k < 12; k++) s += rnd();
    return s - 6;
  };
  const x = new Float64Array(Math.ceil((beats[NB]! + 2.2) * rate));
  const add = (at: number, len: number, g: number, f: (t: number) => number) => {
    const i0 = Math.round(at * rate);
    for (let k = 0; k < len * rate && i0 + k < x.length; k++) x[i0 + k]! += g * f(k / rate);
  };
  const tau = 2 * Math.PI;
  for (let bar = 0; bar < 8; bar++) {
    const t0 = bar * 4;
    for (const bt of [0, 2, 2.5]) add(tOf(t0 + bt) + gauss() * 0.004, 0.35, 0.75, (t) => Math.sin(tau * (50 * t + (60 * (1 - Math.exp(-t * 30))) / 30)) * Math.exp(-t * 9));
    for (const bt of [1, 3]) {
      const b = t0 + bt;
      if (b === 23 || (bar === 7 && bt === 3)) continue;
      add(tOf(b) + gauss() * 0.004, 0.25, 0.62, (t) => (0.6 * (rnd() * 2 - 1) + 0.4 * Math.sin(tau * 190 * t)) * Math.exp(-t * 22));
    }
    for (let k = 0; k < 8; k++) {
      const b = t0 + Math.floor(k / 2) + (k % 2 ? 0.58 : 0);
      if (b >= 22.9 && b < 24) continue;
      add(tOf(b) + gauss() * 0.005, 0.06, k % 2 ? 0.7 : 1, (t) => (rnd() - rnd()) * Math.exp(-t * 70));
    }
    if (bar === 7) for (const [bt, f] of [[3, 150], [3.25, 125], [3.5, 100], [3.75, 80]] as const) add(tOf(t0 + bt) + gauss() * 0.003, 0.3, 0.9, (t) => Math.sin(tau * f * t) * Math.exp(-t * 12));
  }
  // Played `late` seconds behind the band: the same part with silence in front.
  const pad = Math.round(late * rate);
  const y = new Float64Array(x.length + pad);
  y.set(x, pad);
  return { wav: monoWav(y, rate), beats };
}

/** A held chord (draft p. 28's two takes of a sustained part): equal partials at `hz`, each
 *  detuned by `cents`, with a 20 ms rise and fall. Mono, at `rate`. */
export function chordWav(seconds: number, hz: readonly number[], cents = 0, rate = 48_000): Buffer {
  const n = Math.round(seconds * rate);
  const x = new Float32Array(n);
  const k = 2 ** (cents / 1200);
  const edge = Math.round(0.02 * rate);
  for (let i = 0; i < n; i++) {
    let v = 0;
    hz.forEach((f, j) => (v += Math.sin((2 * Math.PI * f * k * i) / rate + j) / (j + 1)));
    x[i] = 0.3 * v * Math.min(1, i / edge, (n - 1 - i) / edge);
  }
  return monoWav(x, rate);
}
