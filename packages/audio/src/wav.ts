// A WAV file written in small pieces as audio arrives, so a whole take is never held in
// memory (build prompt §13, step 7). 32-bit float, interleaved. The header's sizes are
// patched after every piece, so whatever was written is a valid file even if recording
// stops without warning (step 8).

/** The part of a synchronous file handle the writer needs (an OPFS sync access handle has it). */
export interface ChunkSink {
  write(data: ArrayBufferView, options: { at: number }): number;
  flush(): void;
}

const HEADER_BYTES = 44;

export function wavHeader(rate: number, channels: number, frames: number): Uint8Array<ArrayBuffer> {
  const dataBytes = frames * channels * 4;
  const b = new DataView(new ArrayBuffer(HEADER_BYTES));
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) b.setUint8(at + i, s.charCodeAt(i));
  };
  text(0, "RIFF");
  b.setUint32(4, 36 + dataBytes, true);
  text(8, "WAVE");
  text(12, "fmt ");
  b.setUint32(16, 16, true);
  b.setUint16(20, 3, true); // IEEE float
  b.setUint16(22, channels, true);
  b.setUint32(24, rate, true);
  b.setUint32(28, rate * channels * 4, true);
  b.setUint16(32, channels * 4, true);
  b.setUint16(34, 32, true);
  text(36, "data");
  b.setUint32(40, dataBytes, true);
  return new Uint8Array(b.buffer);
}

export class ChunkedWavWriter {
  readonly #sink: ChunkSink;
  readonly #rate: number;
  readonly #channels: number;
  #frames = 0;

  constructor(sink: ChunkSink, rate: number, channels: number) {
    this.#sink = sink;
    this.#rate = rate;
    this.#channels = channels;
    sink.write(wavHeader(rate, channels, 0), { at: 0 });
  }

  /** Append interleaved samples (a whole number of frames) and patch the header. */
  append(interleaved: Float32Array): void {
    if (interleaved.length % this.#channels !== 0) {
      throw new RangeError(`A piece must hold whole frames of ${this.#channels} channels, got ${interleaved.length} samples.`);
    }
    this.#sink.write(interleaved, { at: HEADER_BYTES + this.#frames * this.#channels * 4 });
    this.#frames += interleaved.length / this.#channels;
    this.#sink.write(wavHeader(this.#rate, this.#channels, this.#frames), { at: 0 });
    this.#sink.flush();
  }

  get frames(): number {
    return this.#frames;
  }
}

/** Read back a float WAV written by ChunkedWavWriter (for tests and diagnostics). */
export function readFloatWav(bytes: Uint8Array): { rate: number; channels: number; samples: Float32Array } {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const channels = v.getUint16(22, true);
  const rate = v.getUint32(24, true);
  const dataBytes = v.getUint32(40, true);
  const samples = new Float32Array(dataBytes / 4);
  for (let i = 0; i < samples.length; i++) samples[i] = v.getFloat32(HEADER_BYTES + i * 4, true);
  return { rate, channels, samples };
}

/** A whole WAV file: PCM (16 or 24 bit) or 32-bit float, from interleaved sample bytes. */
export function wavFile(rate: number, channels: number, bits: 16 | 24 | 32, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(HEADER_BYTES + data.length);
  const b = new DataView(out.buffer);
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) b.setUint8(at + i, s.charCodeAt(i));
  };
  const bytes = bits / 8;
  text(0, "RIFF");
  b.setUint32(4, 36 + data.length, true);
  text(8, "WAVE");
  text(12, "fmt ");
  b.setUint32(16, 16, true);
  b.setUint16(20, bits === 32 ? 3 : 1, true); // IEEE float or PCM
  b.setUint16(22, channels, true);
  b.setUint32(24, rate, true);
  b.setUint32(28, rate * channels * bytes, true);
  b.setUint16(32, channels * bytes, true);
  b.setUint16(34, bits, true);
  text(36, "data");
  b.setUint32(40, data.length, true);
  out.set(data, HEADER_BYTES);
  return out;
}
