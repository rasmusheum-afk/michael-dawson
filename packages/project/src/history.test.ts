import { describe, expect, it } from "vitest";
import { addTrack, cutClip, moveClip, placeClip, setClipGainDb, setFade, trimEnd, trimStart } from "./edits.ts";
import { categoryOf, History } from "./history.ts";
import { merge3 } from "./merge.ts";
import { findClip, type Project } from "./model.ts";
import { oneClip } from "./edits.test.ts";

const NOW = 1_700_000_000_000;

/** Seeded xorshift, so the random edit sequence is the same on every run. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4_294_967_296;
  };
}

function without(p: Project) {
  const { ho: _h, version: _v, nextId: _n, ...rest } = p;
  return rest;
}

describe("undo, redo and History", () => {
  it("records one named step per action, and a refusal records nothing", () => {
    const { p, clip } = oneClip();
    const h = new History(p);
    expect(h.apply("Move · Bass", (q) => moveClip(q, clip, 2_000), NOW)).toEqual({ ok: true, label: "Move · Bass" });
    expect(h.apply("Move · Bass", (q) => moveClip(q, clip, -5), NOW)).toEqual({ ok: false, reason: "Nothing can start before zero." });
    expect(h.entries.map((e) => [e.label, e.category])).toEqual([["Move · Bass", "Edits"]]);
    expect(h.undoLabel).toBe("Move · Bass");
  });

  it("undo and redo are exact round trips after a random run of edits", () => {
    const { p, clip } = oneClip();
    const h = new History(p);
    const states: Project[] = [h.project];
    const r = rng(42);
    for (let i = 0; i < 300; i++) {
      const ids = h.project.tracks[0]!.clips.map((c) => c.id);
      const id = ids[Math.floor(r() * ids.length)] ?? clip;
      const c = findClip(h.project, id)!.clip;
      const at = c.start + Math.floor(r() * c.length);
      const kind = Math.floor(r() * 6);
      const step =
        kind === 0 ? h.apply("Move · Bass", (q) => moveClip(q, id, Math.floor(r() * 96_000)), NOW + i)
        : kind === 1 ? h.apply("Cut · Bass", (q) => cutClip(q, id, at), NOW + i)
        : kind === 2 ? h.apply("Trim · Bass", (q) => trimStart(q, id, at), NOW + i)
        : kind === 3 ? h.apply("Trim · Bass", (q) => trimEnd(q, id, at + 1), NOW + i)
        : kind === 4 ? h.apply("Fade in · Bass", (q) => setFade(q, id, "in", Math.floor(r() * 500)), NOW + i)
        : h.apply("Clip gain · Bass", (q) => setClipGainDb(q, id, -12 + r() * 20), NOW + i);
      if (step.ok) states.push(h.project);
    }
    expect(states.length).toBeGreaterThan(150);
    for (let i = states.length - 1; i > 0; i--) {
      expect(h.project).toBe(states[i]);
      expect(h.undo().ok).toBe(true);
    }
    expect(h.project).toBe(states[0]);
    expect(h.undo()).toEqual({ ok: false, reason: "There is nothing to undo." });
    for (let i = 1; i < states.length; i++) {
      h.redo();
      expect(h.project).toBe(states[i]);
    }
  });

  it("a new action empties the redo list", () => {
    const { p, clip } = oneClip();
    const h = new History(p);
    h.apply("Move · Bass", (q) => moveClip(q, clip, 2_000), NOW);
    h.undo();
    h.apply("Move · Bass", (q) => moveClip(q, clip, 3_000), NOW);
    expect(h.canRedo).toBe(false);
  });

  it("switches one edit off without undoing later edits, and back on to the same project", () => {
    const { p, clip } = oneClip();
    const h = new History(p);
    h.apply("Cut · Bass", (q) => cutClip(q, clip, 20_000), NOW);
    const right = h.project.tracks[0]!.clips[1]!.id;
    h.apply("Fade in · Bass", (q) => setFade(q, clip, "in", 300), NOW);
    const fade = h.entries[1]!.id;
    h.apply("Move · Bass", (q) => moveClip(q, right, 40_000), NOW);
    const withAll = h.project;

    const off = h.switchEntry(fade, false, NOW);
    expect(off).toEqual({ ok: true, label: "Switched off: Fade in · Bass" });
    expect(findClip(h.project, clip)!.clip.fadeIn).toBe(null);
    expect(findClip(h.project, right)!.clip.start).toBe(40_000); // the later move survives
    expect(h.isOff(fade)).toBe(true);
    expect(h.entries.filter((e) => e.listed).map((e) => e.label)).toEqual(["Cut · Bass", "Fade in · Bass", "Move · Bass"]);

    h.switchEntry(fade, true, NOW);
    expect(without(h.project)).toEqual(without(withAll));
    expect(h.isOff(fade)).toBe(false);

    // The switch is one step for ⌘Z.
    h.undo();
    expect(h.isOff(fade)).toBe(true);
  });

  it("switching off a cut removes the piece it made and keeps a later edit elsewhere", () => {
    const { p, clip } = oneClip();
    const h = new History(p);
    h.apply("Cut · Bass", (q) => cutClip(q, clip, 20_000), NOW);
    const cut = h.entries[0]!.id;
    h.apply("Clip gain · Bass", (q) => setClipGainDb(q, clip, -6), NOW);
    const r = h.switchEntry(cut, false, NOW);
    expect(r.ok).toBe(true);
    // The left piece kept its later gain, and conflicted on its length (later edits win), so the note says so.
    expect(h.project.tracks[0]!.clips).toHaveLength(1);
    expect(h.project.tracks[0]!.clips[0]!.gain).toBeCloseTo(0.501187, 6);
  });

  it("goes back to just before a step, and ⇧⌘Z steps forward again", () => {
    const { p, clip } = oneClip();
    const h = new History(p);
    h.apply("Move · Bass", (q) => moveClip(q, clip, 2_000), NOW);
    h.apply("Move · Bass", (q) => moveClip(q, clip, 3_000), NOW);
    h.apply("Move · Bass", (q) => moveClip(q, clip, 4_000), NOW);
    h.backTo(h.entries[1]!.id);
    expect(findClip(h.project, clip)!.clip.start).toBe(2_000);
    h.redo();
    h.redo();
    expect(findClip(h.project, clip)!.clip.start).toBe(4_000);
  });

  it("derives categories from labels", () => {
    expect(["Trim · Bass", "Snap · Bass", "Take 2", "Fade out · Keys", "Magic crossfade", "Make set"].map(categoryOf)).toEqual(["Edits", "Timing", "Takes", "Fades & level", "Crossfades", "Groups"]);
  });
});

describe("the three-way merge", () => {
  const item = (id: string, v: number) => ({ id, v });
  it("follows the three rules and merges id arrays item by item", () => {
    const base = { a: 1, list: [item("x", 1), item("y", 1)] };
    const ours = { a: 2, list: [item("x", 1), item("y", 5), item("z", 1)] };
    const theirs = { a: 1, list: [item("y", 1)] };
    // theirs removed x; ours changed y and added z: x goes, y keeps ours, z stays, a keeps ours.
    expect(merge3(base, ours, theirs)).toEqual({ value: { a: 2, list: [item("y", 5), item("z", 1)] }, conflicts: [] });
  });
  it("keeps ours on a conflict and reports it", () => {
    expect(merge3({ a: 1 }, { a: 2 }, { a: 3 })).toEqual({ value: { a: 2 }, conflicts: [".a"] });
  });
  it("brings back an item the edit deleted, in its place", () => {
    const base = [item("a", 1), item("c", 1)];
    const theirs = [item("a", 1), item("b", 1), item("c", 1)];
    expect(merge3(base, base, theirs).value.map((x) => x.id)).toEqual(["a", "b", "c"]);
  });
});

describe("undo by channel", () => {
  it("undoing one channel leaves another channel's later steps intact", () => {
    const { p, clip } = oneClip();
    const h = new History(p);
    h.apply("Channel", (q) => addTrack(q, "Keys"), NOW);
    const keys = h.project.tracks[1]!.id;
    const src = h.project.pool[0]!.id;
    h.apply("Place · Keys", (q) => placeClip(q, keys, src, 0), NOW);
    h.apply("Move · Bass", (q) => moveClip(q, clip, 9_000), NOW);
    const keysClip = h.project.tracks[1]!.clips[0]!.id;
    h.apply("Move · Keys", (q) => moveClip(q, keysClip, 5_000), NOW);
    expect(h.entries.at(-1)!.channels).toEqual([keys]);
    const r = h.undoChannel(p.tracks[0]!.id, NOW);
    expect(r).toEqual({ ok: true, label: "Switched off: Move · Bass" });
    expect(findClip(h.project, clip)!.clip.start).toBe(1_000);
    expect(findClip(h.project, keysClip)!.clip.start).toBe(5_000);
  });
});

describe("a run of take presses (p. 31)", () => {
  it("replaces its own step, so ⌘Z returns to before the run; anything else in between starts a new step", () => {
    const { p, clip } = oneClip();
    const h = new History(p);
    const a = h.applyRun("Take: one", (q) => setClipGainDb(q, clip, -3), NOW, null);
    expect(a.ok && a.id).toBeTruthy();
    const id = a.ok ? a.id! : null;
    const b = h.applyRun("Take: two", (q) => setClipGainDb(q, clip, -6), NOW, id);
    expect(b.ok && b.id).toBe(id);
    expect(h.undoLabel).toBe("Take: two");
    h.undo();
    expect(h.project).toBe(p);
    h.redo();
    h.apply("Fade in", (q) => setFade(q, clip, "in", 100), NOW);
    const c = h.applyRun("Take: three", (q) => setClipGainDb(q, clip, -9), NOW, id);
    expect(c.ok && c.id).not.toBe(id);
  });
});

describe("ids after undo (owner's list, 2026-12-19)", () => {
  it("never hands out an id again that an undone step had taken", () => {
    const { p } = oneClip();
    const h = new History(p);
    let first = "";
    h.apply("Add channel", (q) => {
      const r = addTrack(q, "A");
      if (r.ok) first = r.id!;
      return r;
    }, NOW);
    h.undo();
    let second = "";
    h.apply("Add channel", (q) => {
      const r = addTrack(q, "B");
      if (r.ok) second = r.id!;
      return r;
    }, NOW);
    expect(second).not.toBe(first);
    // Undo still lands on the very project it left, so "saved" stays saved.
    h.undo();
    expect(h.project).toBe(p);
  });

  it("keeps the high mark through a rebuilt history", () => {
    const { p } = oneClip();
    const h = new History(p);
    let first = "";
    h.apply("Add channel", (q) => {
      const r = addTrack(q, "A");
      if (r.ok) first = r.id!;
      return r;
    }, NOW);
    h.undo();
    const again = History.restore(h.project, h.state());
    let second = "";
    again.apply("Add channel", (q) => {
      const r = addTrack(q, "B");
      if (r.ok) second = r.id!;
      return r;
    }, NOW);
    expect(second).not.toBe(first);
  });
});
