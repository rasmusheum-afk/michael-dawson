import { expect, it } from "vitest";
import { readPlain, wavFile } from "./readAudio.ts";

it("reads back the WAV files it writes, and AIFF", async () => {
  const s = new Int16Array([0, 100, -32_768, 32_767]);
  const w = readPlain(await wavFile(new Uint8Array(s.buffer), 16, 2, 48_000).arrayBuffer(), "a.wav");
  expect([w.rate, w.channels.length, w.channels[1]![0]]).toEqual([48_000, 2, 100 / 32_768]);
  // FORM AIFF, COMM: one channel, 2 frames, 24 bit, 44 100 Hz; SSND.
  const comm = [0, 1, 0, 0, 0, 2, 0, 24, 0x40, 0x0e, 0xac, 0x44, 0, 0, 0, 0, 0, 0];
  const body = [...Buffer.from("AIFFCOMM"), 0, 0, 0, 18, ...comm, ...Buffer.from("SSND"), 0, 0, 0, 14, 0, 0, 0, 0, 0, 0, 0, 0, 0x40, 0, 0, 0xc0, 0, 0];
  const a = readPlain(new Uint8Array([...Buffer.from("FORM"), 0, 0, 0, body.length, ...body]).buffer, "b.aif");
  expect([a.rate, [...a.channels[0]!]]).toEqual([44_100, [0.5, -0.5]]);
  expect(() => readPlain(new ArrayBuffer(4), "c.wav")).toThrow("c.wav");
});
