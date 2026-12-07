import { describe, expect, it } from "vitest";
import { wavFile } from "./wav.ts";
import { readWav } from "./wav-read.ts";

describe("writing a whole WAV file", () => {
  it("writes 16-bit and 32-bit float files that read back", () => {
    const pcm = new Uint8Array([0x00, 0x40, 0x00, 0xc0]); // +0.5, −0.5 as 16-bit
    const a = readWav(wavFile(48_000, 2, 16, pcm).buffer);
    if (!a.ok) throw new Error(a.reason);
    expect(a.audio.channels.map((c) => c[0])).toEqual([0.5, -0.5]);
    const f = new Float32Array([0.25, -0.125]);
    const b = readWav(wavFile(44_100, 2, 32, new Uint8Array(f.buffer)).buffer);
    if (!b.ok) throw new Error(b.reason);
    expect(b.audio.rate).toBe(44_100);
    expect(b.audio.channels.map((c) => c[0])).toEqual([0.25, -0.125]);
  });
});
