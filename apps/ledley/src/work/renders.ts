// Rendered files in the browser's own storage: 24-bit mono, only from the first sound to the last.
// They are disposable: anything here can be made again from the recordings and the session.
const DIR = "renders";
const HEAD = 16;

const dir = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(DIR, { create: true });

/** `data` is 24-bit little endian for the whole length. Resolves to the bytes kept. */
export async function keep(name: string, data: Uint8Array<ArrayBuffer>): Promise<number> {
  let a = 0;
  let b = data.length;
  while (a < b && data[a] === 0) a++;
  while (b > a && data[b - 1] === 0) b--;
  a -= a % 3;
  b += (3 - (b % 3)) % 3;
  const head = new DataView(new ArrayBuffer(HEAD));
  head.setUint32(0, 0x4b4c3234);
  head.setFloat64(8, a / 3, true);
  const w = await (await (await dir()).getFileHandle(name, { create: true })).createWritable();
  try {
    await w.write(new Blob([head.buffer, data.subarray(a, b)]));
    await w.close();
  } catch (e) {
    await w.abort().catch(() => {});
    if (e instanceof DOMException && e.name === "QuotaExceededError") throw new Error("The browser's storage is full. Free up space, or tick fewer boxes at a time.");
    throw e;
  }
  return HEAD + b - a;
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
