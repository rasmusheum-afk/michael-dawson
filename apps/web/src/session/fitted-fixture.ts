// A channel with one clip and a new Smart-rider, for the fitted rider's tests.
import { samples, addModule, addSource, addTrack, createProject, placeClip, type Clip, type Edit, type Project } from "@md/project";

export function addClipAsProject(length: number, start = 24_000, rate = 48_000): { p: Project; clips: readonly Clip[]; strip: string; module: string } {
  const ok = (e: Edit) => {
    if (!e.ok) throw new Error(e.reason);
    return e;
  };
  const s = ok(addSource(createProject(rate), { name: "Vox", fingerprint: "f1", length: samples(length), channels: 1 }));
  const t = ok(addTrack(s.project, "Vox"));
  const c = ok(placeClip(t.project, t.id!, s.id!, samples(start)));
  const m = ok(addModule(c.project, t.id!, "rider"));
  return { p: m.project, clips: m.project.tracks[0]!.clips, strip: t.id!, module: m.id! };
}
