// Audio files read in a worker: WAV through Michael Dawson's reader, AIFF here. Anything else is
// decoded by the browser on the page.
import { readWav } from "@md/audio";

export interface Audio {
  readonly rate: number;
  readonly channels: readonly Float32Array<ArrayBuffer>[];
}

export const PLAIN = /\.(wav|wave|bwf|aif|aiff|aifc)$/i;
export const AUDIO = /\.(wav|wave|bwf|aif|aiff|aifc|flac|mp3|m4a|aac|ogg|oga|opus|webm)$/i;

export function readPlain(bytes: ArrayBuffer, name: string): Audio {
  if (/\.aif[fc]?$/i.test(name)) return readAiff(bytes, name);
  const r = readWav(bytes, name);
  if (!r.ok) throw new Error(r.reason);
  return r.audio;
}

export function readAiff(bytes: ArrayBuffer, name = "The file"): Audio {
  const v = new DataView(bytes);
  const tag = (i: number) => (i + 4 <= v.byteLength ? String.fromCharCode(v.getUint8(i), v.getUint8(i + 1), v.getUint8(i + 2), v.getUint8(i + 3)) : "");
  if (tag(0) !== "FORM" || !/^AIF[FC]$/.test(tag(8))) throw new Error(`${name} is not an AIFF file.`);
  let [channels, frames, bits, rate, form] = [0, 0, 0, 0, "NONE"];
  let data = -1;
  let size = 0;
  for (let at = 12; at + 8 <= v.byteLength; ) {
    const n = v.getUint32(at + 4);
    const b = at + 8;
    if (tag(at) === "COMM" && b + 18 <= v.byteLength) {
      channels = v.getUint16(b);
      frames = v.getUint32(b + 2);
      bits = v.getUint16(b + 6);
      // An 80-bit float; the first 32 bits of its mantissa are plenty for a rate.
      rate = v.getUint32(b + 10) * 2 ** ((v.getUint16(b + 8) & 0x7fff) - 16383 - 31);
      if (tag(8) === "AIFC") form = tag(b + 18);
    } else if (tag(at) === "SSND") {
      data = b + 8 + v.getUint32(b);
      size = Math.min(b + n, v.byteLength) - data;
    }
    at = b + n + (n % 2);
  }
  const float = /^fl32$/i.test(form);
  const little = form === "sowt";
  if (!channels || !(rate > 0) || data < 0) throw new Error(`${name} has no audio data.`);
  if (!(float || ["NONE", "twos", "in24", "in32"].includes(form) || little) || ![8, 16, 24, 32].includes(bits)) throw new Error(`${name} uses an AIFF encoding this version cannot read (${form.trim()}, ${bits} bit).`);
  const step = bits / 8;
  frames = Math.min(frames, Math.floor(size / (step * channels)));
  const out = Array.from({ length: channels }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) for (let c = 0; c < channels; c++) {
    const at = data + (i * channels + c) * step;
    out[c]![i] = float ? v.getFloat32(at) : bits === 8 ? v.getInt8(at) / 128 : bits === 16 ? v.getInt16(at, little) / 32_768
      : bits === 24 ? ((little ? (v.getInt8(at + 2) << 16) | v.getUint16(at, true) : (v.getInt8(at) << 16) | v.getUint16(at + 1)) / 8_388_608) : v.getInt32(at, little) / 2_147_483_648;
  }
  return { rate: Math.round(rate), channels: out };
}

/** A WAV file from interleaved samples. */
export function wavFile(data: Uint8Array<ArrayBuffer>, bits: 16 | 24 | 32, channels: 1 | 2, rate: number): Blob {
  const h = new DataView(new ArrayBuffer(44));
  const text = (at: number, s: string) => [...s].forEach((c, i) => h.setUint8(at + i, c.charCodeAt(0)));
  const pad = data.length % 2;
  if (data.length + 36 + pad > 0xffff_ffff) throw new Error("The stem is longer than a WAV file can hold.");
  text(0, "RIFF");
  h.setUint32(4, 36 + data.length + pad, true);
  text(8, "WAVEfmt ");
  h.setUint32(16, 16, true);
  h.setUint16(20, bits === 32 ? 3 : 1, true);
  h.setUint16(22, channels, true);
  h.setUint32(24, rate, true);
  h.setUint32(28, (rate * channels * bits) / 8, true);
  h.setUint16(32, (channels * bits) / 8, true);
  h.setUint16(34, bits, true);
  text(36, "data");
  h.setUint32(40, data.length, true);
  return new Blob([h.buffer, data, new Uint8Array(pad)], { type: "audio/wav" });
}
