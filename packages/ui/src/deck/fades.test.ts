import { describe, expect, it } from "vitest";
import { addSource, addTrack, createProject, placeClip, resolveTrack, type Edit, type Project } from "@md/project";
import { crossfadesOf, envelopeAt } from "./paint.ts";

// Owner's list, 2026-12-20: "Fades not working?" and "Crossfades unclear". The Deck draws each
// clip's waveform at the level its fades play it at, and draws every crossfade with its length.
const RATE = 48_000;
const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};

function two(overlap: number) {
  let p = ok(addSource(createProject(RATE), { name: "A", fingerprint: "f", length: (RATE * 4) as never, channels: 1 }));
  p = ok(addTrack(p, "A"));
  p = ok(placeClip(p, p.tracks[0]!.id, p.pool[0]!.id, 0, 0, RATE * 2));
  p = ok(placeClip(p, p.tracks[0]!.id, p.pool[0]!.id, RATE * 2 - overlap, RATE, RATE * 2));
  return p;
}

describe("fades drawn as they play", () => {
  it("draws a fade-out's waveform at the fade's own level, half way down at its middle", () => {
    let p = two(0);
    const t = p.tracks[0]!;
    p = { ...p, tracks: [{ ...t, clips: [{ ...t.clips[0]!, fadeOut: RATE as never }, t.clips[1]!] }] };
    const pieces = resolveTrack(p.tracks[0]!, RATE, p.pool).filter((x) => x.clip === p.tracks[0]!.clips[0]!.id);
    expect(envelopeAt(pieces, RATE * 0.5)).toBe(1);
    expect(envelopeAt(pieces, RATE * 1.5)).toBeCloseTo(0.5, 3);
    expect(envelopeAt(pieces, RATE * 2 - 1)).toBeLessThan(0.001);
  });

  it("finds a crossfade where two clips overlap, as long as the overlap, and none where they only touch", () => {
    const p = two(RATE / 10);
    const xf = crossfadesOf(resolveTrack(p.tracks[0]!, RATE, p.pool), RATE / 1000);
    expect(xf).toEqual([{ from: RATE * 2 - RATE / 10, to: RATE * 2, root: true }]);
    expect(crossfadesOf(resolveTrack(two(0).tracks[0]!, RATE, two(0).pool), RATE / 1000)).toEqual([]);
  });
});
