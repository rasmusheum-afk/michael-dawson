import { describe, expect, it } from "vitest";
import { noteEntry, parseNotes } from "./notes.ts";

describe("the notes card", () => {
  it("writes a dated entry with its context fields", () => {
    const e = noteEntry("  The fader is too small  ", { room: "Desk", selection: "strip Bass", modules: ["Compressor on Bass: attack 10 ms"], pointer: "Fader", history: ["Add Compressor · Bass", "Fader · Bass"], build: "abc 2026-12-07", engine: 1 }, new Date(2026, 11, 7, 18, 5));
    expect(e).toContain("## 2026-12-07 18:05\n\nThe fader is too small\n");
    for (const f of ["- Room: Desk", "- Selection: strip Bass", "- Open modules: Compressor on Bass: attack 10 ms", "- Under the pointer: Fader", "- Last steps: Add Compressor · Bass → Fader · Bass", "- Build abc 2026-12-07, engine 1"]) expect(e).toContain(f);
  });
});

describe("the notes bank", () => {
  it("lists the notes newest first, without their context lines", () => {
    const md = "# Usability notes\n\nWritten with ⌥⌘N.\n\n## 2026-12-07 22:01\n\nFirst idea\n\n- Room: Deck\n- Build x, engine 1\n\n## 2026-12-07 22:05\n\nSecond idea\n\n- Room: Desk\n";
    expect(parseNotes(md)).toEqual([{ when: "2026-12-07 22:05", text: "Second idea" }, { when: "2026-12-07 22:01", text: "First idea" }]);
  });
});
