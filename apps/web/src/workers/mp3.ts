// MP3 through LAME 3.100 compiled to WebAssembly (the wasm-media-encoders package), carried inside
// the app's one file, so it works offline like everything else. The readings and the hash are the
// render's, before encoding (docs/spec/panels/export.md).
import { createEncoder } from "wasm-media-encoders";
import lameUrl from "wasm-media-encoders/wasm/mp3?url&inline";

/** The most MP3 allows: what a file sent to someone should lose least. */
export const MP3_BITRATE = 320;

/** The bytes of an inlined asset. Read here, since the page's policy allows no fetch at all. */
function bytesOf(dataUrl: string): Uint8Array<ArrayBuffer> {
  const text = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

/** The rate the file is written at: MP3 stops at 48 kHz, so a higher project rate is halved until
 *  it fits. */
export function mp3Rate(rate: number): 44100 | 48000 {
  let r = rate;
  while (r > 48_000) r /= 2;
  return r === 44_100 ? 44_100 : 48_000;
}

/** Encode a mono (`r` null) or stereo render at `rate` to an MP3 file. */
export async function encodeMp3(l: Float32Array, r: Float32Array | null, rate: number): Promise<Uint8Array<ArrayBuffer>> {
  const enc = await createEncoder("audio/mpeg", bytesOf(lameUrl));
  enc.configure({ sampleRate: rate, channels: r ? 2 : 1, bitrate: MP3_BITRATE, outputSampleRate: mp3Rate(rate) });
  const parts: Uint8Array[] = [];
  const step = 1 << 16;
  // Each call returns a view into the encoder's memory, so it is copied out.
  for (let at = 0; at < l.length; at += step) parts.push(enc.encode(r ? [l.subarray(at, at + step), r.subarray(at, at + step)] : [l.subarray(at, at + step)]).slice());
  parts.push(enc.finalize().slice());
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
