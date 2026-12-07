import { describe, expect, it } from "vitest";
import { readWav } from "./wav-read.ts";
import { wavHeader } from "./wav.ts";
import { computePeaks, peakRange } from "./peaks.ts";

function pcm16(rate: number, channels: number, samples: number[]): ArrayBuffer {
  const data = new DataView(new ArrayBuffer(samples.length * 2));
  samples.forEach((s, i) => data.setInt16(i * 2, s, true));
  const h = new DataView(new ArrayBuffer(44));
  const t = (at: number, s: string) => [...s].forEach((ch, i) => h.setUint8(at + i, ch.charCodeAt(0)));
  t(0, "RIFF"); h.setUint32(4, 36 + data.byteLength, true); t(8, "WAVE"); t(12, "fmt ");
  h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, channels, true); h.setUint32(24, rate, true);
  h.setUint32(28, rate * channels * 2, true); h.setUint16(32, channels * 2, true); h.setUint16(34, 16, true);
  t(36, "data"); h.setUint32(40, data.byteLength, true);
  const out = new Uint8Array(44 + data.byteLength);
  out.set(new Uint8Array(h.buffer), 0);
  out.set(new Uint8Array(data.buffer), 44);
  return out.buffer;
}

describe("reading WAV files", () => {
  it("reads 16-bit stereo into one array per channel", () => {
    const r = readWav(pcm16(44_100, 2, [16_384, -16_384, 32_767, -32_768]));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.audio.rate).toBe(44_100);
    expect(r.audio.frames).toBe(2);
    expect([...r.audio.channels[0]!]).toEqual([0.5, 32_767 / 32_768]);
    expect([...r.audio.channels[1]!]).toEqual([-0.5, -1]);
  });

  it("reads back the float WAVs the recorder writes", () => {
    const h = wavHeader(48_000, 1, 3);
    const body = new Float32Array([0.25, -0.5, 1]);
    const bytes = new Uint8Array(44 + 12);
    bytes.set(h, 0);
    bytes.set(new Uint8Array(body.buffer), 44);
    const r = readWav(bytes.buffer);
    expect(r.ok && [...r.audio.channels[0]!]).toEqual([0.25, -0.5, 1]);
  });

  it("gives a plain reason for files it cannot read", () => {
    expect(readWav(new TextEncoder().encode("not audio at all").buffer as ArrayBuffer, "notes.txt")).toEqual({ ok: false, reason: "notes.txt is not a WAV file." });
  });

  it("reads only whole frames from a take that was cut short", () => {
    const b = pcm16(48_000, 2, [1, 2, 3, 4]);
    const r = readWav(b.slice(0, b.byteLength - 2));
    expect(r.ok && r.audio.frames).toBe(1);
  });
});

describe("peaks", () => {
  it("keeps the lowest and highest sample of each 64-sample block over all channels", () => {
    const a = new Float32Array(130);
    const b = new Float32Array(130);
    a[3] = 0.5;
    b[70] = -0.75;
    a[129] = 0.25;
    const p = computePeaks([a, b]);
    expect([...p]).toEqual([0, 0.5, -0.75, 0, 0, 0.25]);
    expect(peakRange(p, 0, 3)).toEqual([-0.75, 0.5]);
  });
});
