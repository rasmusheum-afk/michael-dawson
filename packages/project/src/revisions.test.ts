import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseProjectFile, PROJECT_FORMAT } from "./index.ts";

// Version 8, the owner's list: one saved project from each MD revision, saved by that revision's
// own build, opens in this one (the browser test also plays and exports each).
const DIR = new URL("../../../tests/fixtures/revisions/", import.meta.url);

describe("projects saved by every earlier revision", () => {
  for (const f of readdirSync(DIR).filter((x) => x.endsWith(".json")).sort()) {
    it(`reads ${f} and brings it forward to format ${PROJECT_FORMAT}`, () => {
      const text = readFileSync(new URL(f, DIR), "utf8");
      const was = (JSON.parse(text) as { project: { format: number } }).project.format;
      const r = parseProjectFile(text);
      if (!r.ok) throw new Error(r.reason);
      expect(r.value.project.format).toBe(PROJECT_FORMAT);
      expect(r.migrated[0] ?? PROJECT_FORMAT).toBe(was);
      expect(r.value.project.tracks.map((t) => t.name)).toEqual(["Bass", "Keys"]);
      expect(r.value.project.tracks[0]!.modules.map((m) => m.kind)).toEqual(["eq"]);
    });
  }
});
