import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STEPS } from "@md/ledley";
import { ENTRIES } from "./entries.ts";
import { articleFor, FAQ, search, TOPICS } from "./faq.ts";

const dir = new URL("../view/", import.meta.url);
const views = [...readdirSync(dir).map((n) => new URL(n, dir)), new URL("./Guide.tsx", import.meta.url)].map((u) => [u.pathname, readFileSync(u, "utf8")] as const);
/** Keys written out, and those made in a loop. */
const used = new Set(views.flatMap(([, t]) => [...t.matchAll(/(?:data-guide|\bguide)=(?:"([\w-]+)"|\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\})/g)].flatMap((m) => (m[1] ? [m[1]] : [...m[2]!.matchAll(/"([a-z]+(?:-[a-z]+)*)"/g)].map((x) => x[1]!)))));
for (const k of ["check", "loose", "out"]) used.add(`show-${k}`);
for (const k of STEPS) used.add(`step-${k}`);
for (const k of ["score", "audio", "timing", "pitch"]) used.add(`col-${k}`);
for (const k of ["high", "mid", "low"]) used.add(`eq-${k}`);
for (const k of ["pitch", "phase", "blend"]) used.add(`magic-${k}`);

describe("the Guide", () => {
  it("has a card for every key in the app, and none that nothing leads to", () => {
    expect([...used].filter((k) => !ENTRIES[k] && !["sum", "lead", "line", "fade", "gain", "stretch", "none", "categories", "check"].includes(k))).toEqual([]);
    expect(Object.keys(ENTRIES).filter((k) => !used.has(k))).toEqual([]);
  });
  it("is short and in the app's own words", () => {
    for (const [k, e] of Object.entries(ENTRIES)) {
      expect(e.does.length, k).toBeLessThan(320);
      expect(e.does, k).toMatch(/[.!?]$/);
    }
    // What can be read on the screen: strings with a space in them, and text between tags.
    const seen = views.flatMap(([, t]) => [...t.matchAll(/"([^"\n]* [^"\n]*)"|>([^<>{}\n]+)</g)].map((m) => m[1] ?? m[2]!).filter((x) => !/[{}()]|\?\./.test(x)));
    const all = [JSON.stringify([ENTRIES, FAQ.map(({ tags: _, ...a }) => a)]), ...seen];
    expect(all.filter((x) => /master lead|uncategor|exponent|\bcategor(y|ies)\b/i.test(x))).toEqual([]);
  });
});
describe("Help and FAQ", () => {
  it("links to cards and articles that exist, each under a topic", () => {
    const ids = new Set(FAQ.map((a) => a.id));
    expect(ids.size).toBe(FAQ.length);
    for (const a of FAQ) {
      expect(TOPICS).toContain(a.topic);
      expect((a.see ?? []).filter((x) => !ids.has(x)), a.id).toEqual([]);
      expect((a.guide ?? []).filter((x) => !ENTRIES[x]), a.id).toEqual([]);
    }
    for (const t of TOPICS) expect(FAQ.some((a) => a.topic === t), t).toBe(true);
  });
  it("finds articles by words in the title, by other words for them, and by beginnings", () => {
    const find = (q: string) => search(q, FAQ, (a) => ({ title: a.q, tags: (a.tags ?? []).join(" "), body: a.a.join(" ") })).map((a) => a.id);
    expect(find("gate")[0]).toBe("gate");
    expect(find("mxf")[0]).toBe("magic");
    expect(find("no sound")[0]).toBe("silent");
    expect(find("side chain")).toContain("side-chain");
    expect(find("exponent")).toEqual(["pan"]);
    expect(find("xyzzy")).toEqual([]);
    expect(articleFor("step-gate")!.id).toBe("gate");
    expect(articleFor("window-close")).toBeNull();
  });
});
