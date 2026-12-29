// Bloom after the owner's Loom B artifact (docs/spec/modules/bloom.md; owner's notes, 2026-12-10):
// a new Bloom starts on the artifact's defaults, every edit is one step that keeps the artifact's
// ranges, the lanes behave as the artifact's (a damper click flips the dampers, points stay in
// time order), the settings survive save and open, and a Bloom from before format 29 opens as it
// was.
import { describe, expect, it } from "vitest";
import { addSource, addTrack, placeClip } from "./edits.ts";
import { addEffect } from "./desk.ts";
import { parseProjectFile, projectFile } from "./file.ts";
import { createProject, samples, type BloomModule, type Edit, type Project } from "./index.ts";
import { addBloomPoint, BLOOM_LOOM_DEFAULTS, bloomDecay, bloomNote, bloomQ, clearBloomLanes, dampersAt, moveBloomPoint, removeBloomPoint, setBloomLoom, setBloomStrings, toggleString } from "./bloom.ts";

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

function withBloom(): { p: Project; clip: string; id: string } {
  let p = createProject(48_000);
  const t = addTrack(p, "Keys");
  p = ok(t);
  const s = addSource(p, { name: "keys", fingerprint: "f", length: samples(96_000), channels: 1 });
  p = ok(s);
  const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", samples(0));
  p = ok(c);
  const clip = c.ok ? c.id! : "";
  const b = addEffect(p, clip, "bloom");
  p = ok(b);
  return { p, clip, id: b.ok ? b.id! : "" };
}

const bloom = (p: Project): BloomModule => p.tracks[0]!.clips[0]!.effects.find((m) => m.kind === "bloom") as BloomModule;

describe("Bloom after Loom B", () => {
  it("starts on the artifact's defaults and keeps its ranges, one step each", () => {
    const { p, clip, id } = withBloom();
    expect(bloom(p).loom).toEqual({ wet: 0.4, gainDb: 9, harmonics: 6, bias: 45, q: 44, decay: 62, dampers: false, strings: "1".repeat(88), lanes: { dampers: [], bias: [], q: [], decay: [] } });
    // The readouts are the artifact's: C4 at 45, Q 1.5, 1.51 s.
    expect(bloomNote(Math.round((45 / 100) * 87))).toBe("C4");
    expect(bloomNote(0)).toBe("A0");
    expect(bloomNote(87)).toBe("C8");
    expect(bloomQ(0.44).toFixed(1)).toBe("1.5");
    expect(bloomDecay(0.62).toFixed(2)).toBe("1.51");
    const why = (patch: Parameters<typeof setBloomLoom>[3]) => {
      const e = setBloomLoom(p, clip, id, patch);
      return e.ok ? "" : e.reason;
    };
    expect(why({ wet: 1.2 })).toBe("Wet/dry goes from 0 to 100 %.");
    expect(why({ gainDb: 30.5 })).toBe("Gain goes from −24 to +30 dB, in half decibels.");
    expect(why({ gainDb: 3.25 })).toBe("Gain goes from −24 to +30 dB, in half decibels.");
    expect(why({ harmonics: 17 })).toBe("Harmonics per string go from 1 to 16.");
    expect(why({ bias: -1 })).toBe("The Bias note goes from A0 to C8.");
    expect(why({ strings: "1".repeat(87) })).toBe("Bloom has 88 strings, each on or off.");
    expect(why({ wet: 0.75, gainDb: -6.5, harmonics: 12 })).toBe("");
  });

  it("switches strings one at a time or all at once", () => {
    const { p, clip, id } = withBloom();
    const none = ok(setBloomStrings(p, clip, id, "0".repeat(88)));
    const c4 = ok(setBloomStrings(none, clip, id, toggleString(bloom(none).loom!.strings, 39)));
    expect(bloom(c4).loom!.strings.indexOf("1")).toBe(39);
    expect([...bloom(c4).loom!.strings].filter((x) => x === "1")).toHaveLength(1);
    // Invert.
    const inv = [...bloom(c4).loom!.strings].map((x) => (x === "1" ? "0" : "1")).join("");
    expect([...bloom(ok(setBloomStrings(c4, clip, id, inv))).loom!.strings].filter((x) => x === "1")).toHaveLength(87);
  });

  it("adds, moves and removes lane points in time order; a damper click flips the dampers", () => {
    const { p, clip, id } = withBloom();
    const len = { from: 0, to: 96_000 };
    // The damper lane is up before its first point: the first click puts them down, the next up.
    let q = ok(addBloomPoint(p, clip, id, "dampers", 24_000, 0.3, len));
    q = ok(addBloomPoint(q, clip, id, "dampers", 48_000, 0.9, len));
    expect(bloom(q).loom!.lanes.dampers).toEqual([{ at: 24_000, v: 1 }, { at: 48_000, v: 0 }]);
    // A click between them flips what they were there: down, so up.
    q = ok(addBloomPoint(q, clip, id, "dampers", 30_000, 0, len));
    expect(bloom(q).loom!.lanes.dampers.map((x) => x.v)).toEqual([1, 0, 0]);
    expect(dampersAt(bloom(q).loom!.lanes.dampers, 10_000)).toBe(0);
    // Dragged on before it is let go, a new damper point keeps the flip from where it was
    // clicked (the artifact sets it at the click and the drag moves it only in time).
    const dragged = ok(addBloomPoint(q, clip, id, "dampers", 90_000, 0, len, 26_000));
    expect(bloom(dragged).loom!.lanes.dampers.at(-1)).toEqual({ at: 90_000, v: 0 });
    expect(bloom(ok(addBloomPoint(q, clip, id, "dampers", 90_000, 0, len))).loom!.lanes.dampers.at(-1)).toEqual({ at: 90_000, v: 1 });
    // A damper point moves only in time.
    q = ok(moveBloomPoint(q, clip, id, "dampers", 0, 60_000, 0, len));
    expect(bloom(q).loom!.lanes.dampers).toEqual([{ at: 30_000, v: 0 }, { at: 48_000, v: 0 }, { at: 60_000, v: 1 }]);
    // A span that starts later (a trimmed clip's source, a set's timeline) holds points to it.
    expect(bloom(ok(addBloomPoint(q, clip, id, "q", 10, 0.5, { from: 48_000, to: 96_000 }))).loom!.lanes.q).toEqual([{ at: 48_000, v: 0.5 }]);
    // Other lanes take the value clicked, held to 0..1 and to the clip.
    q = ok(addBloomPoint(q, clip, id, "bias", 120_000, 1.4, len));
    q = ok(addBloomPoint(q, clip, id, "bias", -50, 0.25, len));
    expect(bloom(q).loom!.lanes.bias).toEqual([{ at: 0, v: 0.25 }, { at: 96_000, v: 1 }]);
    // Moved onto another's time, points keep their order there (the artifact's stable sort).
    q = ok(moveBloomPoint(q, clip, id, "bias", 0, 96_000, 0.5, len));
    expect(bloom(q).loom!.lanes.bias).toEqual([{ at: 96_000, v: 0.5 }, { at: 96_000, v: 1 }]);
    // Moved past it, a point takes its place in time.
    q = ok(moveBloomPoint(q, clip, id, "bias", 1, 1_000, 0.75, len));
    expect(bloom(q).loom!.lanes.bias).toEqual([{ at: 1_000, v: 0.75 }, { at: 96_000, v: 0.5 }]);
    q = ok(removeBloomPoint(q, clip, id, "bias", 0));
    expect(bloom(q).loom!.lanes.bias).toEqual([{ at: 96_000, v: 0.5 }]);
    const gone = removeBloomPoint(q, clip, id, "q", 0);
    expect(gone.ok ? "" : gone.reason).toBe("That point is no longer there.");
    // Clear automation: every lane back to its knob, one step; with nothing to clear, refused.
    const clear = ok(clearBloomLanes(q, clip, id));
    expect(bloom(clear).loom!.lanes).toEqual(BLOOM_LOOM_DEFAULTS.lanes);
    const again = clearBloomLanes(clear, clip, id);
    expect(again.ok ? "" : again.reason).toBe("No lane has points to clear.");
  });

  it("keeps its settings through save and open; a Bloom from before format 29 opens as it was", () => {
    const { p, clip, id } = withBloom();
    let q = ok(setBloomLoom(p, clip, id, { wet: 0.55, gainDb: 3.5, harmonics: 9, bias: 12, q: 80, decay: 20, dampers: true, strings: "01".repeat(44) }));
    q = ok(addBloomPoint(q, clip, id, "decay", 4_800, 0.7, { from: 0, to: 96_000 }));
    const text = JSON.stringify(projectFile("Song", 1, "", 1, q));
    const back = parseProjectFile(text);
    expect(back.ok && back.value.project).toEqual(q);
    // A file holding what the window would refuse is refused in the same words.
    const bad = parseProjectFile(text.replace('"harmonics":9', '"harmonics":40'));
    expect(bad.ok ? "" : bad.reason).toContain("Harmonics per string go from 1 to 16.");
    const reversed = parseProjectFile(text.replace('"decay":[{"at":4800,"v":0.7}]', '"decay":[{"at":4800,"v":0.7},{"at":10,"v":0.2}]'));
    expect(reversed.ok ? "" : reversed.reason).toContain("A lane's points go forward in time.");
    // Saved before format 29: no Loom B settings, the earlier Bloom.
    const old = JSON.parse(text);
    old.project.format = 28;
    const { loom: _l, ...older } = old.project.tracks[0].clips[0].effects[0];
    old.project.tracks[0].clips[0].effects[0] = older;
    const o = parseProjectFile(JSON.stringify(old));
    if (!o.ok) throw new Error(o.reason);
    expect(o.migrated).toEqual([28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44]);
    expect(bloom(o.value.project)).toEqual(older);
    expect(bloom(o.value.project)).not.toHaveProperty("loom");
    // Its Loom B settings are offered whole, in one step.
    const use = setBloomLoom(o.value.project, clip, id, BLOOM_LOOM_DEFAULTS);
    expect(use.ok && bloom(use.project).loom).toEqual(BLOOM_LOOM_DEFAULTS);
    // Lane edits on it are refused until then.
    const lane = addBloomPoint(o.value.project, clip, id, "q", 100, 0.5, { from: 0, to: 96_000 });
    expect(lane.ok ? "" : lane.reason).toBe("This Bloom rings as it did before Loom B: use Loom B's resonance first.");
  });
});
