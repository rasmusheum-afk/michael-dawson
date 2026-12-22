import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseProject, parseProjectFile, resolveTrack, swapEntries, type Project } from "./index.ts";

// Format 42 lays old takes into clips (docs/spec/systems/project.md). What an older project played
// is what it plays now, and nothing it held gets lost.
const R = 48_000;

const SAVED = readFileSync(new URL("../../../tests/fixtures/revisions/revision-7.json", import.meta.url), "utf8");

/** A format 41 project: one 10 s clip at 2 s on Lead, and takes over it. */
function old(takes: { id: string; start: number; length: number; fade?: number }[]): Record<string, unknown> {
  const r = parseProjectFile(SAVED);
  if (!r.ok) throw new Error(r.reason);
  const p = r.value.project;
  const s = { ...p.pool[0]!, id: "s80", name: "Lead", length: 10 * R, origin: 0, synced: false };
  delete (s as { stampedBy?: string }).stampedBy;
  const c = { ...p.tracks[0]!.clips[0]!, id: "c80", name: "Lead", source: "s80", sourceStart: 0, start: 2 * R, length: 10 * R };
  const track = { ...p.tracks[0]!, name: "Lead", clips: [c], takes: takes.map((k) => ({ ...c, id: k.id, name: "Take 1", source: "s90", start: k.start, length: k.length, sourceStart: k.start - 2 * R, fadeIn: k.fade ?? null, fadeOut: k.fade ?? null })) };
  return JSON.parse(JSON.stringify({ ...p, format: 41, sets: [], pool: [s, { ...s, id: "s90", name: "Take 1", fingerprint: "b", origin: 2 * R, synced: true }], tracks: [track], auxes: p.auxes.map((x) => ({ ...x, takes: [] })) })) as Record<string, unknown>;
}
const open = (o: unknown): Project => {
  const r = parseProject(o);
  if (!r.ok) throw new Error(r.reason);
  return r.value;
};

describe("takes of older projects laid into clips", () => {
  it("still offers, in time, a file whose clip a take covered entirely", () => {
    const p = open(old([{ id: "k1", start: 2 * R, length: 10 * R }]));
    const t = p.tracks[0]!;
    expect(t.clips.map((c) => c.source)).toEqual(["s90"]);
    const lead = p.pool.find((s) => s.name === "Lead")!;
    const e = swapEntries(p, { ti: 0, from: 3 * R, to: 4 * R }).find((x) => x.source === lead.id);
    expect(e?.zero).toBe(2 * R);
  });

  it("keeps the short crossfade at the edges of a recording, whose own 5 ms fades were set", () => {
    const p = open(old([{ id: "k1", start: 3 * R, length: 2 * R, fade: 240 }]));
    const out = resolveTrack(p.tracks[0]!, p.rate, p.pool);
    const first = [...out].sort((a, b) => a.start - b.start)[0]!;
    // The clip beneath runs on under the take's first milliseconds, so nothing dips.
    expect(first.start + first.length).toBeGreaterThan(3 * R);
  });

  it("gives a piece cut off by a take the same id in every step of a saved history", () => {
    const a = old([{ id: "k1", start: 3 * R, length: R }]);
    const b = { ...old([{ id: "k1", start: 3 * R, length: R }]), nextId: 77 };
    const ids = (p: Project) => p.tracks[0]!.clips.map((c) => c.id).sort();
    expect(ids(open(b))).toEqual(ids(open(a)));
    expect(new Set(ids(open(a))).size).toBe(3);
  });
});
