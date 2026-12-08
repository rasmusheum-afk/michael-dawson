import { describe, expect, it } from "vitest";
import { addSource, addTrack, createProject, placeClip, type Edit, type Project } from "@md/project";
import { EMPTY_VIEW, fillWith, fitPps, followPlayhead, MAX_PPS, scrollPx, tAt, xOf, zoomAt, zoomStep, type DeckView } from "./geometry.ts";

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

// One channel with a 60 s clip from 0 at 48 kHz, on an 800 px canvas.
const W = 800;
function setup(): { p: Project; v: DeckView } {
  let p = createProject(48_000);
  const s = addSource(p, { name: "Song", fingerprint: "f", length: 60 * 48_000 as never, channels: 1 });
  p = ok(s);
  const t = addTrack(p, "Song");
  p = ok(t);
  p = ok(placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0));
  return { p, v: { ...EMPTY_VIEW, pps: fitPps(48_000, 60 * 48_000, W) } };
}

describe("Deck navigation (p. 17)", () => {
  const { p, v } = setup();
  it("⌘ + wheel keeps the time under the pointer where it is", () => {
    const x = 333;
    const before = tAt(p, v, x);
    const z = zoomAt(p, v, 4, x, W);
    expect(z.pps).toBeCloseTo(v.pps * 4, 9);
    expect(Math.abs(tAt(p, z, x) - before)).toBeLessThanOrEqual(1);
  });
  it("never zooms out past the whole session, nor in past 900 pps", () => {
    expect(zoomAt(p, v, 0.1, 100, W)).toBe(v);
    const deep = zoomAt(p, v, 1e6, 100, W);
    expect(deep.pps).toBe(MAX_PPS);
  });
  it("+ and − zoom around the playhead when it is in view", () => {
    const at = 20 * 48_000;
    const z = zoomStep(p, { ...v, playhead: at }, 1.4, W);
    expect(Math.abs(xOf(p, z, at) - xOf(p, { ...v, playhead: at }, at))).toBeLessThan(0.01);
  });
  it("scrolls by pixels and stops at the session's ends", () => {
    const z = zoomAt(p, v, 10, 0, W);
    const s = scrollPx(p, z, 100, W);
    expect(s.t0 - z.t0).toBe(Math.round((100 / z.pps) * 48_000));
    expect(scrollPx(p, z, -1e6, W).t0).toBe(0);
    const end = scrollPx(p, z, 1e9, W);
    expect(xOf(p, end, 60 * 48_000)).toBeCloseTo(W, 0);
  });
  it("double-click on a clip fills the view with it, length × 1.1", () => {
    const f = fillWith(p, v, 48_000, 48_000, W);
    expect(f.pps).toBeCloseTo(W / 1.1, 6);
    expect(xOf(p, f, 48_000)).toBeCloseTo(W * 0.05 / 1.1, 0);
  });
  it("pages when the playhead passes 94 % of the width", () => {
    const z = zoomAt(p, v, 10, 0, W);
    const span = (W / z.pps) * 48_000;
    const inside = { ...z, playhead: Math.round(z.t0 + span * 0.9) };
    expect(followPlayhead(p, inside, W)).toBe(inside);
    const past = { ...z, playhead: Math.round(z.t0 + span * 0.95) };
    expect(followPlayhead(p, past, W).t0).toBe(past.playhead);
  });
});
