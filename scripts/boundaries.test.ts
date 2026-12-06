import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain JavaScript module without types
import { checkBoundaries } from "./boundaries.mjs";

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "md-bounds-"));
  for (const [path, text] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, text);
  }
  return root;
}

describe("package boundaries", () => {
  it("hold in the real repository", () => {
    expect(checkBoundaries(process.cwd())).toEqual([]);
  });

  it("fail when an engine package imports the interface", () => {
    const root = fixture({ "packages/graph/src/bad.ts": `import { Deck } from "@md/ui";\n` });
    expect(checkBoundaries(root).join("\n")).toMatch(/@md\/graph may import only/);
  });

  it("fail when an engine package imports React", () => {
    const root = fixture({ "packages/audio/src/bad.ts": `import React from "react";\n` });
    expect(checkBoundaries(root).join("\n")).toMatch(/may not use/);
  });

  it("fail when a package reaches into another by path", () => {
    const root = fixture({ "packages/project/src/bad.ts": `export * from "../../ui/src/index.ts";\n` });
    expect(checkBoundaries(root).join("\n")).toMatch(/reaches outside/);
  });

  it("allow the interface to import the engine", () => {
    const root = fixture({ "packages/ui/src/ok.ts": `import { PACKAGE } from "@md/graph";\nimport React from "react";\n` });
    expect(checkBoundaries(root)).toEqual([]);
  });
});
