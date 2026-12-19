import { describe, expect, it } from "vitest";
import { GUIDE } from "./entries.ts";
import { FAQ, FAQ_TOPICS, faqFor, searchFaq } from "./faq.ts";
import { cardPlace } from "./Guide.tsx";

describe("Help and FAQ (owner's notes, 2026-12-19)", () => {
  it("has an answer in every topic, unique ids, and points only at Guide entries and articles that exist", () => {
    expect(FAQ.length).toBeGreaterThanOrEqual(40);
    expect(new Set(FAQ.map((a) => a.id)).size).toBe(FAQ.length);
    for (const t of FAQ_TOPICS) expect(FAQ.some((a) => a.topic === t), t).toBe(true);
    for (const a of FAQ) {
      expect(FAQ_TOPICS as readonly string[]).toContain(a.topic);
      for (const k of a.guide ?? []) expect(GUIDE[k], `${a.id} → ${k}`).toBeDefined();
      for (const id of a.see ?? []) expect(FAQ.some((x) => x.id === id), `${a.id} → ${id}`).toBe(true);
    }
  });

  it("finds by the words people use, synonyms too, and every word must match", () => {
    expect(searchFaq("glide")[0]!.id).toBe("melody-lane");
    expect(searchFaq("autotune")[0]!.id).toBe("pitch-guide");
    expect(searchFaq("fade in")[0]!.id).toBe("fades");
    expect(searchFaq("ns10")[0]!.id).toBe("monitoring");
    expect(searchFaq("undo")[0]!.id).toBe("undo");
    expect(searchFaq("binaural automation")[0]!.id).toBe("binaural-auto");
    expect(searchFaq("color").map((a) => a.id)).toContain("colours");
    expect(searchFaq("zzzz")).toEqual([]);
    expect(searchFaq("  ")).toHaveLength(FAQ.length);
  });

  it("a Guide card names the article that explains it", () => {
    expect(faqFor("lane-melody")?.id).toBe("melody-lane");
    expect(faqFor("monitor-setups")?.id).toBe("monitoring");
    expect(faqFor(null)).toBeNull();
  });

  it("puts the card by the pointer and never over it", () => {
    // Room below and to the right: there.
    expect(cardPlace(100, 100, 400, 200, 1440, 900)).toEqual({ left: 118, top: 118, above: false });
    // At the right edge it goes to the left of the pointer; at the bottom, above it.
    const q = cardPlace(1400, 880, 400, 200, 1440, 900);
    expect(q).toEqual({ left: 982, top: 662, above: true });
    for (const [x, y] of [[10, 10], [1430, 10], [10, 890], [1430, 890], [720, 450]] as const) {
      const r = cardPlace(x, y, 400, 200, 1440, 900);
      const covers = x >= r.left && x <= r.left + 400 && y >= r.top && y <= r.top + 200;
      expect(covers, `${x}, ${y}`).toBe(false);
    }
  });
});
