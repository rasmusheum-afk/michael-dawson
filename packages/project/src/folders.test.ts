// The Library's channel folders, a file's sync and its removal, and files swapped in from other
// channels (owner's notes, 2026-12-10; docs/spec/panels/audio-library.md).
import { describe, expect, it } from "vitest";
import { addSource, addTrack, deleteClip, freeTrackName, placeClip } from "./edits.ts";
import { parseProject, parseProjectFile, projectFile } from "./file.ts";
import { alignSource, channelFolders, inChannel, looseFiles, removeSource, setSourceHit } from "./library.ts";
import { createProject, PROJECT_FORMAT, type Edit, type Project } from "./model.ts";
import { joinFamily, layOver, leaveFamily, moveToFamily, sourceZero, swapEntries, swapIn, tidyStamps } from "./swap.ts";

const RATE = 48_000;
const BAR1 = 230_400; // bar 1 after two bars of pre-roll at 100 BPM in 4/4
const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};
const id = (e: Edit): string => (e.ok ? e.id! : "");
const why = (e: Edit): string => (e.ok ? "" : e.reason);

// Lead (lead.wav on bar 1, with lead 2.wav filed under it), Double (double.wav on bar 1), and two
// files in no channel: spare.wav in the pool, synced, and loose.wav only on disk.
function song() {
  let p = createProject(RATE);
  const files: Record<string, string> = {};
  for (const [name, fp, len] of [["lead", "L", 8 * RATE], ["lead 2", "L2", 8 * RATE], ["double", "D", 8 * RATE], ["spare", "S", 4 * RATE]] as const) {
    const s = addSource(p, { name, fingerprint: fp, length: len as never, channels: 1 });
    p = ok(s);
    files[name] = id(s);
  }
  const lead = addTrack(p, "Lead");
  p = ok(lead);
  p = ok(placeClip(p, id(lead), files.lead!, BAR1));
  const dbl = addTrack(p, "Double");
  p = ok(dbl);
  p = ok(placeClip(p, id(dbl), files.double!, BAR1));
  p = ok(joinFamily(p, 0, files["lead 2"]!));
  p = ok(alignSource(p, files.spare!, BAR1 + RATE));
  const disk = [
    { name: "lead.wav", fingerprint: "L", bytes: 1 },
    { name: "lead 2.wav", fingerprint: "L2", bytes: 1 },
    { name: "double.wav", fingerprint: "D", bytes: 1 },
    { name: "spare.wav", fingerprint: "S", bytes: 1 },
    { name: "Drums/loose.wav", fingerprint: "X", bytes: 1 },
  ];
  return { p, files, disk };
}

describe("one folder per channel (owner's notes, 2026-12-10)", () => {
  it("lists the files each channel plays and the ones filed under it, and the rest as not in a channel", () => {
    const { p, files, disk } = song();
    const f = channelFolders(p);
    expect(f.map((x) => [x.track.name, x.playing.map((s) => s.name), x.ready.map((s) => s.name)])).toEqual([
      ["Lead", ["lead"], ["lead 2"]],
      ["Double", ["double"], []],
    ]);
    expect(looseFiles(p, disk).map((x) => x.name)).toEqual(["spare.wav", "Drums/loose.wav"]);
    expect(inChannel(p, "L2")).toBe(true);
    // Another channel's file swapped in plays there, so it is listed there too.
    const q = ok(layOver(p, 0, BAR1, BAR1 + RATE, files.double!, BAR1));
    expect(channelFolders(q)[0]!.playing.map((s) => s.name)).toEqual(["double", "lead"]);
  });

  it("a channel's file leaves its folder, moves to another channel's, and a deleted channel's files are not in a channel", () => {
    const { p, files, disk } = song();
    const out = ok(leaveFamily(p, files["lead 2"]!));
    expect(channelFolders(out)[0]!.ready).toEqual([]);
    expect(looseFiles(out, disk).map((x) => x.name)).toContain("lead 2.wav");
    expect(why(leaveFamily(out, files["lead 2"]!))).toBe("lead 2 is not in a channel's folder.");
    const moved = ok(moveToFamily(p, 1, files["lead 2"]!));
    expect(channelFolders(moved).map((x) => x.ready.map((s) => s.name))).toEqual([[], ["lead 2"]]);
    expect(why(moveToFamily(moved, 1, files["lead 2"]!))).toBe("lead 2 is already in Double's folder.");
    expect(why(moveToFamily(p, 1, files.double!))).toBe("double is already in Double's folder.");
    // Lead's channel is taken away: its files are in no channel's folder.
    const gone = { ...p, tracks: p.tracks.slice(1) };
    expect(looseFiles(gone, disk).map((x) => x.name)).toEqual(["lead.wav", "lead 2.wav", "spare.wav", "Drums/loose.wav"]);
  });
});

describe("a file's sync, set once in the sync window", () => {
  it("sets the hit, lines the file up with the song, and keeps that place when it is swapped in", () => {
    const { p, files } = song();
    const s0 = p.pool.find((s) => s.id === files.spare)!;
    expect([sourceZero(s0), s0.synced]).toEqual([BAR1 + RATE, true]);
    const h = ok(setSourceHit(p, files.spare!, 12_000));
    expect(h.pool.find((s) => s.id === files.spare)!.hit).toBe(12_000);
    expect(why(setSourceHit(h, files.spare!, 12_000))).toBe("The hit of spare is already there.");
    expect(why(setSourceHit(h, files.spare!, 4 * RATE))).toBe("That point is outside spare.");
    expect(why(alignSource(h, files.spare!, BAR1 + RATE))).toBe("spare already sits there.");
    expect(why(alignSource(h, files.spare!, -4 * RATE))).toBe("That puts all of spare before the song starts.");
    // Synced, it keeps its place when filed under a channel; an unsynced file lines up with the channel's first clip.
    const j = ok(joinFamily(h, 1, files.spare!));
    expect(sourceZero(j.pool.find((s) => s.id === files.spare)!)).toBe(BAR1 + RATE);
    const st = { ti: 1, from: BAR1 + RATE, to: BAR1 + 2 * RATE };
    const k = ok(swapIn(j, st, files.spare!, swapEntries(j, st).find((e) => e.name === "spare")!.zero));
    expect(k.tracks[1]!.clips.find((c) => c.source === files.spare)).toMatchObject({ source: files.spare, start: BAR1 + RATE, sourceStart: 0, length: RATE });
    expect(sourceZero(p.pool.find((s) => s.id === files["lead 2"])!)).toBe(BAR1);
  });

  it("setting a file's place slides the clips already swapped in from it", () => {
    const { p, files } = song();
    const k = tidyStamps(ok(layOver(p, 0, BAR1 + RATE, BAR1 + 2 * RATE, files["lead 2"]!, BAR1)));
    const mine = (q: Project) => q.tracks[0]!.clips.find((c) => c.source === files["lead 2"])!;
    expect(mine(k).sourceStart).toBe(RATE);
    const a = ok(alignSource(k, files["lead 2"]!, BAR1 + 480));
    expect(mine(a)).toMatchObject({ start: BAR1 + RATE, sourceStart: RATE - 480 });
    expect(a.pool.find((s) => s.id === files["lead 2"])!.synced).toBe(true);
  });
});

describe("removing a file from the project", () => {
  it("is refused while a clip plays it, and otherwise takes it out of the pool", () => {
    const { p, files } = song();
    expect(why(removeSource(p, files.lead!))).toBe("lead plays in 1 clip on Lead. Delete those first, then the file.");
    const k = ok(layOver(p, 0, BAR1, BAR1 + RATE, files["lead 2"]!, BAR1));
    expect(why(removeSource(k, files["lead 2"]!))).toBe("lead 2 plays in 1 clip on Lead. Delete those first, then the file.");
    const r = ok(removeSource(p, files["lead 2"]!));
    expect(r.pool.map((s) => s.name)).toEqual(["lead", "double", "spare"]);
    expect(channelFolders(r)[0]!.ready).toEqual([]);
    const c = ok(deleteClip(p, p.tracks[1]!.clips[0]!.id));
    expect(ok(removeSource(c, files.double!)).pool.some((s) => s.id === files.double)).toBe(false);
  });
});

describe("the project file", () => {
  it("keeps a file's hit through a save, refuses one after its end, and opens format 38 as it was", () => {
    const { p, files } = song();
    const h = ok(setSourceHit(p, files.spare!, 12_000));
    const text = JSON.stringify(projectFile("Song", 1, "", 1, h));
    const back = parseProjectFile(text);
    if (!back.ok) throw new Error(back.reason);
    expect(back.value.project).toEqual(h);
    expect(back.migrated).toEqual([]);
    const bad = parseProjectFile(text.replace('"hit":12000', `"hit":${4 * RATE}`));
    expect(bad.ok ? "" : bad.reason).toContain("A file's hit is after its end.");
    const old = { ...JSON.parse(JSON.stringify(p)), format: 38 };
    const o = parseProject(old);
    if (!o.ok) throw new Error(o.reason);
    expect(o.migrated).toEqual([38, 39, 40, 41, 42, 43, 44]);
    expect(o.value).toEqual({ ...p, format: PROJECT_FORMAT });
  });
});

describe("places typed in the sync window", () => {
  it("reads bar.beat, seconds and minutes, names a place, and refuses what does not read", async () => {
    const { parsePlace, placeName } = await import("./library.ts");
    const p = createProject(RATE);
    expect(parsePlace(p, "1.1")).toBe(BAR1);
    expect(parsePlace(p, "2")).toBe(BAR1 + 4 * 28_800);
    expect(parsePlace(p, "1.3")).toBe(BAR1 + 2 * 28_800);
    expect(parsePlace(p, "12.5 s")).toBe(600_000);
    expect(parsePlace(p, "1:02.5")).toBe(3_000_000);
    expect(parsePlace(p, "1.5")).toBe("Bar 1 has beats 1 to 4.");
    expect(parsePlace(p, "soon")).toBe("Type where it falls as bar.beat, such as 5.1, or in seconds, such as 12.5 s.");
    expect(placeName(p, BAR1)).toBe("1.1");
    expect(placeName(p, BAR1 + 28_800 + 600)).toBe("1.2 + 12.5 ms");
  });
});

describe("a channel made from a file", () => {
  it("never repeats a channel's name, since the Library names each folder after its channel", () => {
    let p = ok(addTrack(createProject(RATE), "Lead"));
    expect(freeTrackName(p, "Bass")).toBe("Bass");
    expect(freeTrackName(p, "Lead")).toBe("Lead 2");
    p = ok(addTrack(p, freeTrackName(p, "Lead")));
    expect(freeTrackName(p, "Lead")).toBe("Lead 3");
    expect(p.tracks.map((t) => t.name)).toEqual(["Lead", "Lead 2"]);
  });
});
