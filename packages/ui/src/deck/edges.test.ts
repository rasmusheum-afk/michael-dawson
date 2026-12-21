import { describe, expect, it } from "vitest";
import { addSource, addTrack, createProject, placeClip, type Edit, type Project } from "@md/project";
import { edgeTarget } from "./edges.ts";
import { snapToLine } from "./geometry.ts";

const RATE = 48_000;
const PPS = 100; // zoomed out: the Deck draws beats, and the magnet holds eighths
const EIGHTH = 14_400; // 100 bpm: a beat is 0.6 s, an eighth 0.3 s

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

// A 2 s source; the clip uses 0.5 s to 1.5 s of it, placed at 1 s.
function setup() {
  let p = ok(addSource(createProject(RATE), { name: "Bass", fingerprint: "f", length: 96_000 as never, channels: 1 }));
  p = ok(addTrack(p, "Bass"));
  const c = placeClip(p, p.tracks[0]!.id, p.pool[0]!.id, 48_000, 24_000, 48_000);
  return { p: ok(c), clip: c.ok ? c.id! : "" };
}

describe("the magnet on clip edges", () => {
  it("snaps an edge to the nearest eighth it can reach", () => {
    const { p, clip } = setup();
    expect(edgeTarget(p, PPS, clip, "end", 100_000, true)).toEqual({ at: snapToLine(p, PPS, 100_000), snapped: true });
    expect(snapToLine(p, PPS, 100_000) % EIGHTH).toBe(0);
    expect(edgeTarget(p, PPS, clip, "start", 40_000, true)).toEqual({ at: 43_200, snapped: true });
  });

  it("stops at the source's end and does not snap past it", () => {
    const { p, clip } = setup();
    // The source runs out at timeline 1 s + 1.5 s = 120 000; the nearest eighth beyond is 129 600.
    expect(edgeTarget(p, PPS, clip, "end", 128_000, true)).toEqual({ at: 120_000, snapped: false });
    // Before the source's start (timeline 24 000) the left edge stops there.
    expect(edgeTarget(p, PPS, clip, "start", 10_000, true)).toEqual({ at: 24_000, snapped: false });
  });

  it("does not snap to a line that would leave the clip shorter than 50 ms; ⌘ frees the edge", () => {
    const { p, clip } = setup();
    // The nearest line is past the shortest clip: the edge stops where the pointer is.
    expect(edgeTarget(p, PPS, clip, "start", 94_000, true)).toEqual({ at: 94_000, snapped: false });
    // A clip starting 40 ms before a line: its right edge does not snap there (40 ms < 50 ms).
    const q = ok(placeClip(p, p.tracks[0]!.id, p.pool[0]!.id, 55_680, 0, 20_000));
    const short = q.tracks[0]!.clips[1]!.id;
    expect(edgeTarget(q, PPS, short, "end", 57_000, true)).toEqual({ at: 57_000, snapped: false });
    expect(edgeTarget(q, PPS, short, "end", 70_000, true)).toEqual({ at: 72_000, snapped: true });
    expect(edgeTarget(p, PPS, clip, "end", 100_123, false)).toEqual({ at: 100_123, snapped: false });
    expect(edgeTarget(p, PPS, clip, "end", 48_500, false)).toEqual({ at: 48_960, snapped: false }); // 20 ms shortest
  });
});

describe("the magnet's lines follow the zoom (owner's notes, 2026-12-21)", () => {
  it("holds eighths zoomed out, then sixteenths and thirty-seconds as the Deck draws them", () => {
    const { p } = setup();
    const near = (pps: number) => snapToLine(p, pps, 3 * (EIGHTH / 4) + 10);
    expect([near(50), near(200), near(600), near(1_200)]).toEqual([EIGHTH, EIGHTH, EIGHTH, (3 * EIGHTH) / 4]);
    expect(snapToLine(p, 600, EIGHTH / 2 + 10)).toBe(EIGHTH / 2);
  });
});
