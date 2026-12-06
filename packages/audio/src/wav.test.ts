import { describe, expect, it } from "vitest";
import { ChunkedWavWriter, readFloatWav, type ChunkSink } from "./wav.ts";

class MemorySink implements ChunkSink {
  bytes = new Uint8Array(0);
  biggestWrite = 0;
  write(data: ArrayBufferView, { at }: { at: number }): number {
    const src = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    this.biggestWrite = Math.max(this.biggestWrite, src.length);
    if (at + src.length > this.bytes.length) {
      const grown = new Uint8Array(at + src.length);
      grown.set(this.bytes);
      this.bytes = grown;
    }
    this.bytes.set(src, at);
    return src.length;
  }
  flush(): void {}
}

describe("the chunked WAV writer", () => {
  it("writes a long take in small pieces and reads back every sample", () => {
    const sink = new MemorySink();
    const w = new ChunkedWavWriter(sink, 48_000, 2);
    let n = 0;
    for (let piece = 0; piece < 600; piece++) {
      const chunk = new Float32Array(256);
      for (let i = 0; i < chunk.length; i++) chunk[i] = ((n++ % 1000) - 500) / 1000;
      w.append(chunk);
    }
    expect(w.frames).toBe(600 * 128);
    expect(sink.biggestWrite).toBeLessThanOrEqual(1024); // never more than one piece at a time
    const back = readFloatWav(sink.bytes);
    expect(back).toMatchObject({ rate: 48_000, channels: 2 });
    expect(back.samples.length).toBe(600 * 256);
    expect(back.samples[1001]).toBeCloseTo(-0.499);
  });

  it("leaves a valid file after every piece, so a lost device keeps what was written", () => {
    const sink = new MemorySink();
    const w = new ChunkedWavWriter(sink, 44_100, 1);
    w.append(new Float32Array(100).fill(0.25));
    const back = readFloatWav(sink.bytes);
    expect(back.samples.length).toBe(100);
    expect(back.samples[99]).toBe(0.25);
  });

  it("refuses a piece that splits a frame", () => {
    const w = new ChunkedWavWriter(new MemorySink(), 48_000, 2);
    expect(() => w.append(new Float32Array(3))).toThrow(/whole frames/);
  });
});
