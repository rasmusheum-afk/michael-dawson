// The folder the owner unzips and starts: the built file, the local script, two starters, a READ ME
// and the licences of the two networks inside. Usage: node apps/ledley/pack.mjs <folder>
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(process.argv[2] ?? ".", "King-Ledley");
mkdirSync(out, { recursive: true });
copyFileSync(join(here, "dist/king-ledley.html"), join(out, "king-ledley.html"));
copyFileSync(join(here, "serve.mjs"), join(out, "serve.mjs"));
copyFileSync(join(here, "../../crates/ledley/voice/LICENCES.txt"), join(out, "LICENCES.txt"));
const build = /name="md-build" content="([^"]*)"/.exec(readFileSync(join(out, "king-ledley.html"), "utf8"))?.[1] ?? "unknown";
writeFileSync(join(out, "Start King Ledley.command"), `#!/bin/bash
# Double-click to start King Ledley on a Mac. Keep this window open while you use it.
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Install it from https://nodejs.org (the LTS button), then double-click this file again."
  read -n 1 -s -r -p "Press any key to close."
  exit 1
fi
node serve.mjs king-ledley.html 4183 --open
`, { mode: 0o755 });
writeFileSync(join(out, "Start King Ledley.bat"), `@echo off
REM Double-click to start King Ledley on Windows. Keep this window open while you use it.
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install it from https://nodejs.org ^(the LTS button^), then double-click this file again.
  pause
  exit /b 1
)
node serve.mjs king-ledley.html 4183 --open
`.replace(/\n/g, "\r\n"));
writeFileSync(join(out, "READ ME.txt"), `King Ledley (${build})

1. It needs Node.js, as Michael Dawson does. If he starts on this computer, so does King Ledley. Otherwise install it once from https://nodejs.org (the LTS button).
2. Mac: double-click "Start King Ledley.command". If macOS says it cannot be opened, right-click it, choose Open, then Open again.
   Windows: double-click "Start King Ledley.bat". If Windows warns you, choose More info, then Run anyway.
3. A window with text stays open: that is the local script. Keep it open, and close it to stop.
4. Chrome opens http://127.0.0.1:4183/. If another browser opens, copy that address into Chrome or Edge.
5. Michael Dawson can run at the same time. The two share nothing.
6. Press H in any room for what it does and its keys.
7. The flag "Potential AI voice" uses NISQA, which may not be used commercially. LICENCES.txt says more.
`);
console.log(out);
