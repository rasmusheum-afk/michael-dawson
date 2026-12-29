// The Spectral Attenuator after the owner's High-End Tamer artifact
// (docs/spec/modules/spectral-attenuator.md; owner's notes, 2026-12-10): a new one is the High-End
// Tamer in Print mode with the artifact's thresholds, every edit is one step inside its ranges, the
// mode survives save and open, and a Spectral Attenuator from before format 34 opens as it was.
import { describe, expect, it } from "vitest";
import { addSource, addTrack, placeClip } from "./edits.ts";
import { SPECTRAL_DEFAULTS, addEffect, checkSpectral, setSpectral, spectralThresholdDb } from "./desk.ts";
import { fxTrimDb } from "./effects.ts";
import { parseProjectFile, projectFile } from "./file.ts";
import { PROJECT_FORMAT, createProject, samples, type Edit, type Project, type SpectralModule } from "./index.ts";

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

function withSpectral(): { p: Project; clip: string; id: string } {
  let p = createProject(48_000);
  const t = addTrack(p, "Mix");
  p = ok(t);
  const s = addSource(p, { name: "mix", fingerprint: "f", length: samples(96_000), channels: 2 });
  p = ok(s);
  const c = placeClip(p, t.ok ? t.id! : "", s.ok ? s.id! : "", samples(0));
  p = ok(c);
  const clip = c.ok ? c.id! : "";
  const m = addEffect(p, clip, "spectral");
  p = ok(m);
  return { p, clip, id: m.ok ? m.id! : "" };
}

const spectral = (p: Project): SpectralModule => p.tracks[0]!.clips[0]!.effects.find((m) => m.kind === "spectral") as SpectralModule;

describe("Spectral Attenuator after the High-End Tamer", () => {
  it("is the High-End Tamer when new, in Print mode, with the artifact's thresholds", () => {
    const { p } = withSpectral();
    const m = spectral(p);
    expect(m.tamer).toEqual({ mode: "print" });
    expect({ ...m, id: "", kind: "spectral", bypass: false }).toEqual({ id: "", kind: "spectral", bypass: false, ...SPECTRAL_DEFAULTS });
    // The artifact's 8 · 0.25^s for s = 0, ½ and 1; one from before it keeps version one's.
    expect((["low", "medium", "high"] as const).map((s) => spectralThresholdDb({ sensitivity: s, tamer: { mode: "print" } }))).toEqual([8, 4, 2]);
    expect((["low", "medium", "high"] as const).map((s) => spectralThresholdDb({ sensitivity: s }))).toEqual([10, 6.3, 4]);
    expect(PROJECT_FORMAT).toBeGreaterThanOrEqual(34);
  });

  it("makes every edit one step inside its ranges and refuses the rest in words", () => {
    const { p, clip, id } = withSpectral();
    const live = ok(setSpectral(p, clip, id, { tamer: { mode: "live" } }));
    expect(spectral(live).tamer).toEqual({ mode: "live" });
    expect(live.version).toBe(p.version + 1);
    // The artifact's setEdge can leave a clamped edge between the 10 Hz steps: 16 kHz / 1.5.
    const lo = ok(setSpectral(p, clip, id, { lo: 16_000 / 1.5 }));
    expect(spectral(lo).lo).toBeCloseTo(10_666.667, 3);
    const why = (patch: Partial<Omit<SpectralModule, "id" | "kind" | "bypass">>) => {
      const r = setSpectral(p, clip, id, patch);
      return r.ok ? "" : r.reason;
    };
    expect(why({ tamer: { mode: "slow" as never } })).toBe("Mode is Print or Live.");
    expect(why({ trimDb: 3.5 })).toBe("Output trim goes from −6 to +3 dB.");
    expect(why({ hi: 3_000 })).toBe("The range's high edge stays at least half as high again as its low edge.");
    expect(checkSpectral({ ...SPECTRAL_DEFAULTS })).toBeNull();
  });

  it("hears the High-End Tamer's Output trim on playback and renders version one's", () => {
    const { p, clip, id } = withSpectral();
    const trimmed = ok(setSpectral(p, clip, id, { trimDb: -2.5 }));
    const c = trimmed.tracks[0]!.clips[0]!;
    expect(fxTrimDb(trimmed, c)).toBe(-2.5);
    // Version one renders its trim, so nothing is added on playback.
    const { tamer: _t, ...one } = spectral(trimmed);
    const older: Project = { ...trimmed, tracks: [{ ...trimmed.tracks[0]!, clips: [{ ...c, effects: [one] }] }] };
    expect(fxTrimDb(older, older.tracks[0]!.clips[0]!)).toBe(0);
    // Nor is a bypassed one's.
    const byp: Project = { ...trimmed, tracks: [{ ...trimmed.tracks[0]!, clips: [{ ...c, effects: [{ ...spectral(trimmed), bypass: true }] }] }] };
    expect(fxTrimDb(byp, byp.tracks[0]!.clips[0]!)).toBe(0);
  });

  it("keeps its mode through save and open; one from before format 34 opens as it was", () => {
    const { p, clip, id } = withSpectral();
    const q = ok(setSpectral(p, clip, id, { tamer: { mode: "live" }, depth: 0.35, sensitivity: "high", trimDb: -1.5 }));
    const text = JSON.stringify(projectFile("Song", 1, "", 1, q));
    const back = parseProjectFile(text);
    expect(back.ok && back.value.project).toEqual(q);
    expect(back.ok && back.migrated).toEqual([]);
    // A file holding what the window would refuse is refused in the same words.
    const bad = parseProjectFile(text.replace('"mode":"live"', '"mode":"slow"'));
    expect(bad.ok ? "" : bad.reason).toContain("The Spectral Attenuator's mode is not one of print, live.");
    // Saved before format 34: no mode, version one's render, as it was.
    const old = JSON.parse(text);
    old.project.format = 33;
    const { tamer: _t, ...older } = old.project.tracks[0].clips[0].effects[0];
    old.project.tracks[0].clips[0].effects[0] = older;
    const o = parseProjectFile(JSON.stringify(old));
    if (!o.ok) throw new Error(o.reason);
    expect(o.migrated).toEqual([33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44]);
    expect(spectral(o.value.project)).toEqual(older);
    expect(spectral(o.value.project)).not.toHaveProperty("tamer");
    expect(spectralThresholdDb(spectral(o.value.project))).toBe(4);
    // Using the High-End Tamer is one step, and ⌘Z's snapshot is the older one.
    const use = ok(setSpectral(o.value.project, clip, id, { tamer: { mode: "print" } }));
    expect(spectral(use).tamer).toEqual({ mode: "print" });
    expect(spectralThresholdDb(spectral(use))).toBe(2);
  });
});
