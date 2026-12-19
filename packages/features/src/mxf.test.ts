import { describe, expect, it } from "vitest";
import { addSource, addTrack, createProject, findClip, placeClip, trimEnd, type Edit, type Project } from "@md/project";
import { applyMagic, magicKey, magicSteps, magicSummary, planMagic, restyleMagic, type MxfEar } from "./mxf.ts";

const RATE = 48_000;
const S = (sec: number) => Math.round(sec * RATE);

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

/** Two takes on one channel meeting at 1 s: A is the first second of a 2 s source, B the second. */
function setup() {
  let p = createProject(RATE);
  const sa = addSource(p, { name: "Take 1", fingerprint: "a", length: S(2) as never, channels: 1 });
  p = ok(sa);
  const sb = addSource(p, { name: "Take 2", fingerprint: "b", length: S(2) as never, channels: 1 });
  p = ok(sb);
  const t = addTrack(p, "Strings");
  p = ok(t);
  const a = placeClip(p, t.ok ? t.id! : "", sa.ok ? sa.id! : "", 0, 0, S(1));
  p = ok(a);
  const b = placeClip(p, t.ok ? t.id! : "", sb.ok ? sb.id! : "", S(1), S(1), S(1));
  p = ok(b);
  return { p, a: a.ok ? a.id! : "", b: b.ok ? b.id! : "" };
}

const ear = (shared = true): MxfEar => ({
  analyze: () => ({ shared, cents: 16, reference: 110, a: [{ f: 110, mag: 1 }, { f: 220, mag: 0.5 }], b: [{ f: 110.5, mag: 1 }, { f: 277.2, mag: 0.4 }] }),
});

const area = (from: number, to: number, first = 0, last = 0) => ({ first, last, from: S(from), to: S(to) });

describe("Magic crossfade (pp. 28–30)", () => {
  it("plans a join with its recipe: the pair, the area, the join and the detune", () => {
    const { p, a, b } = setup();
    const plan = planMagic(p, area(0.75, 1.25), ear());
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.recipe.a.id).toBe(a);
    expect(plan.recipe.b.id).toBe(b);
    expect(plan.recipe.join).toBe(S(1));
    expect(plan.recipe.cents).toBe(16);
    expect(plan.recipe.note).toBe("A2");
    expect(plan.recipe.capMs).toBe(5);
    expect(plan.recipe.steps).toEqual({ pitch: true, phase: true, blend: true });
  });

  it("refuses in plain words and names the chords when there is no shared note", () => {
    const { p } = setup();
    const r = (x: ReturnType<typeof planMagic>) => (x.ok ? "" : x.reason);
    expect(r(planMagic(p, null, ear()))).toMatch(/Highlight an area on one channel/);
    expect(r(planMagic(p, area(0.75, 1.25, 0, 1), ear()))).toMatch(/one channel/);
    expect(r(planMagic(p, area(0.2, 0.6), ear()))).toMatch(/only one clip/);
    expect(r(planMagic(p, area(0.75, 1.25), ear(false)))).toBe("No shared note. The first clip ends on A2 + A3 and the second starts on A2 + C♯4.");
    expect(r(planMagic(p, area(0.93, 1.07), ear()))).toMatch(/too short/);
    expect(r(planMagic(p, area(0.98, 1.25), ear()))).toMatch(/too close to the edge/);
  });

  it("refuses when there is no spare audio beyond the first clip's edge", () => {
    let { p, a } = setup();
    // Take 1 is cut short at its source's end: nothing to overlap with.
    const f = findClip(p, a)!;
    p = ok(trimEnd(p, a, S(1)));
    p = { ...p, pool: p.pool.map((s) => (s.id === f.clip.source ? { ...s, length: S(1) as never } : s)) };
    const plan = planMagic(p, area(0.75, 1.25), ear());
    expect(plan.ok ? "" : plan.reason).toMatch(/no spare audio beyond the edge of the first clip/);
  });

  it("puts in three tied clips that meet sample-exactly, the second moved by the phase shift", () => {
    const { p, a, b } = setup();
    const plan = planMagic(p, area(0.75, 1.25), ear());
    if (!plan.ok) throw new Error(plan.reason);
    const e = applyMagic(p, plan.row, { ...plan.recipe, shift: 12 });
    const q = ok(e);
    const [A, M, B] = q.tracks[0]!.clips;
    expect(A!.id).toBe(a);
    expect(A!.start + A!.length).toBe(M!.start);
    expect(M!.start + M!.length).toBe(B!.start);
    expect(M!.start).toBe(S(0.75));
    expect(B!.start).toBe(S(1.25));
    expect(B!.sourceStart).toBe(S(1.25) + 12);
    // Moved 12 samples later, Take 2 ends where its audio ends.
    expect(B!.sourceStart + B!.length).toBe(S(2));
    expect(A!.joinNext).toBe(M!.id);
    expect(M!.joinNext).toBe(b);
    expect(M!.source).toBe(`mxf:${M!.id}`);
    expect(M!.magic?.shift).toBe(12);
    // The project keeps the recipe, never audio, and nothing else moved.
    expect(JSON.stringify(q)).not.toMatch(/Float32Array/);
  });

  it("removes the first clip when less than 5 ms of it would be left", () => {
    let { p } = setup();
    const c = p.tracks[0]!.clips;
    p = { ...p, tracks: [{ ...p.tracks[0]!, clips: [{ ...c[0]!, start: S(0.6) as never, sourceStart: S(0.6) as never, length: S(0.4) as never }, c[1]!] }] };
    const plan = planMagic(p, { first: 0, last: 0, from: S(0.6) + 100, to: S(1.25) }, ear());
    if (!plan.ok) throw new Error(plan.reason);
    const q = ok(applyMagic(p, plan.row, plan.recipe));
    expect(q.tracks[0]!.clips.length).toBe(2);
    expect(q.tracks[0]!.clips[0]!.magic).not.toBeNull();
  });

  it("refuses a second magic crossfade over the first", () => {
    const { p } = setup();
    const plan = planMagic(p, area(0.75, 1.25), ear());
    if (!plan.ok) throw new Error(plan.reason);
    const q = ok(applyMagic(p, plan.row, plan.recipe));
    const again = planMagic(q, area(0.7, 1.3), ear());
    expect(again.ok ? "" : again.reason).toMatch(/already a magic crossfade/);
  });

  it("a step switched on the card changes the recipe, its key and the second take's audio position", () => {
    const { p } = setup();
    const plan = planMagic(p, area(0.75, 1.25), ear());
    if (!plan.ok) throw new Error(plan.reason);
    const q = ok(applyMagic(p, plan.row, { ...plan.recipe, shift: 12 }));
    const M = q.tracks[0]!.clips[1]!;
    const r = ok(restyleMagic(q, M.id, { steps: { pitch: true, phase: false, blend: true }, shift: 0 }));
    const M2 = r.tracks[0]!.clips[1]!;
    expect(r.tracks[0]!.clips[2]!.sourceStart).toBe(S(1.25));
    expect(r.tracks[0]!.clips[2]!.length).toBe(S(0.75));
    expect(magicKey(M2.magic!)).not.toBe(magicKey(M.magic!));
    expect(restyleMagic(q, M.id, { capMs: 30 }).ok).toBe(false);
  });

  it("says what each step did in this join's numbers", () => {
    const { p } = setup();
    const plan = planMagic(p, area(0.75, 1.25), ear());
    if (!plan.ok) throw new Error(plan.reason);
    const r = { ...plan.recipe, shift: S(0.005), coherence: 0.93, lock: { l0: S(0.2), l1: S(0.28) }, residualCents: 0.2, phaseDeg: -4, hitCap: true };
    // The owner's MXF notes: the slide with its direction, so the sign matches what is heard.
    expect(magicSummary(RATE, r)).toBe("shared note A2, each take glides 8.0 cents to meet, latter take 5.0 ms earlier");
    expect(magicSummary(RATE, { ...r, shift: -S(0.0033) })).toBe("shared note A2, each take glides 8.0 cents to meet, latter take 3.3 ms later");
    const lines = magicSteps(RATE, r);
    expect(lines.pitch).toMatch(/^The latter clip is 16\.0 cents sharp against it\. Each clip moves half of that: the former glides on an S-curve to \+8\.0 cents by the lock region and holds it; the latter holds −8\.0 cents/);
    expect(lines.pitch).toContain("(80 ms)");
    expect(magicSteps(RATE, { ...r, cents: 0.3 }).pitch).toMatch(/^The clips are in tune/);
    expect(lines.shared).toBe("Shared notes: A2 + A3 → A2 + C♯4 · overlap 500 ms");
    expect(lines.phase).toBe("Latter clip 5.00 ms earlier, so its waves rise and fall with the former's in the lock region.");
    expect(lines.blend).toMatch(/^Raised cosine over the lock region only, 80 ms: the two gains always add up to one/);
    expect(lines.proof).toBe("pitch left 0.20 cents (within 0.5) · phase left 4° (within 10°) · match 93 %");
    expect(lines.hitCap).toBe(true);
    const off = magicSteps(RATE, { ...r, hitCap: false, steps: { pitch: false, phase: false, blend: false } });
    expect(off.pitch).toBe("Off: each clip keeps its own pitch; the latter is 16.0 cents sharp against the former.");
    expect(off.phase).toMatch(/^Off: a slide of 0/);
    expect(off.blend).toMatch(/hard cut at the join/);
    expect(off.hitCap).toBe(false);
  });
});
