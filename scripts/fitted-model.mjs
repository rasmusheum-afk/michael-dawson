// Pack the fitted rider's trees (reference/fitted-rider/model.json) for the engine: nine bytes a
// node, so the one-file build carries 92 KiB of model and not 360 KiB of text. Run it when the
// model is refitted: `node scripts/fitted-model.mjs`. A test compares the packed file with the JSON.
//
// Little-endian: u32 nodes, u32 trees, f64 base, u32 roots[trees], then per node an i8 feature
// (-1 a leaf) and 8 bytes: a leaf's f64 value, or a split's f32 threshold, u16 left, u16 right.
import { readFileSync, writeFileSync } from "node:fs";

export function packModel(m) {
  const n = m.feat.length;
  const head = 16 + 4 * m.root.length;
  const v = new DataView(new ArrayBuffer(head + 9 * n));
  v.setUint32(0, n, true);
  v.setUint32(4, m.root.length, true);
  v.setFloat64(8, m.base, true);
  m.root.forEach((r, i) => v.setUint32(16 + 4 * i, r, true));
  for (let i = 0; i < n; i++) {
    const at = head + 9 * i;
    v.setInt8(at, m.feat[i]);
    if (m.feat[i] < 0) {
      v.setFloat64(at + 1, m.val[i], true);
      continue;
    }
    if (Math.fround(m.thr[i]) !== m.thr[i]) throw new Error(`Threshold ${i} does not fit 32 bits.`);
    v.setFloat32(at + 1, m.thr[i], true);
    v.setUint16(at + 5, m.left[i], true);
    v.setUint16(at + 7, m.right[i], true);
  }
  return new Uint8Array(v.buffer);
}

if (process.argv[1]?.endsWith("fitted-model.mjs")) {
  const m = JSON.parse(readFileSync("reference/fitted-rider/model.json", "utf8"));
  const b = packModel(m);
  writeFileSync("crates/modules/data/fitted-rider-1.bin", b);
  console.log(`${m.version}: ${m.root.length} trees, ${m.feat.length} nodes, ${b.length} bytes`);
}
