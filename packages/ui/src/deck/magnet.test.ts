import { describe, expect, it } from "vitest";
import { addSource, addTrack, createProject, placeClip, type Edit, type Project } from "@md/project";
import { magnetStart } from "./geometry.ts";

function ok(e: Edit): Project & { id?: string | undefined } {
  if (!e.ok) throw new Error(e.reason);
  return Object.assign(e.project, { id: e.id });
}

// Two channels: A's clip at 1 s and B's clip (the one dragged) at 6.25 s, each the whole 10 s source.
function two() {
  let p: Project = createProject(48_000);
  const s = ok(addSource(p, { name: "x", fingerprint: "x", length: 480_000 as never, channels: 1 }));
  p = s;
  const a = ok(addTrack(p, "A"));
  p = ok(placeClip(a, a.id!, s.id!, 48_000));
  const b = ok(addTrack(p, "B"));
  p = ok(placeClip(b, b.id!, s.id!, 300_000));
  const moving = p.tracks[1]!.clips[0]!;
  return { p, moving };
}

describe("the clip magnet (owner's notes, 2026-12-09)", () => {
  // At 100 px a second, 10 px is 0.1 s: 4 800 samples.
  it("pulls a dragged clip's start onto another clip's start on another channel", () => {
    const { p, moving } = two();
    expect(magnetStart(p, 100, [moving.id], 48_000 + 3_000, moving.length)).toEqual({ start: 48_000, to: "clip" });
  });
  it("pulls its end onto another clip's start, and its start onto another's end", () => {
    const { p, moving } = two();
    const aEnd = 48_000 + p.tracks[0]!.clips[0]!.length;
    // Our end 2 000 samples past A's start comes back onto it.
    expect(magnetStart(p, 100, [moving.id], 48_000 - moving.length + 2_000, moving.length)).toEqual({ start: 48_000 - moving.length, to: "clip" });
    expect(magnetStart(p, 100, [moving.id], aEnd - 4_000, moving.length)).toEqual({ start: aEnd, to: "clip" });
  });
  it("falls back to the grid's eighths when no clip edge is near, and never pulls onto itself", () => {
    const { p, moving } = two();
    const r = magnetStart(p, 100, [moving.id], 200_000, moving.length);
    expect(r.to).toBe("grid");
    expect(magnetStart(p, 100, [moving.id], 300_000 + 1_000, moving.length).to).toBe("grid");
  });
  it("reaches less far in time when zoomed in: 10 px, not a fixed time", () => {
    const { p, moving } = two();
    expect(magnetStart(p, 1_000, [moving.id], 48_000 + 3_000, moving.length).to).toBe("grid");
  });
});
