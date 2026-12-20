import { describe, expect, it } from "vitest";
import { GUIDE } from "./entries.ts";
import { brief, hasMore } from "./resolve.ts";

// Owner's list, 2026-12-20: "H too general to be useful". The card leads with one line; a
// control's own card says what that control does and only names its section.
describe("the H card's brief", () => {
  it("uses an entry's own short line, else its first sentence (two when the first is short)", () => {
    expect(brief({ name: "X", does: "Long words here. More.", short: "Own." })).toBe("Own.");
    expect(brief({ name: "X", does: "Short one. Second sentence. Third." })).toBe("Short one. Second sentence.");
    const long = "A first sentence that runs well past seventy characters so it stands on its own here. Then more.";
    expect(brief({ name: "X", does: long })).toBe("A first sentence that runs well past seventy characters so it stands on its own here.");
    expect(hasMore({ name: "X", does: long })).toBe(true);
    expect(hasMore({ name: "X", does: "All of it." })).toBe(false);
    // A long one ends at a clause, marked, and the card offers More.
    const huge = `${"Words that go on, ".repeat(20)}end.`;
    expect(brief({ name: "X", does: huge }).endsWith("…")).toBe(true);
    expect(hasMore({ name: "X", does: huge })).toBe(true);
  });

  it("keeps every brief to a card's line or two, and Smart-rider's free of the words the owner struck", () => {
    for (const [k, e] of Object.entries(GUIDE)) expect(brief(e).length, k).toBeLessThanOrEqual(201);
    for (const k of Object.keys(GUIDE).filter((k) => k.startsWith("rider-") || k === "smart-rider" || k === "tile:rider")) {
      expect(GUIDE[k]!.does, k).not.toMatch(/[Ii]ntensity|tension/);
    }
  });
});
