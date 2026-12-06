import { describe, expect, it } from "vitest";
import { cacheKey, canonicalJson, fnv1aText } from "./key.ts";
import { RenderGraph } from "./graph.ts";

describe("cache keys", () => {
  it("match the reference FNV-1a 64 values", () => {
    expect(fnv1aText("")).toBe("cbf29ce484222325");
    expect(fnv1aText("a")).toBe("af63dc4c8601ec8c");
  });
  it("do not depend on key order", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
  });
  it("change with the recipe, the engine version and the upstream keys", () => {
    const k = cacheKey({ g: 1 }, 1, []);
    expect(cacheKey({ g: 2 }, 1, [])).not.toBe(k);
    expect(cacheKey({ g: 1 }, 2, [])).not.toBe(k);
    expect(cacheKey({ g: 1 }, 1, ["x"])).not.toBe(k);
    expect(cacheKey({ g: 1 }, 1, [])).toBe(k);
  });
});

describe("render graph marking", () => {
  // clipA → ch1 → master ; clipB → ch2 → master ; ch1 → aux → master
  function session() {
    const g = new RenderGraph(1);
    g.add({ id: "clipA", recipe: { gain: 0 }, upstream: [] });
    g.add({ id: "clipB", recipe: { gain: 0 }, upstream: [] });
    g.add({ id: "ch1", recipe: { eq: 0 }, upstream: ["clipA"] });
    g.add({ id: "ch2", recipe: { eq: 0 }, upstream: ["clipB"] });
    g.add({ id: "aux", recipe: { verb: 1 }, upstream: ["ch1"] });
    g.add({ id: "master", recipe: {}, upstream: ["ch1", "ch2", "aux"] });
    for (const id of ["clipA", "clipB", "ch1", "ch2", "aux", "master"]) g.setState(id, "solid");
    return g;
  }

  it("an edit to one clip marks exactly that clip and what it feeds", () => {
    const g = session();
    expect(g.edit("clipA", { gain: -3 })).toEqual(["clipA", "ch1", "aux", "master"]);
    expect(g.outOfDate()).toEqual(["clipA", "ch1", "aux", "master"]);
    expect(g.state("clipB")).toBe("solid");
    expect(g.state("ch2")).toBe("solid");
  });

  it("an edit downstream changes the downstream keys but not the upstream ones", () => {
    const g = session();
    const before = { clipA: g.key("clipA"), master: g.key("master") };
    g.edit("ch1", { eq: 2 });
    expect(g.key("clipA")).toBe(before.clipA);
    expect(g.key("master")).not.toBe(before.master);
  });

  it("refuses a node that reads something not upstream of it", () => {
    const g = new RenderGraph(1);
    expect(() => g.add({ id: "a", recipe: {}, upstream: ["later"] })).toThrow(/not upstream/);
  });

  it("returns to the same key when an edit is undone", () => {
    const g = session();
    const k = g.key("master");
    g.edit("clipA", { gain: -3 });
    g.edit("clipA", { gain: 0 });
    expect(g.key("master")).toBe(k);
  });
});
