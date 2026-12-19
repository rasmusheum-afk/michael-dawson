import { describe, expect, it } from "vitest";
import { addSource, addTrack, createProject, findClip, makeSet, moveClips, placeClip, setAnchor, type Edit, type Project } from "@md/project";
import { anchorOf, hitIn, planSnap, type Analysis } from "./snap.ts";
import { applyQuantize, planQuantize } from "./quantize.ts";

const RATE = 48_000;
const EIGHTH = 14_400;

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

/** A stand-in for the engine's detector: fixed onsets (source samples, with rises), gaps and ends. */
function fake(onsets: { at: number; rise: number }[], gaps: { start: number; end: number }[] = [], tail = 4_800): Analysis {
  return {
    onsets: (_s, from, n, min) => onsets.filter((o) => o.at >= from && o.at < from + n && o.rise >= min),
    gaps: (_s, from, n) => gaps.filter((g) => g.start >= from && g.end <= from + n),
    audibleEnd: (_s, from, n) => {
      const hits = onsets.filter((o) => o.at >= from && o.at < from + n);
      return hits.length ? Math.min(from + n, hits.at(-1)!.at + tail) : from;
    },
  };
}

function setup(at = 1_000) {
  let p = createProject(RATE);
  const s = addSource(p, { name: "Bass", fingerprint: "b", length: (RATE * 4) as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Bass");
  p = ok(t);
  const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", at);
  return { p: ok(c), clip: c.ok ? c.id! : "", track: t.ok ? t.id! : "", source: s.ok ? s.id! : "" };
}

describe("Snap (p. 25)", () => {
  it("moves the clip so its first clear hit lands on the nearest eighth, not its edge", () => {
    const { p, clip } = setup(1_000);
    const a = fake([{ at: 3_000, rise: 20 }, { at: 20_000, rise: 30 }]);
    // The hit is at 1 000 + 3 000 = 4 000 on the timeline; the nearest eighth is 0.
    const plan = planSnap(p, [clip], "nearest", a);
    expect(plan).toMatchObject({ ok: true, hit: 4_000, line: 0, delta: -4_000 });
    const later = planSnap(p, [clip], "later", a);
    expect(later).toMatchObject({ ok: true, line: EIGHTH, delta: EIGHTH - 4_000 });
  });

  it("ignores onsets under 12 dB, refuses a clip with no clear hit, and says when it is already on the line", () => {
    const { p, clip } = setup(0);
    expect(planSnap(p, [clip], "nearest", fake([{ at: 5_000, rise: 9 }]))).toEqual({ ok: false, reason: "Bass has no clear hit to snap by. Highlight a note's start inside it and press G again." });
    const on = planSnap(p, [clip], "nearest", fake([{ at: EIGHTH, rise: 20 }]));
    expect(on).toEqual({ ok: false, reason: "Bass's hit is already on the line.", onLine: true });
  });

  it("moves several clips by the first clip's distance, keeping their relation", () => {
    const { p: base, clip, track, source } = setup(10_000);
    const c2 = placeClip(base, track, source, 60_000, 0, 10_000);
    const p = ok(c2);
    const plan = planSnap(p, [c2.ok ? c2.id! : "", clip], "nearest", fake([{ at: 3_000, rise: 20 }]));
    expect(plan.ok && plan.delta).toBe(1_400);
    const moved = ok(moveClips(p, plan.ok ? plan.ids : [], plan.ok ? plan.delta : 0, 0));
    expect([findClip(moved, clip)!.clip.start, findClip(moved, c2.ok ? c2.id! : "")!.clip.start]).toEqual([11_400, 61_400]);
  });

  it("uses the user's anchor, and picks the strongest hit in a highlighted part as the anchor", () => {
    const { p: base, clip } = setup(0);
    const a = fake([{ at: 3_000, rise: 20 }, { at: 30_000, rise: 15 }, { at: 31_000, rise: 25 }]);
    const p = ok(setAnchor(base, clip, 30_000));
    expect(anchorOf(p, findClip(p, clip)!.clip, a)).toEqual({ at: 30_000, user: true });
    const plan = planSnap(base, [], "nearest", a, { row: 0, from: 29_000, to: 33_000 });
    expect(plan).toMatchObject({ ok: true, anchor: { clip, at: 31_000 }, hit: 31_000, line: 28_800 });
  });
});

describe("Quantize without stretching (p. 26)", () => {
  it("cuts in the middle of each gap, moves each note's hit onto its eighth, and sets the pieces", () => {
    const { p, clip } = setup(EIGHTH);
    // Notes at 1 000, 15 000 and 30 000 into the clip, with gaps between them.
    const a = fake(
      [{ at: 1_000, rise: 20 }, { at: 15_000, rise: 20 }, { at: 30_000, rise: 20 }],
      [{ start: 7_000, end: 14_000 }, { start: 21_000, end: 29_000 }],
    );
    const plan = planQuantize(p, findClip(p, clip)!.clip, 1, a);
    expect(plan.map((x) => [x.sourceStart, x.start - EIGHTH - x.sourceStart])).toEqual([[0, -1_000], [10_500, -600], [25_000, -1_200]]);
    const r = applyQuantize(p, new Map([[clip, plan]]));
    const q = ok(r);
    expect(q.tracks[0]!.clips.map((c) => c.name)).toEqual(["Bass", "Bass", "Bass"]);
    expect(r.ok && r.tiers).toEqual([2]);
    expect(q.sets[0]).toMatchObject({ name: "Bass", tier: 2 });
    expect(q.sets[0]!.ids).toHaveLength(3);
  });

  it("halfway moves half, and never into the previous note's tail plus 15 ms", () => {
    const { p, clip } = setup(EIGHTH);
    const a = fake([{ at: 1_000, rise: 20 }, { at: 15_000, rise: 20 }], [{ start: 7_000, end: 14_000 }], 13_000);
    const half = planQuantize(p, findClip(p, clip)!.clip, 0.5, a);
    expect(half[0]!.moved).toBe(-500);
    // The first note's sound runs to the end of its piece (23 900 after its move): the second may
    // start 15 ms later, at 24 620, though its hit wants 24 300.
    const full = planQuantize(p, findClip(p, clip)!.clip, 1, a);
    expect(full[1]).toMatchObject({ start: 24_620, collision: true });
  });

  it("moves a clip with no gaps as one piece, and pieces stay in the clip's sets", () => {
    const { p: base, clip, track, source } = setup(0);
    const other = placeClip(base, track, source, 100_000, 0, 10_000);
    let p = ok(other);
    p = ok(makeSet(p, [clip, other.ok ? other.id! : ""], 2));
    const one = planQuantize(p, findClip(p, clip)!.clip, 1, fake([{ at: 1_000, rise: 20 }]));
    expect(one).toHaveLength(1);
    const a = fake([{ at: 1_000, rise: 20 }, { at: 15_000, rise: 20 }], [{ start: 7_000, end: 14_000 }]);
    const q = ok(applyQuantize(p, new Map([[clip, planQuantize(p, findClip(p, clip)!.clip, 1, a)]])));
    expect(q.sets.find((s) => s.tier === 2)!.ids).toHaveLength(3);
    expect(q.sets.find((s) => s.tier === 3)!.name).toBe("Bass");
  });
});

describe("a highlight past the clip (owner's list, 2026-12-19)", () => {
  it("is trimmed to the audio inside it, not refused", () => {
    const { p } = setup(10_000);
    const a = fake([{ at: 2_000, rise: 20 }]);
    // From before the clip's start into it: the hit at 12 000 on the timeline is found.
    expect(hitIn(p, a, { row: 0, from: 0, to: 20_000 })).toMatchObject({ ok: true, hit: 12_000 });
    // Over the whole clip and past both ends.
    expect(hitIn(p, a, { row: 0, from: 0, to: 10_000 + 4 * RATE + 5_000 })).toMatchObject({ ok: true, hit: 12_000 });
    // Nothing under it at all: refused in words.
    const r = hitIn(p, a, { row: 0, from: 0, to: 9_000 });
    expect(r.ok).toBe(false);
  });
});
