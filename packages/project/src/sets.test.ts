import { describe, expect, it } from "vitest";
import { addSource, addTrack, cutClip, deleteClip, placeClip, removeArea, setFromArea } from "./edits.ts";
import { breakSet, makeSet, renameSet, selectionSet, setCounts, setOf, tiersShown, toggleMember, withMates } from "./sets.ts";
import { History } from "./history.ts";
import { createProject, type Edit, type Project } from "./model.ts";
import { parseProject } from "./file.ts";

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

// Three channels, one 2 s clip on each.
function setup() {
  let p = createProject(48_000);
  const s = addSource(p, { name: "A", fingerprint: "a", length: 96_000 as never, channels: 1 });
  p = ok(s);
  const ids: string[] = [];
  for (const name of ["Bass", "Keys", "Guitar"]) {
    const t = addTrack(p, name);
    p = ok(t);
    const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", 0);
    p = ok(c);
    ids.push(c.ok ? c.id! : "");
  }
  return { p, ids };
}

describe("sets and set tiers (pp. 33–34)", () => {
  it("⌘G in tier 1 makes the set in the first tier where none of the clips is in a set", () => {
    const { p, ids } = setup();
    const a = makeSet(p, [ids[0]!, ids[1]!], 1);
    expect(a.ok && a.tier).toBe(2);
    const q = ok(a);
    expect(q.sets[0]!.name).toBe("Set 1");
    const b = makeSet(q, [ids[1]!, ids[2]!], 1);
    expect(b.ok && b.tier).toBe(3); // Keys is already in a set in tier 2
    const r = ok(b);
    expect(setOf(r, ids[1]!, 2)!.name).toBe("Set 1");
    expect(setOf(r, ids[1]!, 3)!.name).toBe("Set 2");
    expect(setCounts(r).slice(0, 4)).toEqual([0, 1, 1, 0]);
    expect(tiersShown(r)).toBe(4);
    expect(tiersShown(p)).toBe(2);
  });

  it("in a higher tier the set is made there, taking its clips from that tier's other sets", () => {
    const { p, ids } = setup();
    let q = ok(makeSet(p, [ids[0]!, ids[1]!], 2));
    q = ok(makeSet(q, [ids[1]!, ids[2]!], 2));
    expect(q.sets.map((s) => [s.name, s.ids.length])).toEqual([["Set 2", 2]]); // Set 1 fell to one clip
  });

  it("refuses fewer than two clips, changing nothing", () => {
    const { p, ids } = setup();
    const r = makeSet(p, [ids[0]!], 1);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("Select two or more clips to make a set.");
  });

  it("picks a clip with its mates in a higher tier, and knows a selection that is a set", () => {
    const { p, ids } = setup();
    const q = ok(makeSet(p, [ids[0]!, ids[2]!], 2));
    expect(withMates(q, [ids[0]!], 2)).toEqual([ids[0], ids[2]]);
    expect(withMates(q, [ids[0]!], 1)).toEqual([ids[0]]);
    expect(selectionSet(q, [ids[2]!, ids[0]!], 3)!.tier).toBe(2);
  });

  it("⇧-click edits the selected set: joining leaves the tier's other set, leaving one clip dissolves it", () => {
    const { p, ids } = setup();
    let q = ok(makeSet(p, [ids[0]!, ids[1]!], 2));
    const set = q.sets[0]!.id;
    const j = toggleMember(q, set, ids[2]!);
    expect(j.ok && j.joined).toBe(true);
    q = ok(j);
    q = ok(toggleMember(q, set, ids[0]!));
    q = ok(toggleMember(q, set, ids[1]!));
    expect(q.sets).toEqual([]);
  });

  it("renames within 24 characters and breaks a set", () => {
    const { p, ids } = setup();
    let q = ok(makeSet(p, [ids[0]!, ids[1]!], 2));
    const id = q.sets[0]!.id;
    q = ok(renameSet(q, id, "  Chorus  "));
    expect(q.sets[0]!.name).toBe("Chorus");
    expect(renameSet(q, id, "x".repeat(25)).ok).toBe(false);
    expect(ok(breakSet(q, id)).sets).toEqual([]);
  });

  it("pieces of a cut clip stay in its sets; a deleted member leaves, and a set of one dissolves on the next step", () => {
    const { p, ids } = setup();
    let q = ok(makeSet(p, [ids[0]!, ids[1]!], 2));
    const cut = cutClip(q, ids[0]!, 48_000);
    q = ok(cut);
    expect(q.sets[0]!.ids).toContain(cut.ok ? cut.id : "");
    q = ok(removeArea(q, 0, 0, 10_000, 20_000)); // a hole in the first piece: its right part is new
    expect(q.sets[0]!.ids.length).toBe(4);
    const h = new History(q);
    h.apply("Delete", (x) => deleteClip(x, ids[1]!), 0);
    expect(h.project.sets[0]!.ids).not.toContain(ids[1]);
    const h2 = new History(ok(makeSet(p, [ids[0]!, ids[1]!], 2)));
    h2.apply("Delete", (x) => deleteClip(x, ids[1]!), 0);
    expect(h2.project.sets).toEqual([]);
  });

  it("⌘G on an area cuts at its edges and makes the inner pieces a set, playing as before", () => {
    const { p } = setup();
    const r = setFromArea(p, 0, 2, 24_000, 72_000, 1);
    const q = ok(r);
    expect(r.ok && r.tier).toBe(2);
    expect(q.sets[0]!.ids).toHaveLength(3);
    for (const t of q.tracks) expect(t.clips.map((c) => [c.start, c.length])).toEqual([[0, 24_000], [24_000, 48_000], [72_000, 24_000]]);
    expect(setFromArea(p, 0, 0, 24_000, 72_000, 1).ok).toBe(false);
  });

  it("keeps sets through a save", () => {
    const { p, ids } = setup();
    const q = ok(makeSet(p, [ids[0]!, ids[1]!], 2));
    const back = parseProject(JSON.parse(JSON.stringify(q)));
    if (!back.ok) throw new Error(back.reason);
    expect(back.value).toEqual(q);
  });
});
