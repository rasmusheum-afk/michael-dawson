// The Library's lengths for files the project does not hold yet (owner's notes, 2026-12-10;
// docs/spec/panels/audio-library.md): read from the WAV header, never by decoding.
import { describe, expect, it } from "vitest";
import { wavFile } from "@md/audio";
import { wavSeconds } from "./workspace.ts";

describe("wavSeconds", () => {
  it("reads a WAV file's length from its header", () => {
    // 1.5 s of 24-bit stereo at 48 kHz: 72,000 frames of 6 bytes.
    const wav = wavFile(48000, 2, 24, new Uint8Array(72000 * 6));
    expect(wavSeconds(wav.buffer)).toBe(1.5);
    expect(wavSeconds(wavFile(44100, 1, 16, new Uint8Array(44100 * 2)).buffer)).toBe(1);
  });

  it("finds the data chunk after other chunks, and trusts no size past the file's end", () => {
    const wav = wavFile(48000, 1, 16, new Uint8Array(48000 * 2));
    // Put a 6-byte LIST chunk between fmt and data.
    const head = wav.slice(0, 36);
    const list = new Uint8Array([0x4c, 0x49, 0x53, 0x54, 6, 0, 0, 0, 1, 2, 3, 4, 5, 6]);
    const rest = wav.slice(36);
    const joined = new Uint8Array(head.length + list.length + rest.length);
    joined.set(head, 0);
    joined.set(list, head.length);
    joined.set(rest, head.length + list.length);
    expect(wavSeconds(joined.buffer)).toBe(1);
    // A file cut short: the data chunk's size says one second, only half of it is there.
    expect(wavSeconds(wav.slice(0, 44 + 48000).buffer)).toBe(0.5);
  });

  it("gives nothing for a file that is not a WAV", () => {
    expect(wavSeconds(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]).buffer)).toBeUndefined();
    expect(wavSeconds(new ArrayBuffer(4))).toBeUndefined();
  });
});
