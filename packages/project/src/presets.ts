// Presets (Library role `Presets/`; build prompt §6, §12; revision plan, "Library roles"). A
// preset is one module's settings saved as a small JSON file in `AudioLibrary/Presets/<Module>/`,
// so the Library's folders replace every per-module file picker. Loading one is one named step
// that changes the module's settings and keeps its place, id and bypass.
import { parseModule, type Parsed } from "./file.ts";
import { MODULE_NAMES, withModule } from "./desk.ts";
import { done, type Edit, type Module, type Project } from "./model.ts";

export const PRESET_KIND = "michael-dawson-preset";

/** The modules whose spec gives them the `Presets/` role. */
export const PRESET_KINDS: readonly Module["kind"][] = ["eq", "comp", "reverb", "sat", "bloom", "chorus", "spectral", "delay"];

/** The folder under `Presets/` for a module kind: its name as the user reads it. */
export function presetFolder(kind: Module["kind"]): string {
  return MODULE_NAMES[kind];
}

/** Why a preset name cannot be used, or null. It becomes a file name. */
export function checkPresetName(name: string): string | null {
  const n = name.trim();
  if (!n) return "Give the preset a name.";
  if (n.length > 60) return "A preset name has at most 60 characters.";
  if (/[\\/:*?"<>|]/.test(n) || n.startsWith(".")) return 'A preset name cannot hold \\ / : * ? " < > | or start with a dot.';
  return null;
}

export interface PresetFile {
  readonly kind: typeof PRESET_KIND;
  readonly version: 1;
  readonly module: Module["kind"];
  readonly name: string;
  /** The module's settings, without its id and bypass. */
  readonly settings: Record<string, unknown>;
}

export function presetFile(m: Module, name: string): PresetFile {
  const { id: _id, bypass: _bypass, kind, ...settings } = m;
  return { kind: PRESET_KIND, version: 1, module: kind, name: name.trim(), settings };
}

/** Read a preset for a module kind; every setting is checked as a project file's would be. */
export function parsePreset(text: string, kind: Module["kind"]): Parsed<Module> {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { ok: false, reason: "The preset file is not readable JSON. Nothing changed." };
  }
  if (typeof v !== "object" || v === null || (v as { kind?: unknown }).kind !== PRESET_KIND) return { ok: false, reason: "That file is not a Michael Dawson preset. Nothing changed." };
  const o = v as Partial<PresetFile>;
  if (o.version !== 1) return { ok: false, reason: "That preset was written by a newer version of the app. Nothing changed." };
  if (o.module !== kind) return { ok: false, reason: `That preset is for ${typeof o.module === "string" && o.module in MODULE_NAMES ? MODULE_NAMES[o.module as Module["kind"]] : "another module"}, not ${MODULE_NAMES[kind]}. Nothing changed.` };
  if (typeof o.settings !== "object" || o.settings === null) return { ok: false, reason: "The preset holds no settings. Nothing changed." };
  const m = parseModule({ ...o.settings, id: "preset", bypass: false, kind });
  return m.ok ? m : { ok: false, reason: `The preset is damaged: ${m.reason} Nothing changed.` };
}

/** Load a preset's settings into a module: one step. Its id, bypass and auto-gain stay (a preset
 *  is a sound, not whether its level is matched). */
export function applyPreset(p: Project, hostId: string, moduleId: string, preset: Module): Edit {
  const r = withModule(p, hostId, moduleId, (m) => {
    if (m.kind !== preset.kind) return `That preset is for ${MODULE_NAMES[preset.kind]}, not ${MODULE_NAMES[m.kind]}.`;
    const { autoGain: _a, ...settings } = preset as Module & { autoGain?: boolean };
    const ag = (m as Module & { autoGain?: boolean }).autoGain;
    const next = { ...settings, id: m.id, bypass: m.bypass, ...(ag !== undefined ? { autoGain: ag } : {}) } as Module;
    return JSON.stringify(next) === JSON.stringify(m) ? `${MODULE_NAMES[m.kind]} already has these settings.` : next;
  });
  return r.ok ? done(r.project, moduleId) : r;
}
