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
  const none = (n: number) => new Array<number>(n).fill(0);
  /** A frame of this length, and the start of the next. */
  const two = (head: number[], length: number) => [...head, ...none(length - head.length), ...head, 0, 0];
  const mp3 = two([0xff, 0xfb, 0x90, 0x64], 417);
  expect(at(mp3)).toBe(44_100);
  // Behind a tag whose picture is full of ones, and cut off in the middle of a frame.
  expect(at("ID3", [3, 0, 0, 0, 0, 1, 2], new Array(130).fill(0xff), mp3)).toBe(44_100);
  expect(at([1, 0xff, 0xf3, 0x84, 0x64, 7, 0xff, 0xf1, 0x4c, 0x80, 0], mp3)).toBe(44_100);
  expect(at(two([0xff, 0xf3, 0x84, 0x64], 192))).toBe(24_000);
  expect(at(two([0xff, 0xf1, 0x4c, 0x80, 12, 128], 100))).toBe(48_000);
  expect(at("fLaC", [0, 0, 0, 34, 16, 0, 16, 0, 0, 0, 0, 0, 0, 0, 0x0a, 0xc4, 0x42, 0xf0])).toBe(44_100);
  expect(at("OggS", none(24), "\u0001vorbis", [0, 0, 0, 0, 2, 0x80, 0x3e, 0, 0])).toBe(16_000);
  expect(at("OggS", none(24), "OpusHead", [1, 2])).toBe(48_000);
  expect(at("OggS", none(24), "\u007fFLAC", [1, 0, 0, 1], "fLaC", [0, 0, 0, 34, 16, 0, 16, 0, 0, 0, 0, 0, 0, 0, 0x0b, 0xb8, 0x02, 0xf0])).toBe(48_000);
  const m4a = (rate: number, clock: number) => at([0, 0, 0, 24], "ftypM4A ", none(9), "mdhd", none(12), [0, clock >> 16, clock >> 8 & 255, clock & 255], none(9), "mp4a", none(24), [rate >> 8, rate & 255, 0, 0]);
  expect(m4a(44_100, 44_100)).toBe(44_100);
  expect(m4a(0, 96_000)).toBe(96_000);
  expect(m4a(48_000, 96_000)).toBe(96_000);
  // Half the rate, for a decoder that adds the upper octave.
  expect(m4a(22_050, 22_050)).toBe(44_100);
  // A film's sound: two bytes that look like a frame stand somewhere in it.
  expect(at("\u001aE\u00df\u00a3", none(40), mp3)).toBeNull();
  expect(at("\u001aE\u00df\u00a3", none(40), "OpusHead", mp3)).toBe(48_000);
  for (const nothing of ["", "RIFF", "ID3", "fLaC", "OggS", "just some text and nothing more", "\u00ff\u00fb\u0090d"]) expect(at(nothing)).toBeNull();
});
