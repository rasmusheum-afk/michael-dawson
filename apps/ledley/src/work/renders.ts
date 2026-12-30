// Rendered files in the browser's own storage: 24-bit mono, only from the first sound to the last.
// They are disposable: anything here can be made again from the recordings and the session.
const DIR = "renders";
const HEAD = 16;

const dir = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(DIR, { create: true });

/** Keep `x`, rounded to 24 bits with no dither: dither would fill the silence around a short
 *  recording and add up in a sum; it is for the finished stem alone. Resolves to the bytes kept. */
export async function keep(name: string, x: Float32Array): Promise<number> {
  const whole = (v: number) => Math.max(-8_388_608, Math.min(8_388_607, Math.round(v * 8_388_608)));
  let a = 0;
  let b = x.length;
  while (a < b && whole(x[a]!) === 0) a++;
  while (b > a && whole(x[b - 1]!) === 0) b--;
  const data = new Uint8Array(3 * (b - a));
  for (let i = a, j = 0; i < b; i++, j += 3) {
    const v = whole(x[i]!);
    data[j] = v;
    data[j + 1] = v >> 8;
    data[j + 2] = v >> 16;
  }
  const head = new DataView(new ArrayBuffer(HEAD));
  head.setUint32(0, 0x4b4c3234);
  head.setFloat64(8, a, true);
  const w = await (await (await dir()).getFileHandle(name, { create: true })).createWritable();
  try {
    await w.write(new Blob([head.buffer, data]));
    await w.close();
  } catch (e) {
    await w.abort().catch(() => {});
    if (e instanceof DOMException && e.name === "QuotaExceededError") throw new Error("The browser's storage is full. Free up space, or tick fewer boxes at a time.");
    throw e;
  }
  return HEAD + data.length;
}

export async function fetchRender(name: string): Promise<{ from: number; x: Float32Array<ArrayBuffer> }> {
  const buf = await (await (await (await dir()).getFileHandle(name)).getFile()).arrayBuffer();
  const v = new DataView(buf);
  if (buf.byteLength < HEAD || v.getUint32(0) !== 0x4b4c3234) throw new Error("A rendered file is damaged. Free up space, then render again.");
  const d = new Uint8Array(buf, HEAD);
  const x = new Float32Array(Math.floor(d.length / 3));
  for (let i = 0, j = 0; i < x.length; i++, j += 3) x[i] = ((d[j]! << 8) | (d[j + 1]! << 16) | (d[j + 2]! << 24)) / 2_147_483_648;
  return { from: v.getFloat64(8, true), x };
}

export async function kept(): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for await (const [name, h] of (await dir()).entries()) if (h.kind === "file") out.set(name, (await (h as FileSystemFileHandle).getFile()).size);
  return out;
}

export async function drop(names: Iterable<string>): Promise<void> {
  const d = await dir();
  for (const n of names) await d.removeEntry(n).catch(() => {});
}
