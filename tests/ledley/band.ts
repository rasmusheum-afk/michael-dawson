// A small made-up session, written in the page into the browser's own storage: a MIDI file with a
// tune, chords and drums, and recordings of them by players who differ in timing, pitch and noise.
// The pickers then hand out those folders, so the app is driven as a person would.
export async function band({ bars = 8, copies = 1, few = false, bits = false, swing = 0 }: { bars?: number; copies?: number; few?: boolean; bits?: boolean; /** How much later than the straight MIDI, in beats, the drummers play every second eighth. */ swing?: number } = {}): Promise<void> {
  const RATE = 48_000;
  const SPB = 0.6;
  let seed = 7;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
  const gauss = () => Array.from({ length: 12 }, () => rnd() / 2).reduce((a, b) => a + b, 0);
  type N = [beat: number, beats: number, key: number];
  const tune: N[] = [];
  const chords: N[] = [];
  const drums: N[] = [];
  const roots = [60, 57, 53, 55, 60, 64, 53, 55];
  const steps = [0, 4, 7, 12, 11, 7, 4, 2];
  for (let bar = 0; bar < bars; bar++) {
    const r = roots[(bar + (bar >> 3)) % 8]!;
    const third = [57, 64].includes(r) ? 3 : 4;
    for (let i = 0; i < 4; i++) {
      if (!(bar % 4 === 3 && i > 1)) tune.push([bar * 4 + i, 0.9, 65 + ((steps[(bar * 3 + i * 5) % 8]! + bar) % 14)]);
      if (i % 2 === 0) for (const k of [0, third, 7, 12]) chords.push([bar * 4 + i, 1.7, r - 12 + k]);
      drums.push([bar * 4 + i, 0.1, i % 2 ? 38 : 36], [bar * 4 + i, 0.1, 42], [bar * 4 + i + 0.5, 0.1, 42]);
    }
  }
  const vlq = (n: number): number[] => (n < 128 ? [n] : [...vlq(n >> 7).map((x) => x | 128), n & 127]);
  const chunk = (id: string, d: number[]) => [...[...id].map((c) => c.charCodeAt(0)), d.length >>> 24, (d.length >> 16) & 255, (d.length >> 8) & 255, d.length & 255, ...d];
  const track = (name: string, ch: number, list: N[]) => {
    const ev = list.flatMap(([b, l, k]) => [[Math.round(b * 480), 0x90 | ch, k, 96], [Math.round((b + l) * 480), 0x80 | ch, k, 0]]).sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);
    const d = [0, 0xff, 3, name.length, ...[...name].map((c) => c.charCodeAt(0))];
    let at = 0;
    for (const [t, ...m] of ev) {
      d.push(...vlq(t! - at), ...m);
      at = t!;
    }
    return chunk("MTrk", [...d, 0, 0xff, 0x2f, 0]);
  };
  const mid = [...chunk("MThd", [0, 1, 0, 4, 1, 0xe0]), ...chunk("MTrk", [0, 0xff, 0x51, 3, 0x09, 0x27, 0xc0, 0, 0xff, 0x58, 4, 4, 2, 24, 8, 0, 0xff, 0x2f, 0]), ...track("Tune", 0, tune), ...track("Chords", 1, chords), ...track("Drums", 9, drums)];

  const play = (list: N[], o: { late?: number; loose?: number; sour?: number; noise?: number; skip?: number; drums?: boolean; soft?: number; secs?: number }) => {
    const x = new Float32Array(Math.round((o.secs ?? bars * 4 * SPB + 1.5 - (o.skip ?? 0)) * RATE));
    for (const [b, l, key] of list) {
      const a = Math.round((b * SPB - (o.skip ?? 0) + (o.late ?? 0) + (o.loose ?? 0) * gauss()) * RATE);
      const f = 440 * 2 ** ((key - 69 + ((o.sour ?? 0) * gauss()) / 100) / 12);
      const n = Math.round((o.drums ? 0.4 : l * SPB) * RATE);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const s = i / RATE;
        let v = 0;
        if (o.drums) {
          const w = rnd();
          lp += 0.3 * (w - lp);
          if (key === 36) v = Math.sin(2 * Math.PI * 55 * s) * Math.exp(-s / 0.1);
          else if (key === 38) v = (0.5 * Math.sin(2 * Math.PI * 190 * s) + lp) * Math.exp(-s / 0.07) * 0.8;
          else v = (w - lp) * Math.exp(-s / 0.02) * 0.35;
        } else {
          const e = Math.min(1, s / 0.02) * Math.min(1, (n - i) / (0.03 * RATE)) * (list === tune ? 1 : Math.exp(-s / 0.9));
          for (let h = 1; h < 14; h++) if (f * h < 20_000) v += (Math.sin(2 * Math.PI * f * h * s) * e) / h ** (1.1 + (o.soft ?? 0));
        }
        if (a + i >= 0 && a + i < x.length) x[a + i]! += v * 0.18;
      }
    }
    const g = 10 ** ((o.noise ?? -66) / 20);
    for (let i = 0; i < x.length; i++) x[i]! += g * rnd();
    return x;
  };
  const wav = (x: Float32Array) => {
    const v = new DataView(new ArrayBuffer(44 + x.length * 2));
    const s = (at: number, t: string) => [...t].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
    s(0, "RIFF");
    v.setUint32(4, 36 + x.length * 2, true);
    s(8, "WAVEfmt ");
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, RATE, true);
    v.setUint32(28, RATE * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    s(36, "data");
    v.setUint32(40, x.length * 2, true);
    x.forEach((q, i) => v.setInt16(44 + 2 * i, Math.max(-1, Math.min(1, q)) * 32_767, true));
    return v.buffer;
  };
  const root = await navigator.storage.getDirectory();
  const put = async (dir: FileSystemDirectoryHandle, name: string, data: BufferSource) => {
    const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await w.write(data);
    await w.close();
  };
  const rec = await root.getDirectoryHandle("Recordings", { create: true });
  const out = await root.getDirectoryHandle("Stems", { create: true });
  const midi = await root.getDirectoryHandle("MIDI", { create: true });
  await put(midi, "Night train.mid", new Uint8Array(mid));
  await put(midi, "Backing.wav", wav(play([...chords, ...drums.map(([b, l, k]): N => [b, l, k - 12])], { noise: -60 })));
  const names = async (d: FileSystemDirectoryHandle) => {
    const list: [string, FileSystemFileHandle][] = [];
    for await (const e of (d as unknown as { entries(): AsyncIterable<[string, FileSystemFileHandle]> }).entries()) list.push(e);
    return list;
  };
  const upper = chords.filter((_, i) => i % 4 > 1);
  const vox = ["Vokal 1", "lead vocals 2", "vox_3", "voacl 4", "Gesang 5", "voix 6", "vox 7", "sang 8"];
  for (const [i, n] of vox.slice(0, few ? 2 : 8).entries()) await put(rec, `${n}.wav`, wav(play(tune, { loose: 0.004 + 0.004 * i, sour: 3 + 4 * i, noise: -70 + 3 * i, skip: i % 3 === 1 ? 0.35 : 0, late: 0.02 * (i % 3), soft: 0.1 * (i % 4) })));
  for (let i = 0; i < (few ? 1 : 6); i++) await put(rec, `gitar ${i + 1}.wav`, wav(play(chords, { loose: 0.004 * i, noise: -68 + 2 * i, soft: 0.15 * (i % 3) })));
  for (let i = 0; i < (few ? 0 : 3); i++) await put(rec, `gitar top ${i + 1}.wav`, wav(play(upper, { loose: 0.005 * i })));
  for (let i = 0; i < (few ? 1 : 5); i++) await put(rec, `drumkit ${i + 1}.wav`, wav(play(drums.map(([b, l, k]): N => [b + (b % 1 ? swing : 0), l, k]), { loose: 0.003 * i, late: 0.012, drums: true })));
  if (bits) {
    // Two bars of the tune, and one bar of the drums, which fits every bar.
    await put(rec, "tune bit.wav", wav(play(tune.filter(([b]) => b >= 16 && b < 24), { skip: 16 * SPB, secs: 8 * SPB + 0.5, loose: 0.004 })));
    await put(rec, "drum loop.wav", wav(play(drums.filter(([b]) => b >= 8 && b < 12), { skip: 8 * SPB, secs: 4 * SPB, drums: true })));
  }
  // More files, made of the same ones.
  for (let k = 1; k < copies; k++) for (const [n, h] of [...(await names(rec))]) if (!/^\d+ /.test(n)) await put(rec, `${k} ${n}`, await (await h.getFile()).arrayBuffer());
  await put(rec, "rain.wav", wav(play([], { noise: -30 })));
  await put(rec, "broken.wav", new Uint8Array([1, 2, 3]));
  Object.assign(window, {
    showDirectoryPicker: async (o?: { id?: string }) => (o?.id === "kl-export" ? out : rec),
    showOpenFilePicker: async (o?: { id?: string }) => [await midi.getFileHandle(o?.id === "kl-backing" ? "Backing.wav" : "Night train.mid")],
  });
}

/** A written stem's samples, by channel. */
export async function stem(name: string): Promise<{ channels: number; rate: number; frames: number; rms: number[]; first: number }> {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("Stems");
  const v = new DataView(await (await (await dir.getFileHandle(name)).getFile()).arrayBuffer());
  const [channels, rate, bits] = [v.getUint16(22, true), v.getUint32(24, true), v.getUint16(34, true)];
  if (bits !== 24) throw new Error(`${bits} bits`);
  const frames = v.getUint32(40, true) / 3 / channels;
  const rms = Array.from({ length: channels }, () => 0);
  let first = -1;
  for (let i = 0; i < frames; i++) for (let c = 0; c < channels; c++) {
    const at = 44 + 3 * (i * channels + c);
    const x = ((v.getInt8(at + 2) << 16) | v.getUint16(at, true)) / 8_388_608;
    rms[c]! += x * x;
    if (first < 0 && Math.abs(x) > 0.01) first = i / rate;
  }
  return { channels, rate, frames, rms: rms.map((x) => Math.sqrt(x / frames)), first };
}
export async function stems(): Promise<string[]> {
  const out: string[] = [];
  for await (const n of (await (await navigator.storage.getDirectory()).getDirectoryHandle("Stems") as unknown as { keys(): AsyncIterable<string> }).keys()) out.push(n);
  return out.sort();
}
