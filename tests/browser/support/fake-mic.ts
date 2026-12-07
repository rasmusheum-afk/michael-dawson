// Writes the fake microphone for the recording tests: a 16-bit, 48 kHz stereo WAV holding a
// 375 Hz sine at half scale. 375 Hz is exactly 128 samples per cycle, so the file loops
// without a seam and any jump between neighbouring samples in a take means a lost piece.
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const FAKE_MIC = { rate: 48_000, hz: 375, amplitude: 0.5, channels: 2 } as const;

export function writeFakeMic(): string {
  const { rate, hz, amplitude, channels } = FAKE_MIC;
  const frames = rate; // one second, a whole number of cycles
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
  const dir = join(tmpdir(), "michael-dawson-e2e");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "fake-mic-375hz.wav");
  writeFileSync(path, Buffer.concat([h, data]));
  return path;
}
