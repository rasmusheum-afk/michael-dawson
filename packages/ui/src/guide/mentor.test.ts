import { describe, expect, it } from "vitest";
import { GUIDE, SHORTCUTS } from "./entries.ts";
import { FAQ, FAQ_TOPICS } from "./faq.ts";
import { CARDS } from "./cards.ts";
import { CONTROL_CARDS, controlCard } from "./controls.ts";
import { brief } from "./resolve.ts";
import { TERMS, termOf, termsIn } from "./terms.ts";

// Owner's list for version 8: "«H» should work as a mentor for the user. Make sure phrases and
// concepts which are idiomatic to MD are explained exceptionally well, with a high-level and
// succinct lead paragraph, and more detailed information in body text." "Add a comprehensive
// troubleshooting guide in the FAQ." "Always detail relevant short-cuts in «H»."

const everything = [
  ...Object.values(GUIDE).flatMap((e) => [...(e.keys ?? []), e.does, e.tip ?? ""]),
  ...FAQ.flatMap((a) => [...(a.keys ?? []), ...a.a, ...(a.steps ?? [])]),
].join("\n");

describe("H as a mentor", () => {
  it("explains every word of MD's own vocabulary with a short lead and a body", () => {
    // CLAUDE.md's vocabulary, and the habits the interface rules name.
    for (const w of ["Set", "Group bus", "Live path", "Leveler", "MXF", "Send", "Flat", "Take", "Hatched", "Smart tool", "Detail", "Hold B", "D difference", "X compare", "Magnet", "Recipe"]) {
      expect(TERMS.some((t) => t.term.includes(w)), w).toBe(true);
    }
    for (const t of TERMS) {
      expect(t.lead.length, t.id).toBeGreaterThan(60);
      expect(t.lead.length, t.id).toBeLessThan(330);
      expect(t.body.length, t.id).toBeGreaterThan(0);
      expect(t.body.join(" ").length, t.id).toBeGreaterThan(t.lead.length);
      // The lead is not the body again.
      for (const b of t.body) expect(b.startsWith(t.lead.slice(0, 30)), t.id).toBe(false);
      expect(FAQ.some((a) => a.id === `term-${t.id}` && a.topic === "Words MD uses" && a.a[0] === t.lead), t.id).toBe(true);
    }
  });

  it("names the MD words a card uses, the particular ones first", () => {
    expect(termsIn("Tier 1 is every clip on its own. In a tier above 1, clicking a clip picks up its whole set.")[0]!.id).toBe("set");
    expect(termsIn("Hold B to hear the selected strip with every module off, then let go.")[0]!.id).toBe("hold-b");
    expect(termsIn("The reverb renders on an aux; each Send feeds it.").map((t) => t.id)).toEqual(["aux-send", "paths"]);
    expect(termsIn("set the gain to 0 dB")).toEqual([]);
    expect(termOf("Detail")?.id).toBe("detail");
  });

  it("says more than the control's own label on every card", () => {
    for (const [k, e] of Object.entries(GUIDE)) {
      expect(e.does.length, k).toBeGreaterThanOrEqual(40);
      expect(e.does.toLowerCase().replace(/[^a-z]/g, ""), k).not.toBe(e.name.toLowerCase().replace(/[^a-z]/g, ""));
      expect(brief(e).length, k).toBeGreaterThan(0);
    }
  });

  // Owner's notes, 2026-12-21: "H needs to clarify what something is, what it does, what it means,
  // why it's there, why the user should care instead of just restating the obvious."
  it("has a written card for every entry, and none left over", () => {
    expect(Object.keys(GUIDE).filter((k) => !CARDS[k])).toEqual([]);
    expect(Object.keys(CARDS).filter((k) => !GUIDE[k])).toEqual([]);
    for (const [k, t] of Object.entries(CARDS)) expect(t.length, k).toBeGreaterThan(55);
  });

  it("says what a single choice is for, never what kind of control it is", () => {
    expect(Object.keys(CONTROL_CARDS).filter((k) => k !== "*" && k !== "-" && !GUIDE[k])).toEqual([]);
    const texts = [...Object.values(CARDS), ...Object.values(CONTROL_CARDS).flatMap((t) => Object.values(t))];
    for (const t of texts) {
      expect(t).not.toMatch(/^(A|An) (choice|button|slider|switch|tab|text field|control|menu item) (in|named)\b/);
      expect(t).not.toMatch(/—|[^←] →|Here's why/);
      expect(t).toMatch(/[.!?]$/);
    }
    expect(controlCard("export-what", "Handoff bundle")).toContain("Logic, Pro Tools");
    expect(controlCard("eq-sweep", "Sweep frequency value")).toContain("Type one");
    expect(controlCard("export-what", "Something else")).toBeNull();
    expect(controlCard("tile:eq", "Bypass EQ")).toContain("settings");
  });

  it("details every shortcut of the ? sheet somewhere in H", () => {
    const missing: string[] = [];
    for (const g of SHORTCUTS) for (const [k] of g.keys) for (const part of k.split(/ \/ |, | or /)) if (!everything.includes(part)) missing.push(part);
    expect(missing).toEqual([]);
  });

  it("has a troubleshooting guide that leads with the cause and says what to try", () => {
    expect(FAQ_TOPICS).toContain("Troubleshooting");
    const ts = FAQ.filter((a) => a.topic === "Troubleshooting");
    expect(ts.length).toBeGreaterThanOrEqual(15);
    for (const a of ts) {
      expect(a.a.length + (a.steps?.length ?? 0), a.id).toBeGreaterThanOrEqual(2);
      expect((a.tags ?? []).length, a.id).toBeGreaterThanOrEqual(4);
    }
    // The failures the engine and devices can have each have an answer.
    for (const q of ["no sound", "dropout", "unplugged", "sample rate", "disk full", "missing", "crash", "hatched"]) {
      expect(FAQ.filter((a) => a.topic === "Troubleshooting").some((a) => [a.q, ...(a.tags ?? []), ...a.a].join(" ").toLowerCase().includes(q)), q).toBe(true);
    }
  });
});
