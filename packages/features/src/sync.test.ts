import { describe, expect, it } from "vitest";
import { addSource, addTrack, createProject, cutClip, placeClip, layOver, tidyStamps, type Edit, type Project } from "@md/project";
import type { Analysis } from "./snap.ts";
import { applySync, fromTaps, judgeSync, phaseCentres, syncParts, syncsFile, syncTaps, syncWindow, type SyncWindow } from "./sync.ts";

const RATE = 48_000;
const BEAT = 28_800;

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

/** Onsets at fixed source samples. */
function fake(at: number[]): Analysis {
  return {
    onsets: (_s, from, n) => at.filter((x) => x >= from && x < from + n).map((x) => ({ at: x, rise: 20 })),
    gaps: () => [],
    audibleEnd: (_s, from) => from,
  };
}

/** A 10 s part on a channel, placed at `at`. */
function setup(at = 0) {
  let p = createProject(RATE);
  const s = addSource(p, { name: "Bass", fingerprint: "b", length: (RATE * 10) as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Bass");
  p = ok(t);
  const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", at);
  return { p: ok(c), clip: c.ok ? c.id! : "", source: s.ok ? s.id! : "" };
}

describe("Sync (pp. 26–27)", () => {
  it("listens over up to eight beats from the first beat after the clip begins", () => {
    const { p } = setup(10_000);
    const c = p.tracks[0]!.clips[0]!;
    expect(syncWindow(p, c)).toEqual({ from: BEAT, to: 9 * BEAT });
    // A highlighted stretch of 1.2 s or more is used instead, up to 9 s; a shorter one is refused.
    expect(syncWindow(p, c, { from: 48_000, to: 48_000 + 10 * RATE })).toEqual({ from: 48_000, to: 48_000 + 9 * RATE });
    expect("reason" in syncWindow(p, c, { from: 0, to: RATE })).toBe(true);
  });

  it("taps each clear hit and the nearest beat, 0.25 s apart, 50 ms clear of the ends", () => {
    const { p } = setup(0);
    // Played 20 ms late on beats 2 to 7, with a ghost note 0.1 s after beat 2 and one at the end;
    // the window starts on beat 1.
    const late = 960;
    const hits = [2, 3, 4, 5, 6, 7].map((b) => b * BEAT + late);
    const a = fake([...hits, 2 * BEAT + late + 4_800, 9 * BEAT - 1_000]);
    const w = syncWindow(p, p.tracks[0]!.clips[0]!) as SyncWindow;
    const t = syncTaps(p, p.tracks[0]!.clips, w, a);
    expect(t.part).toEqual(hits.map((h) => h - BEAT));
    expect(t.band).toEqual([1, 2, 3, 4, 5, 6].map((b) => b * BEAT));
    expect(fromTaps(t, w.to - w.from)).toEqual({ shift: -late, spread: 0, pairs: 6 });
  });

  it("finds where a late part's beats fall, so a swung off-beat is not taken for a beat", () => {
    const { p } = setup(0);
    // Played 180 ms (0.3 beat) late: strong hits on the beats, softer hats at 58 % of each beat.
    const late = 8_640;
    const strong = [2, 3, 4, 5, 6, 7].map((b) => b * BEAT + late);
    const hats = [2, 3, 4, 5, 6].map((b) => b * BEAT + Math.round(0.58 * BEAT) + late);
    const a: Analysis = {
      onsets: (_s, from, n) => [...strong.map((x) => ({ at: x, rise: 30 })), ...hats.map((x) => ({ at: x, rise: 15 }))].filter((o) => o.at >= from && o.at < from + n).sort((x, y) => x.at - y.at),
      gaps: () => [],
      audibleEnd: (_s, from) => from,
    };
    const w = syncWindow(p, p.tracks[0]!.clips[0]!) as SyncWindow;
    const [c] = phaseCentres(p, p.tracks[0]!.clips, w, a);
    expect(c).toBeCloseTo(0.3, 6);
    expect(fromTaps(syncTaps(p, p.tracks[0]!.clips, w, a, p, c), w.to - w.from)!.shift).toBe(-late);
  });

  it("reads the median of the wrapped differences and refuses fewer than three pairs", () => {
    expect(fromTaps({ band: [0, 100, 200], part: [10, 1_090, 215] }, 1_000)!.shift).toBe(-10);
    expect(fromTaps({ band: [0, 1], part: [0, 1] }, 1_000)).toBeNull();
  });

  it("guards the refinement and rates the confidence", () => {
    const taps = { shift: -960, spread: 100, pairs: 6 };
    // A clear, agreeing refinement: high.
    expect(judgeSync(RATE, taps, { shift: -1_000.4, score: 0.5, second: 0.1 }, true)).toEqual({ shift: -1_000, confidence: "high", refined: true });
    // Too weak, or too far from the taps in the automatic path: the taps decide.
    expect(judgeSync(RATE, taps, { shift: -1_000, score: 0.1, second: 0 }, true)).toEqual({ shift: -960, confidence: "medium", refined: false });
    expect(judgeSync(RATE, taps, { shift: -960 + 1_440, score: 0.5, second: 0 }, true).refined).toBe(false);
    expect(judgeSync(RATE, taps, { shift: -960 + 1_440, score: 0.5, second: 0 }, false).refined).toBe(true);
    // No refinement, a wide spread: low.
    expect(judgeSync(RATE, { shift: 5, spread: 2_400, pairs: 6 }, null, true).confidence).toBe("low");
  });

  it("moves the whole channel by default, only the selection with Shift, and a highlighted stretch cut out", () => {
    let { p, clip } = setup(48_000);
    p = ok(cutClip(p, clip, 96_000));
    const [a, b] = p.tracks[0]!.clips.map((c) => c.id);
    const all = ok(applySync(p, a!, -960, "channel", [a!]));
    expect(all.tracks[0]!.clips.map((c) => c.start)).toEqual([48_000 - 960, 96_000 - 960]);
    const one = ok(applySync(p, b!, 480, "selection", [b!]));
    expect(one.tracks[0]!.clips.map((c) => c.start)).toEqual([48_000, 96_000 + 480]);
    const area = ok(applySync(p, a!, 480, "selection", [], { row: 0, from: 60_000, to: 72_000 }));
    expect(area.tracks[0]!.clips.find((c) => c.start === 60_000 + 480)!.length).toBe(12_000);
    expect(syncParts(p, a!, "selection", [a!])).toMatchObject({ label: "Bass (selection)" });
    // A clip at zero that moves earlier loses the head that would fall before zero.
    const z = setup(0);
    const head = ok(applySync(z.p, z.clip, -960, "channel", [])).tracks[0]!.clips[0]!;
    expect([head.start, head.sourceStart, head.length]).toEqual([0, 960, RATE * 10 - 960]);
  });

  it("on a channel that plays several files, moves the clip's own file and keeps the others", () => {
    let { p, clip } = setup(0);
    const s = addSource(p, { name: "Bass 2", fingerprint: "b2", length: (RATE * 10) as never, channels: 1 });
    const laid = layOver(ok(s), 0, 48_000, 96_000, s.ok ? s.id! : "", 0);
    p = tidyStamps(ok(laid));
    const k = laid.ok ? laid.id! : "";
    expect([syncsFile(p, k), syncParts(p, k, "channel", []) as object]).toMatchObject([true, { parts: [{ id: k }], label: "Bass 2" }]);
    const q = ok(applySync(p, k, 480, "channel", []));
    expect(q.tracks[0]!.clips.find((c) => c.id === k)).toMatchObject({ start: 48_000, sourceStart: 48_000 - 480 });
    expect(q.tracks[0]!.clips.find((c) => c.id === clip)).toMatchObject({ start: 0, length: 48_000 });
    // The file is in time wherever it is swapped in from now on.
    expect(q.pool.find((x) => x.name === "Bass 2")).toMatchObject({ origin: 480, synced: true });
  });
});
