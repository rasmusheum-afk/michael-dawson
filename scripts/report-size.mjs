// The release build prints a size breakdown by part (draft p. 8). Phase 1 splits it by
// part (code, styles, fonts, WebAssembly); for now it reports the whole file and checks it is alone.
import { readdirSync, statSync } from "node:fs";
import { dirname, basename } from "node:path";
const file = process.argv[2];
const dir = dirname(file);
const others = readdirSync(dir).filter((f) => f !== basename(file));
if (others.length) {
  console.error(`The build must write one file, but ${dir} also holds: ${others.join(", ")}`);
  process.exit(1);
}
console.log(`${file}: ${(statSync(file).size / 1024).toFixed(1)} KiB, one file.`);
