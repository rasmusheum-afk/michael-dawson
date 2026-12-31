import { expect, it } from "vitest";
import { rateOf, readPlain, wavFile } from "./readAudio.ts";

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

it("finds the rate compressed files were made at", () => {
  const at = (...b: (string | number[])[]) => rateOf(new Uint8Array(b.flatMap((x) => (typeof x === "string" ? [...Buffer.from(x, "latin1")] : x))).buffer);
  const tag = [3, 0, 0, 0, 0, 1, 2, ...new Array(130).fill(0xff)];
  // MPEG-1 at 44.1 kHz behind a tag of 130 bytes that would itself pass for frames; MPEG-2 at 24.
  expect(at("ID3", tag, [0, 0xff, 0xfb, 0x90, 0x64])).toBe(44_100);
  expect(at([0xff, 0xf3, 0x84, 0x64])).toBe(24_000);
  expect(at([0xff, 0xf1, 0x4c, 0x80])).toBe(48_000);
  expect(at("fLaC", [0, 0, 0, 34, 16, 0, 16, 0, 0, 0, 0, 0, 0, 0, 0x0a, 0xc4, 0x42, 0xf0])).toBe(44_100);
  expect(at("OggS", new Array(24).fill(0), "\u0001vorbis", [0, 0, 0, 0, 2, 0x80, 0x3e, 0, 0])).toBe(16_000);
  expect(at("OggS", new Array(24).fill(0), "OpusHead", [1, 2])).toBe(48_000);
  expect(at([0, 0, 0, 24], "ftypM4A ", new Array(60).fill(0), "mp4a", new Array(24).fill(0), [0xac, 0x44, 0, 0, 0])).toBe(44_100);
  for (const nothing of ["", "RIFF", "ID3", "fLaC", "OggS", "just some text and nothing more"]) expect(at(nothing)).toBeNull();
});
