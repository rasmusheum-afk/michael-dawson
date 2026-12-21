import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Readable type (owner's list for version 8): every plum token used for text meets WCAG AA
// (4.5:1) against every surface it is drawn on, and the outline that draws a control meets the
// 3:1 asked of a control's edge.

const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");
const tok = new Map([...css.matchAll(/--(md-[a-z0-9-]+):\s*(#[0-9A-Fa-f]{6})/g)].map((m) => [m[1]!, m[2]!]));
const lum = (h: string) => {
  const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
};
const ratio = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const SURFACES = ["md-bg", "md-surface-1", "md-surface-2", "md-surface-3", "md-lane", "md-master-bg", "md-group-bg", "md-aux-bg"];
const TEXT = ["md-text", "md-text-2", "md-text-3", "md-text-dim", "md-red", "md-amber", "md-gold", "md-orange", "md-blue", "md-teal", "md-green", "md-pink", "md-purple", "md-cyan", "md-group"];

describe("plum tokens against WCAG AA", () => {
  for (const t of TEXT) {
    it(`${t} reads at 4.5:1 or more on every surface`, () => {
      for (const s of SURFACES) expect(ratio(tok.get(t)!, tok.get(s)!), `${t} on ${s}`).toBeGreaterThanOrEqual(4.5);
    });
  }
  it("a control's outline stands at 3:1 or more on every surface", () => {
    for (const s of SURFACES) expect(ratio(tok.get("md-outline")!, tok.get(s)!), `outline on ${s}`).toBeGreaterThanOrEqual(3);
  });
});
