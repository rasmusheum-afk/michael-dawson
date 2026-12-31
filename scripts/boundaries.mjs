// The one-way package rule (build prompt section 4; docs/spec/systems/architecture.md).
// A package may import only the packages listed for it. The engine never imports the interface.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

/** Which workspace packages each package may import. "@md/engine-wasm" is the WebAssembly bindings. */
export const ALLOWED = {
  project: [],
  features: ["@md/project", "@md/engine-wasm"],
  graph: ["@md/project", "@md/engine-wasm"],
  audio: ["@md/project", "@md/graph"],
  // King Ledley's session, sorting and engine calls; its engine is its own crate. Chords and keys are
  // read as in Michael Dawson.
  ledley: ["@md/project"],
  ui: ["@md/project", "@md/features", "@md/graph", "@md/audio", "@md/engine-wasm"],
};

/** Third-party modules each package may import. Engine packages get none: they stay pure. */
export const EXTERNAL = {
  project: [],
  features: [],
  graph: [],
  audio: [],
  ledley: [],
  ui: ["react", "react-dom", "react/jsx-runtime", "react-dom/client"],
};

const IMPORT_RE = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|mts|js|mjs)$/.test(name)) out.push(p);
  }
  return out;
}

/** Returns a list of plain-language violations for the packages under root/packages. */
export function checkBoundaries(root) {
  const problems = [];
  for (const pkg of Object.keys(ALLOWED)) {
    const src = resolve(root, "packages", pkg, "src");
    let files;
    try { files = walk(src); } catch { continue; }
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(IMPORT_RE)) {
        const spec = m[1] ?? m[2] ?? m[3];
        const where = relative(root, file);
        if (spec.startsWith(".")) {
          const target = resolve(file, "..", spec);
          if (!target.startsWith(resolve(root, "packages", pkg) + sep)) {
            problems.push(`${where} reaches outside @md/${pkg} with "${spec}". Import the package by name instead.`);
          }
        } else if (spec.startsWith("node:") || spec === "vitest") {
          if (!/\.test\.tsx?$/.test(file)) problems.push(`${where} imports "${spec}", which only tests may use.`);
        } else if (spec.startsWith("@md/")) {
          if (!ALLOWED[pkg].includes(spec)) {
            problems.push(`${where} imports "${spec}", but @md/${pkg} may import only: ${ALLOWED[pkg].join(", ") || "nothing"}.`);
          }
        } else if (!EXTERNAL[pkg].some((e) => spec === e || spec.startsWith(e + "/"))) {
          problems.push(`${where} imports "${spec}", which @md/${pkg} may not use. Justify it in docs/decisions.md and add it to scripts/boundaries.mjs.`);
        }
      }
    }
  }
  return problems;
}
