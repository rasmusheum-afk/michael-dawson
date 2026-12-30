import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { ICON_SVG } from "./brand.ts";

it("the local script's icon is the app's", () => {
  expect(readFileSync(new URL("../serve.mjs", import.meta.url), "utf8")).toContain(ICON_SVG);
});
