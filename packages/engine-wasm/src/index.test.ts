import { describe, expect, it } from "vitest";
import { compileEngine, Engine, GOLDEN_TEST_NODE } from "./index.ts";

describe("the engine as WebAssembly", () => {
  it("renders the golden recipe to the same hash as the Rust test", async () => {
    const engine = Engine.fromModule(await compileEngine());
    expect(engine.version).toBe(1);
    expect(engine.hash(engine.renderTestNode(GOLDEN_TEST_NODE))).toBe("9c7604b34e946e2e");
  });

  it("gives the same hash on ten runs and from a second instance", async () => {
    const mod = await compileEngine();
    const a = Engine.fromModule(mod);
    const b = Engine.fromModule(mod);
    const first = a.hash(a.renderTestNode(GOLDEN_TEST_NODE));
    for (let i = 0; i < 9; i++) expect(a.hash(a.renderTestNode(GOLDEN_TEST_NODE))).toBe(first);
    expect(b.hash(b.renderTestNode(GOLDEN_TEST_NODE))).toBe(first);
  });

  it("refuses an unknown filter kind or an unsafe seed with a plain message", async () => {
    const engine = Engine.fromModule(await compileEngine());
    const bad = { ...GOLDEN_TEST_NODE, filter: { ...GOLDEN_TEST_NODE.filter, kind: "bandpass" } } as unknown as typeof GOLDEN_TEST_NODE;
    expect(() => engine.renderTestNode(bad)).toThrow(/not a filter kind/);
    expect(() => engine.renderTestNode({ ...GOLDEN_TEST_NODE, seed: 2 ** 60 })).toThrow(/seed must be a whole number/);
    expect(() => engine.renderTestNode({ ...GOLDEN_TEST_NODE, seed: 1.5 })).toThrow(/seed must be a whole number/);
  });
});
