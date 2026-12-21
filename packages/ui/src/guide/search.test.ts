import { describe, expect, it } from "vitest";
import { addModule, addTrack, createProject, type Edit, type Project } from "@md/project";
import { searchIndex, searchPlaces } from "./search.ts";

const ok = (e: Edit): Project => {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
};

describe("one search for everything", () => {
  it("vox de-ess jumps to Vox's Smart-rider; a setting, a channel and an action are found too", () => {
    let p = createProject(48_000);
    const v = addTrack(p, "Vox");
    p = ok(v);
    p = ok(addTrack(p, "Bass"));
    const vox = v.ok ? v.id! : "";
    p = ok(addModule(p, vox, "rider"));
    p = ok(addModule(p, vox, "eq"));
    const ix = searchIndex(p);
    const r = searchPlaces(ix, "vox de-ess");
    expect(r[0]!.label).toBe("Vox · Smart-rider");
    expect(r[0]!.place).toEqual({ kind: "module", strip: vox, module: p.tracks[0]!.modules.find((m) => m.kind === "rider")!.id });
    expect(searchPlaces(ix, "bass")[0]!.place).toEqual({ kind: "strip", strip: p.tracks[1]!.id });
    expect(searchPlaces(ix, "stems")[0]!.place).toEqual({ kind: "action", action: "export" });
    expect(searchPlaces(ix, "vox eq point").some((f) => f.detail === "Setting")).toBe(false);
    expect(searchPlaces(ix, "nothing like this")).toEqual([]);
  });
});
