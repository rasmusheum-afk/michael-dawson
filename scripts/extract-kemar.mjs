// Extract the KEMAR head-related set from the PAN+ demo (reference/demos/pan-channel-panner.html)
// into crates/modules/data/kemar.bin, which the engine embeds. Layout, little-endian: u32 n, then
// n f32 azimuths, n f32 elevations (degrees), n × 2 × 257 i8 magnitudes (half-dB steps, left then
// right ear, bins of a 512-point FFT at 48 kHz), n i16 interaural delays (1/32 samples at 48 kHz).
// Source data: the MIT Media Lab KEMAR measurements (Gardner and Martin, 1994), as the demo holds them.
import { readFileSync, writeFileSync } from "node:fs";
const html = readFileSync(new URL("../reference/demos/pan-channel-panner.html", import.meta.url), "utf8");
const line = html.split("\n").find((l) => l.startsWith("const HRTF_KEMAR="));
if (!line) throw new Error("The demo holds no HRTF_KEMAR.");
const raw = JSON.parse(line.slice("const HRTF_KEMAR=".length).replace(/;\s*$/, ""));
const db = Buffer.from(raw.db, "base64");
const itd = Buffer.from(raw.itd, "base64");
if (db.length !== raw.n * 2 * 257 || itd.length !== raw.n * 2) throw new Error("The set's sizes do not match.");
const out = Buffer.alloc(4 + raw.n * 8 + db.length + itd.length);
let o = out.writeUInt32LE(raw.n, 0);
for (const a of raw.az) o = out.writeFloatLE(a, o);
for (const e of raw.el) o = out.writeFloatLE(e, o);
db.copy(out, o);
itd.copy(out, o + db.length);
writeFileSync(new URL("../crates/modules/data/kemar.bin", import.meta.url), out);
console.log(`kemar.bin: ${raw.n} directions, ${out.length} bytes`);
