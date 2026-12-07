// Reading WAV files for import (docs/spec/panels/audio-library.md; build prompt §6). PCM 8, 16,
// 24 and 32 bit and 32/64-bit float, plain or extensible headers. Anything read from disk is
// narrowed here: a file that is not a WAV this reader knows gets a plain reason, never a throw.

export interface WavAudio {
  readonly rate: number;
  readonly channels: readonly Float32Array<ArrayBuffer>[];
  readonly frames: number;
}

export type WavRead = { readonly ok: true; readonly audio: WavAudio } | { readonly ok: false; readonly reason: string };

const PCM = 1;
const FLOAT = 3;
const EXTENSIBLE = 0xfffe;

function tag(v: DataView, at: number): string {
  return String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));
}

export function readWav(bytes: ArrayBuffer, name = "The file"): WavRead {
  const v = new DataView(bytes);
  if (bytes.byteLength < 12 || tag(v, 0) !== "RIFF" || tag(v, 8) !== "WAVE") return { ok: false, reason: `${name} is not a WAV file.` };
  let format = 0;
  let channels = 0;
  let rate = 0;
  let bits = 0;
  let dataAt = -1;
  let dataBytes = 0;
  for (let at = 12; at + 8 <= bytes.byteLength; ) {
    const id = tag(v, at);
    const size = v.getUint32(at + 4, true);
    const body = at + 8;
    if (id === "fmt " && size >= 16 && body + 16 <= bytes.byteLength) {
      format = v.getUint16(body, true);
      channels = v.getUint16(body + 2, true);
      rate = v.getUint32(body + 4, true);
      bits = v.getUint16(body + 14, true);
      if (format === EXTENSIBLE && size >= 26) format = v.getUint16(body + 24, true);
    } else if (id === "data") {
      dataAt = body;
      // A take cut short may claim more than it holds; read what is there (whole frames only).
      dataBytes = Math.min(size, bytes.byteLength - body);
      break;
    }
    at = body + size + (size % 2);
  }
  if (channels === 0 || rate === 0) return { ok: false, reason: `${name} has no format description.` };
  if (dataAt < 0) return { ok: false, reason: `${name} has no audio data.` };
  const okFormat = (format === PCM && [8, 16, 24, 32].includes(bits)) || (format === FLOAT && (bits === 32 || bits === 64));
  if (!okFormat) return { ok: false, reason: `${name} uses a WAV encoding this version cannot read (format ${format}, ${bits} bit).` };
  const step = bits / 8;
  const frames = Math.floor(dataBytes / (step * channels));
  const out = Array.from({ length: channels }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const at = dataAt + (i * channels + c) * step;
      let x: number;
      if (format === FLOAT) x = bits === 32 ? v.getFloat32(at, true) : v.getFloat64(at, true);
      else if (bits === 8) x = (v.getUint8(at) - 128) / 128;
      else if (bits === 16) x = v.getInt16(at, true) / 32_768;
      else if (bits === 24) x = (((v.getUint8(at + 2) << 24) | (v.getUint8(at + 1) << 16) | (v.getUint8(at) << 8)) >> 8) / 8_388_608;
      else x = v.getInt32(at, true) / 2_147_483_648;
      out[c]![i] = x;
    }
  }
  return { ok: true, audio: { rate, channels: out, frames } };
}
