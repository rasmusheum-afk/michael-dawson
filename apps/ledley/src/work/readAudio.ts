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

const AAC = [96_000, 88_200, 64_000, 48_000, 44_100, 32_000, 24_000, 22_050, 16_000, 12_000, 11_025, 8_000, 7_350];
const KBPS = [[0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]] as const;

/** The rate a compressed file was made at, read from its header: MP3, FLAC, Ogg, MP4 and bare AAC.
 *  Null where that is not understood. */
export function rateOf(bytes: ArrayBuffer): number | null {
  const b = new Uint8Array(bytes);
  const v = new DataView(bytes);
  const has = (i: number, n: number) => i >= 0 && i + n <= b.length;
  /** Where these letters stand first, from `i` on and before `end`; -1: nowhere. */
  const find = (word: string, i: number, end = b.length) => {
    const w = [...word].map((c) => c.charCodeAt(0));
    for (; i + w.length <= Math.min(end, b.length); i++) if (b[i] === w[0] && w.every((c, k) => b[i + k] === c)) return i;
    return -1;
  };
  const is = (word: string, i = 0) => find(word, i, i + word.length) === i;
  const sane = (r: number) => (r >= 8_000 && r <= 384_000 ? r : null);
  // Low-rate AAC may hold its upper octave apart, which gives twice the rate it says.
  const twice = (r: number) => (r <= 24_000 ? 2 * r : r);
  // A tag with the song's name and picture comes first in many; its length is written in sevens of bits.
  const at = is("ID3") && has(6, 4) ? 10 + [6, 7, 8, 9].reduce((n, k) => n * 128 + (b[k]! & 127), 0) : 0;
  if (is("\x1aE\xdf\xa3")) return find("OpusHead", 0, 4096) > 0 ? 48_000 : null;
  if (is("OggS")) {
    if (find("OpusHead", 0, 200) > 0) return 48_000;
    const [i, k] = [find("\x01vorbis", 0, 200), find("fLaC", 0, 200)];
    return sane(i > 0 && has(i + 12, 4) ? v.getUint32(i + 12, true) : k > 0 && has(k + 18, 4) ? v.getUint32(k + 18) >>> 12 : 0);
  }
  if (is("fLaC", at) && has(at + 18, 4)) return sane(v.getUint32(at + 18) >>> 12);
  if (is("ftyp", 4)) {
    // The clock of its sound, which stands before it, is its rate, and the only place for one over 65 535.
    const clock = (end: number) => {
      let r = 0;
      for (let k = find("mdhd", 4, end); k > 0; k = find("mdhd", k + 1, end)) if (b[k + 4] === 0 && has(k + 16, 4)) r = v.getUint32(k + 16);
      return AAC.includes(r) ? r : 0;
    };
    // The table of contents may lie at the end, behind sound in which the same letters can stand.
    for (let i = find("mp4a", 4); i > 0 && has(i + 28, 2); i = find("mp4a", i + 1)) {
      const r = Math.max(v.getUint16(i + 28), clock(i));
      if (AAC.includes(r)) return twice(r);
    }
    return clock(b.length) || null;
  }
  /** The rate and length of the frame that starts here. A frame's first bits are eleven ones, or twelve
   *  and two zeros for AAC. */
  const frame = (i: number): readonly [number, number] | null => {
    if (!has(i, 6) || b[i] !== 0xff) return null;
    const [c, d] = [b[i + 1]!, b[i + 2]!];
    if ((c & 0xf6) === 0xf0) return AAC[d >> 2 & 15] ? [AAC[d >> 2 & 15]!, (b[i + 3]! & 3) << 11 | b[i + 4]! << 3 | b[i + 5]! >> 5] : null;
    const made = c >> 3 & 3;
    if ((c & 0xe6) !== 0xe2 || made === 1 || d >> 4 === 15 || d >> 4 === 0 || (d >> 2 & 3) === 3) return null;
    const rate = [44_100, 48_000, 32_000][d >> 2 & 3]! / (made === 3 ? 1 : made === 2 ? 2 : 4);
    return [rate, Math.floor(((made === 3 ? 144_000 : 72_000) * KBPS[made === 3 ? 0 : 1][d >> 4]!) / rate) + (d >> 1 & 1)];
  };
  // Such bits stand elsewhere too: only a frame that another follows counts.
  for (let i = at; i < Math.min(b.length, at + (1 << 20)); i++) {
    const f = frame(i);
    if (f && f[1] > 6 && frame(i + f[1])?.[0] === f[0]) return (b[i + 1]! & 6) === 0 ? twice(f[0]) : f[0];
  }
  return null;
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
