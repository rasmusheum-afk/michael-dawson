import { describe, expect, it } from "vitest";
import { addChannel, addModule, applyPreset, checkPresetName, createProject, History, parsePreset, presetFile, setModuleBypass, setSat, type Edit, type Project, type SatModule } from "./index.ts";

function ok(e: Edit): Project {
  if (!e.ok) throw new Error(e.reason);
  return e.project;
}

function withSat() {
  const a = addChannel(createProject(48_000));
  const t = a.ok ? a.id! : "";
  const s = addModule(ok(a), t, "sat");
  return { p: ok(s), t, id: s.ok ? s.id! : "" };
}

const sat = (p: Project) => p.tracks[0]!.modules[0] as SatModule;

describe("Presets (Library role Presets/)", () => {
  it("round-trips a module's settings without its id or bypass", () => {
    const { p, t, id } = withSat();
    const q = ok(setSat(p, t, id, { amount: 60 }));
    const f = presetFile(sat(q), " Warm ");
    expect(f.name).toBe("Warm");
    expect(f.settings).not.toHaveProperty("id");
    expect(f.settings).not.toHaveProperty("bypass");
    const back = parsePreset(JSON.stringify(f), "sat");
    expect(back.ok && (back.value as SatModule).amount).toBe(60);
  });

  it("loading is one named step that keeps the module's id and bypass", () => {
    const { p, t, id } = withSat();
    const warm = ok(setSat(p, t, id, { amount: 60 }));
    const preset = parsePreset(JSON.stringify(presetFile(sat(warm), "Warm")), "sat");
    if (!preset.ok) throw new Error(preset.reason);
    const h = new History(ok(setModuleBypass(p, t, id, true)));
    expect(h.apply("Load preset Warm · Saturation", (q) => applyPreset(q, t, id, preset.value), 0).ok).toBe(true);
    expect(sat(h.project).amount).toBe(60);
    expect(sat(h.project).id).toBe(id);
    expect(sat(h.project).bypass).toBe(true);
    h.undo();
    expect(sat(h.project).amount).toBe(sat(p).amount);
    // The same settings again: refused in words, nothing changes.
    h.redo();
    const again = applyPreset(h.project, t, id, preset.value);
    expect(again.ok).toBe(false);
    expect(!again.ok && again.reason).toBe("Saturation already has these settings.");
  });

  it("refuses another module's preset, damaged files and out-of-range settings in words", () => {
    const { p, t, id } = withSat();
    const f = presetFile(sat(p), "Warm");
    const r1 = parsePreset(JSON.stringify(f), "delay");
    expect(!r1.ok && r1.reason).toBe("That preset is for Saturation, not Delay. Nothing changed.");
    expect(parsePreset("{nope", "sat").ok).toBe(false);
    expect(parsePreset(JSON.stringify({ kind: "something" }), "sat").ok).toBe(false);
    const bad = parsePreset(JSON.stringify({ ...f, settings: { ...f.settings, amount: 1e9 } }), "sat");
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.reason).toMatch(/^The preset is damaged: .+ Nothing changed\.$/);
    const d = addModule(p, t, "eq");
    const eq = d.ok ? d.id! : "";
    const back = parsePreset(JSON.stringify(f), "sat");
    if (!back.ok) throw new Error(back.reason);
    expect(applyPreset(ok(d), t, eq, back.value).ok).toBe(false);
    void id;
  });

  it("checks preset names before they become file names", () => {
    expect(checkPresetName("Slap back")).toBeNull();
    expect(checkPresetName("  ")).toBe("Give the preset a name.");
    expect(checkPresetName("a/b")).not.toBeNull();
    expect(checkPresetName(".hidden")).not.toBeNull();
    expect(checkPresetName("x".repeat(61))).not.toBeNull();
  });
});
