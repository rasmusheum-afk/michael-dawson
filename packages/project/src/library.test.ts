import { describe, expect, it } from "vitest";
import { addSource, addTrack, placeClip, setClipGainDb } from "./edits.ts";
import { joinFamily } from "./swap.ts";
import { folderTotal, libraryList, libraryUses, takeOwner } from "./library.ts";
import { createProject, type Edit, type Project } from "./model.ts";

const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};
const id = (e: Edit): string => (e.ok ? e.id! : "");

function song() {
  let p = createProject(48_000);
  const kick = addSource(p, { name: "kick", fingerprint: "k", length: 48_000 as never, channels: 1 });
  p = ok(kick);
  const vox = addSource(p, { name: "vox", fingerprint: "v", length: 96_000 as never, channels: 1 });
  p = ok(vox);
  const alt = addSource(p, { name: "vox 2", fingerprint: "v2", length: 96_000 as never, channels: 1 });
  p = ok(alt);
  const t = addTrack(p, "Drums");
  p = ok(t);
  p = ok(placeClip(p, id(t), id(kick), 0));
  const first = p.tracks[0]!.clips[0]!.id;
  p = ok(placeClip(p, id(t), id(kick), 96_000));
  p = ok(setClipGainDb(p, first, -6));
  const v = addTrack(p, "Vocal");
  p = ok(v);
  p = ok(placeClip(p, id(v), id(vox), 0));
  p = ok(joinFamily(p, 1, id(alt)));
  return p;
}

const files = [
  { name: "Drums/kick.wav", fingerprint: "k", bytes: 10, modified: 1 },
  { name: "Vocals/vox.wav", fingerprint: "v", bytes: 10, modified: 3 },
  { name: "Vocals/vox 2.wav", fingerprint: "v2", bytes: 10, modified: 2 },
  { name: "Vocals/Old/scratch.wav", fingerprint: "s", bytes: 10, modified: 4 },
];

describe("the Audio Library's uses (pp. 10–12)", () => {
  it("lists every use of a file with what was done to it, and no use for an unused file", () => {
    const p = song();
    const u = libraryUses(p, "k");
    expect(u.map((x) => [x.trackName, x.start])).toEqual([["Drums", 0], ["Drums", 96_000]]);
    expect(u[0]!.edits).toContain("−6.0 dB");
    expect(u[1]!.edits).toEqual([]);
    expect(libraryUses(p, "s")).toEqual([]);
  });

  it("says which channel a file is filed under", () => {
    const p = song();
    expect(takeOwner(p, "v2")).toBe("Vocal");
    expect(takeOwner(p, "k")).toBeNull();
  });

  it("totals a folder at every depth: files and uses", () => {
    const p = song();
    expect(folderTotal(p, files, "Vocals")).toEqual({ files: 3, uses: 1 });
    expect(folderTotal(p, files, "")).toEqual({ files: 4, uses: 3 });
  });

  it("filters, searches and sorts", () => {
    const p = song();
    const list = (o: Partial<Parameters<typeof libraryList>[2]>) => libraryList(p, files, { folder: "", deep: true, search: "", filter: "all", sort: "name", ...o }).map((f) => f.name);
    expect(list({ folder: "Vocals", deep: false })).toEqual(["Vocals/vox 2.wav", "Vocals/vox.wav"]);
    expect(list({ filter: "unused" })).toEqual(["Vocals/Old/scratch.wav", "Vocals/vox 2.wav"]);
    expect(list({ filter: "used", sort: "uses" })).toEqual(["Drums/kick.wav", "Vocals/vox.wav"]);
    expect(list({ sort: "date" })[0]).toBe("Vocals/Old/scratch.wav");
    expect(list({ search: "SCRATCH", folder: "Vocals", deep: false })).toEqual(["Vocals/Old/scratch.wav"]);
  });
});
