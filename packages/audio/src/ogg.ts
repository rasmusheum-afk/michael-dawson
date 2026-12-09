// Ogg Opus files (RFC 3533, RFC 7845) from the Opus packets a WebCodecs AudioEncoder makes: the
// identification header, the comment header, then one audio packet per page. The last page's
// granule position trims the encoder's padding, so a player returns exactly the rendered length.

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[i] = r >>> 0;
  }
  return t;
})();

/** Ogg's CRC-32 (polynomial 0x04c11db7, not reflected, starting at 0). */
export function oggCrc(b: Uint8Array): number {
  let c = 0;
  for (let i = 0; i < b.length; i++) c = ((c << 8) ^ CRC[((c >>> 24) ^ b[i]!) & 0xff]!) >>> 0;
  return c >>> 0;
}

/** One Ogg page holding one packet (which may run over 255-byte segments). */
function page(packet: Uint8Array, granule: bigint, serial: number, seq: number, flags: number): Uint8Array {
  const segs: number[] = [];
  let left = packet.length;
  while (left >= 255) {
    segs.push(255);
    left -= 255;
  }
  segs.push(left);
  if (segs.length > 255) throw new RangeError("An Opus packet is too long for one Ogg page.");
  const out = new Uint8Array(27 + segs.length + packet.length);
  const v = new DataView(out.buffer);
  out.set([0x4f, 0x67, 0x67, 0x53], 0); // "OggS"
  v.setUint8(4, 0);
  v.setUint8(5, flags);
  v.setBigUint64(6, granule, true);
  v.setUint32(14, serial, true);
  v.setUint32(18, seq, true);
  v.setUint32(22, 0, true);
  v.setUint8(26, segs.length);
  out.set(segs, 27);
  out.set(packet, 27 + segs.length);
  v.setUint32(22, oggCrc(out), true);
  return out;
}

/** The OpusHead for `channels` (1 or 2) at `inputRate`, with `preSkip` samples at 48 kHz. */
export function opusHead(channels: number, preSkip: number, inputRate: number): Uint8Array {
  const h = new Uint8Array(19);
  const v = new DataView(h.buffer);
  h.set([...new TextEncoder().encode("OpusHead")], 0);
  v.setUint8(8, 1);
  v.setUint8(9, channels);
  v.setUint16(10, preSkip, true);
  v.setUint32(12, inputRate, true);
  v.setInt16(16, 0, true);
  v.setUint8(18, 0);
  return h;
}

/** A whole Ogg Opus file. `head` is the encoder's OpusHead (or one from `opusHead`); `packets`
 *  are the audio packets in order with their lengths at 48 kHz; `samples48` is the length to keep,
 *  at 48 kHz, after the pre-skip. */
export function oggOpusFile(head: Uint8Array, packets: readonly { readonly data: Uint8Array; readonly samples48: number }[], samples48: number, serial = 0x4d44_4157): Uint8Array<ArrayBuffer> {
  const preSkip = new DataView(head.buffer, head.byteOffset, head.byteLength).getUint16(10, true);
  const vendor = new TextEncoder().encode("Michael Dawson");
  const tags = new Uint8Array(8 + 4 + vendor.length + 4);
  tags.set([...new TextEncoder().encode("OpusTags")], 0);
  new DataView(tags.buffer).setUint32(8, vendor.length, true);
  tags.set(vendor, 12);
  const pages: Uint8Array[] = [page(head, 0n, serial, 0, 0x02), page(tags, 0n, serial, 1, 0)];
  const end = BigInt(preSkip + samples48);
  let g = BigInt(preSkip);
  packets.forEach((p, i) => {
    g += BigInt(p.samples48);
    const last = i === packets.length - 1;
    pages.push(page(p.data, last ? (end < g ? end : g) : g, serial, i + 2, last ? 0x04 : 0));
  });
  const out = new Uint8Array(pages.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of pages) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
