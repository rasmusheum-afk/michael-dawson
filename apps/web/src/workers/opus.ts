// Opus through the browser's WebCodecs AudioEncoder (build prompt §11: the route MDN's codec
// guidance recommends), packed into an Ogg Opus file by @md/audio. The encoder is the browser's,
// so the bytes can differ between browsers; the readings and the hash are the render's.
import { oggOpusFile, opusHead } from "@md/audio";

export const OPUS_BITRATE = 160_000;

/** Encode stereo float audio at `rate` to an Ogg Opus file. Throws in words when the browser
 *  cannot. */
export async function encodeOpus(l: Float32Array, r: Float32Array, rate: number, bitrate = OPUS_BITRATE): Promise<Uint8Array<ArrayBuffer>> {
  const g = globalThis as unknown as { AudioEncoder?: typeof AudioEncoder };
  if (!g.AudioEncoder) throw new Error("This browser has no audio encoder (WebCodecs), so Opus is not available here. WAV always is.");
  const config: AudioEncoderConfig = { codec: "opus", sampleRate: rate, numberOfChannels: 2, bitrate };
  const ok = await g.AudioEncoder.isConfigSupported(config).catch(() => ({ supported: false }));
  if (!ok.supported) throw new Error(`This browser cannot encode Opus at ${rate} Hz. WAV always works.`);
  const packets: { data: Uint8Array; samples48: number }[] = [];
  // Set from the encoder's callback, so kept in an object TypeScript does not narrow.
  const got: { head: Uint8Array | null } = { head: null };
  let failed: unknown = null;
  const enc = new g.AudioEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      packets.push({ data, samples48: Math.round(((chunk.duration ?? 20_000) * 48) / 1000) });
      const d = meta?.decoderConfig?.description;
      if (!got.head && d) got.head = new Uint8Array(ArrayBuffer.isView(d) ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d);
    },
    error: (e) => {
      failed = e;
    },
  });
  enc.configure(config);
  const n = l.length;
  const step = rate; // one second per frame
  for (let at = 0; at < n; at += step) {
    const k = Math.min(step, n - at);
    const data = new Float32Array(k * 2);
    data.set(l.subarray(at, at + k), 0);
    data.set(r.subarray(at, at + k), k);
    const frame = new AudioData({ format: "f32-planar", sampleRate: rate, numberOfFrames: k, numberOfChannels: 2, timestamp: Math.round((at * 1e6) / rate), data });
    enc.encode(frame);
    frame.close();
  }
  await enc.flush();
  enc.close();
  if (failed) throw new Error(`The Opus encoder stopped: ${failed instanceof Error ? failed.message : String(failed)}`);
  const head = got.head;
  const h: Uint8Array = head && head.length >= 19 && String.fromCharCode(...head.subarray(0, 8)) === "OpusHead" ? head : opusHead(2, 312, rate);
  return oggOpusFile(h, packets, Math.round((n * 48_000) / rate));
}
