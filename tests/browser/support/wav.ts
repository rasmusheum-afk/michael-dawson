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
