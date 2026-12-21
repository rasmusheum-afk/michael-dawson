import { describe, expect, it } from "vitest";
import { createProject, type Edit, type Project } from "./model.ts";
import { addSource, addTrack, placeClip } from "./edits.ts";
import { addAux, addGroup, addModule, setOutput, setSend, setCompKey } from "./desk.ts";
import { importChannels } from "./importproject.ts";
import { parseProject } from "./file.ts";

const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};
const idOf = (e: Edit) => (e.ok ? e.id! : "");

function other() {
  let p = createProject(48_000);
  const ids: string[] = [];
  for (const name of ["Kick", "Bass", "Vox"]) {
    const s = addSource(p, { name, fingerprint: `fp-${name}`, length: 48_000 as never, channels: 1 });
    p = ok(s);
    const t = addTrack(p, name);
    p = ok(t);
    p = ok(placeClip(p, idOf(t), idOf(s), 0));
    ids.push(idOf(t));
  }
  const a = addAux(p);
  p = ok(setSend(ok(a), ids[2]!, idOf(a), -6));
  const g = addGroup(p);
  p = ok(setOutput(ok(g), ids[1]!, idOf(g)));
  p = ok(addModule(p, ids[1]!, "comp"));
  const comp = p.tracks[1]!.modules.find((m) => m.kind === "comp")!.id;
  p = ok(setCompKey(p, ids[1]!, comp, ids[0]!));
  return { p, ids };
}

describe("import from another project", () => {
  it("brings chosen channels with clips, modules and sends as new ids, an aux along, and leaves the source as it was", () => {
    const { p: src, ids } = other();
    const before = JSON.stringify(src);
    let here = createProject(48_000);
    const s = addSource(here, { name: "Kick", fingerprint: "fp-Kick", length: 48_000 as never, channels: 1 });
    here = ok(s);
    here = ok(addTrack(here, "Gtr"));
    const r = ok(importChannels(here, src, [ids[1]!, ids[2]!], "Song B"));
    expect(JSON.stringify(src)).toBe(before);
    expect(r.tracks.map((t) => t.name)).toEqual(["Gtr", "Bass", "Vox"]);
    // New ids everywhere: none of the brought channels' ids is the source's.
    const all = new Set(r.tracks.flatMap((t) => [t.id, ...t.clips.map((c) => c.id), ...t.modules.map((m) => m.id)]));
    expect(all.size).toBe(r.tracks.reduce((n, t) => n + 1 + t.clips.length + t.modules.length, 0));
    // The aux came along and Vox sends to it; Bass's group stays behind, so it goes to the master.
    expect(r.auxes.map((a) => a.name)).toEqual(["Aux 1"]);
    expect(r.tracks[2]!.sends[0]!.aux).toBe(r.auxes[0]!.id);
    expect(r.tracks[1]!.out).toBeUndefined();
    // Kick stays behind, so the Compressor's sidechain from it is let go.
    const comp = r.tracks[1]!.modules.find((m) => m.kind === "comp")!;
    expect("key" in comp).toBe(false);
    // Sources are new only when not already here by fingerprint.
    expect(r.pool.map((x) => x.fingerprint)).toEqual(["fp-Kick", "fp-Bass", "fp-Vox"]);
    expect(r.tracks[1]!.clips[0]!.source).toBe(r.pool[1]!.id);
    // And it is a project that reads back.
    expect(parseProject(JSON.parse(JSON.stringify(r))).ok).toBe(true);
  });

  it("keeps a sidechain whose source comes too, and joins a group of the same name", () => {
    const { p: src, ids } = other();
    let here = createProject(48_000);
    here = ok(addGroup(here));
    const r = ok(importChannels(here, src, [ids[0]!, ids[1]!], "Song B"));
    const bass = r.tracks.find((t) => t.name === "Bass")!;
    const kick = r.tracks.find((t) => t.name === "Kick")!;
    expect(bass.out).toBe(here.groups![0]!.id);
    const comp = bass.modules.find((m) => m.kind === "comp")!;
    expect(comp.kind === "comp" && comp.design === "loom" && comp.key).toBe(kick.id);
  });

  it("a brought aux's sidechain from a channel left behind is let go, and one from a brought channel follows it", () => {
    // A bug scan of revision 8: the aux kept the other project's channel id, which here could
    // name a different channel.
    const { p: src0, ids } = other();
    const aux = src0.auxes[0]!.id;
    let src = ok(addModule(src0, aux, "comp"));
    const comp = src.auxes[0]!.modules.find((m) => m.kind === "comp")!.id;
    src = ok(setCompKey(src, aux, comp, ids[0]!));
    // Here, a channel already has the id the Kick had there.
    let here = createProject(48_000);
    while (!here.tracks.some((t) => t.id === ids[0])) here = ok(addTrack(here, `Ch ${here.tracks.length + 1}`));
    const keyOf = (r: Project) => {
      const m = r.auxes[0]!.modules.find((x) => x.kind === "comp")!;
      return m.kind === "comp" && m.design === "loom" ? m.key : undefined;
    };
    // Vox brings the aux; the Kick stays behind: the aux's sidechain is let go.
    const r = ok(importChannels(here, src, [ids[2]!], "Song B"));
    expect(r.auxes.map((a) => a.name)).toEqual(["Aux 1"]);
    expect(keyOf(r)).toBeUndefined();
    // With the Kick brought too, the sidechain follows the brought Kick.
    const r2 = ok(importChannels(here, src, [ids[0]!, ids[2]!], "Song B"));
    expect(keyOf(r2)).toBe(r2.tracks.find((t) => t.name === "Kick" && t.id !== ids[0])!.id);
    expect(parseProject(JSON.parse(JSON.stringify(r2))).ok).toBe(true);
  });

  it("refuses in words, changing nothing", () => {
    const { p: src, ids } = other();
    expect(importChannels(createProject(44_100), src, [ids[0]!], "Song B")).toEqual({ ok: false, reason: "Song B runs at 48000 Hz and this project at 44100 Hz: channels come in only between projects at the same rate." });
    expect(importChannels(createProject(48_000), src, [], "Song B")).toEqual({ ok: false, reason: "Tick at least one channel to bring in." });
  });
});
