import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ICON_SVG, SEGNO_D } from "./brand.ts";

describe("the Dal Segno icon", () => {
  it("the local script serves the same icon as the page", () => {
    const serve = readFileSync(new URL("../serve.mjs", import.meta.url), "utf8");
    expect(serve).toContain("const ICON = `" + ICON_SVG + "`;");
  });
  it("sits on the macOS icon grid: an 824 tile on a 1024 canvas", () => {
    expect(ICON_SVG).toContain('viewBox="0 0 1024 1024"');
    expect(ICON_SVG).toContain('x="100" y="100" width="824" height="824"');
  });
  it("is the traced mark: the S and the two dots", () => {
    expect(SEGNO_D.match(/M/g)?.length).toBe(3);
  });
});
