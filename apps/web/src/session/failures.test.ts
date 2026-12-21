import { describe, expect, it } from "vitest";
import { FAILURE_KINDS, failureText, storageFailure } from "./failures.ts";

// Errors that say what happened and what to do (owner's list for version 8): every failure path
// has words, says what MD kept and the one thing to try, and is never a number alone.

describe("every failure says what happened, what was kept and what to do", () => {
  for (const kind of FAILURE_KINDS) {
    it(kind, () => {
      for (const t of [failureText(kind), failureText(kind, { raw: "0x8007", what: "Scarlett 2i2", was: 48_000, now: 44_100 })]) {
        // Sentences, not a code: at least three sentences and twenty words.
        expect(t.split(/[.!?](\s|$)/).filter((x) => x && x.trim().length > 3).length).toBeGreaterThanOrEqual(3);
        expect(t.split(/\s+/).filter((w) => /[a-z]/i.test(w)).length).toBeGreaterThan(20);
        // Never a number alone: the text without digits still reads as words.
        expect(t.replace(/[0-9x]+/g, "").trim().length).toBeGreaterThan(80);
        // What was kept, and the one thing to try.
        expect(t).toMatch(/kept|Nothing changed|nothing in it changed|unchanged/);
        expect(t).toMatch(/Press Space|press Space|arm the channel|save again|reload the page|Click anywhere|save with ⌘S/);
      }
      // The browser's own words come after ours, never in their place.
      const withRaw = failureText(kind, { raw: "QuotaExceededError" });
      expect(withRaw.startsWith(failureText(kind))).toBe(true);
    });
  }

  it("a full disk and a refusal are told apart", () => {
    expect(storageFailure(new DOMException("full", "QuotaExceededError"))).toBe("storage-full");
    expect(storageFailure(new DOMException("no", "NotAllowedError"))).toBe("storage-refused");
  });
});
