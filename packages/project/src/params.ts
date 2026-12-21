// A for automation on every control that shapes the sound (owner's list for version 8: "Any
// feature you can click on, which manipulates sound, should be possible to automate: e.g. a node
// in an EQ (its Q, its frequency, its gain, threshold if it's dynamic), whether an entire plugin
// is on or off, a fader volume, a compressor ratio, a saturator amount, and so on").
//
// A module parameter's lane names its module by id and the parameter by a short path:
// `on` (the module switched on, 1, or bypassed, 0), `band.2.freq` (an EQ point's frequency),
// `threshold` (the Compressor's), `amount` (Saturation's). The lane's points hold the parameter in
// its own unit. Playback and renders read the lane at the start of each automation step (512
// samples on the song's time line, the same steps however the song is played or rendered), and
// the module takes the value there, gliding as it does when you turn the control.
import type { BandKind, EqBand, Module } from "./model.ts";

/** Lanes move module parameters at the start of each step of this many samples on the song's time
 *  line, so playback in any blocks and a whole-song render hear the same steps. */
export const PARAM_STEP = 512;

export interface ParamSpec {
  /** The path, such as `band.0.freq`. */
  readonly param: string;
  /** What it is called on screen: "Point 1 frequency", "Threshold". */
  readonly name: string;
  readonly min: number;
  readonly max: number;
  readonly unit: "dB" | "Hz" | "ms" | "%" | ":1" | "" | "on";
  /** Values snap to this step (1 for on and off). */
  readonly step?: number;
  /** Shown and drawn on a log axis (frequencies). */
  readonly log?: boolean;
}

/** Which modules can ride: the ones on the live path, which play every change at once. A module
 *  rendered in the background (Reverb, Chorus, Delay, Bloom on a clip) reads one setting for the
 *  whole render; its controls say so when A is held on them. */
export function ridable(m: Module): boolean {
  return m.kind === "eq" || m.kind === "comp" || m.kind === "sat";
}

const cuts: readonly BandKind[] = ["lowpass", "highpass"];

function bandParams(b: EqBand, k: number): ParamSpec[] {
  const n = `Point ${k + 1}`;
  const out: ParamSpec[] = [
    { param: `band.${k}.on`, name: `${n} on`, min: 0, max: 1, unit: "on", step: 1 },
    { param: `band.${k}.freq`, name: `${n} frequency`, min: 10, max: 22_000, unit: "Hz", log: true },
    { param: `band.${k}.q`, name: `${n} Q`, min: 0.1, max: 18, unit: "", log: true },
  ];
  if (!cuts.includes(b.kind)) out.push({ param: `band.${k}.gainDb`, name: `${n} gain`, min: -30, max: 30, unit: "dB" });
  if (b.dynamic) {
    out.push({ param: `band.${k}.thresholdDb`, name: `${n} threshold`, min: -80, max: 0, unit: "dB" });
    out.push({ param: `band.${k}.rangeDb`, name: `${n} range`, min: -30, max: 30, unit: "dB" });
    if (b.dynamic.ratio !== undefined) out.push({ param: `band.${k}.ratio`, name: `${n} ratio`, min: 1, max: 20, unit: ":1" });
  }
  return out;
}

/** Every parameter of a module that can ride, in the order its window shows them. */
export function moduleParams(m: Module): ParamSpec[] {
  if (!ridable(m)) return [];
  const on: ParamSpec = { param: "on", name: "On", min: 0, max: 1, unit: "on", step: 1 };
  if (m.kind === "eq") return [on, ...m.bands.flatMap((b, k) => bandParams(b, k))];
  if (m.kind === "sat") {
    return [
      on,
      { param: "amount", name: "Amount", min: 0, max: 100, unit: "%" },
      { param: "color", name: "Color", min: -100, max: 100, unit: "" },
      { param: "balance", name: "Balance", min: -1, max: 1, unit: "" },
      { param: "hardness", name: "Hardness", min: 0, max: 1, unit: "" },
      { param: "mix", name: "Mix", min: 0, max: 1, unit: "%" },
      { param: "outDb", name: "Output", min: -12, max: 12, unit: "dB" },
    ];
  }
  if (m.kind === "comp" && m.design === "loom") {
    return [
      on,
      { param: "threshold", name: "Threshold", min: -60, max: 0, unit: "dB" },
      { param: "ratio", name: "Ratio", min: 1, max: 20, unit: ":1" },
      { param: "knee", name: "Knee", min: 0, max: 24, unit: "dB" },
      { param: "attackMs", name: "Attack", min: 0.1, max: 300, unit: "ms", log: true },
      { param: "releaseMs", name: "Release", min: 5, max: 3000, unit: "ms", log: true },
      { param: "mix", name: "Mix", min: 0, max: 1, unit: "%" },
      { param: "makeupDb", name: "Makeup", min: -12, max: 24, unit: "dB" },
      { param: "gate.threshold", name: "Gate threshold", min: -90, max: 0, unit: "dB" },
    ];
  }
  if (m.kind === "comp") return [on, { param: "outDb", name: "Output", min: -24, max: 24, unit: "dB" }];
  return [on];
}

export function paramSpec(m: Module, param: string): ParamSpec | null {
  return moduleParams(m).find((s) => s.param === param) ?? null;
}

const bandField: Record<string, "freq" | "q" | "gainDb" | "on" | "thresholdDb" | "rangeDb" | "ratio"> = { freq: "freq", q: "q", gainDb: "gainDb", on: "on", thresholdDb: "thresholdDb", rangeDb: "rangeDb", ratio: "ratio" };

/** A parameter's value in the module now, in its own unit; null when the module has no such one. */
export function paramValue(m: Module, param: string): number | null {
  if (param === "on") return m.bypass ? 0 : 1;
  const band = /^band\.(\d+)\.(\w+)$/.exec(param);
  if (band) {
    if (m.kind !== "eq") return null;
    const b = m.bands[Number(band[1])];
    const f = bandField[band[2]!];
    if (!b || !f) return null;
    if (f === "on") return b.on ? 1 : 0;
    if (f === "thresholdDb" || f === "rangeDb" || f === "ratio") return b.dynamic?.[f] ?? null;
    return b[f];
  }
  if (param === "gate.threshold") return m.kind === "comp" && m.design === "loom" ? m.gate.threshold : null;
  const v = (m as unknown as Record<string, unknown>)[param];
  return typeof v === "number" ? v : null;
}

/** The module with a parameter set (clamped to its range, on and off by the nearer side). The same
 *  object comes back when nothing changes, so the live chain is not pushed again. */
export function withParam(m: Module, param: string, value: number): Module {
  const spec = paramSpec(m, param);
  if (!spec) return m;
  let v = Math.max(spec.min, Math.min(spec.max, value));
  if (spec.step) v = Math.round(v / spec.step) * spec.step;
  if (paramValue(m, param) === v) return m;
  if (param === "on") return { ...m, bypass: v < 0.5 };
  const band = /^band\.(\d+)\.(\w+)$/.exec(param);
  if (band && m.kind === "eq") {
    const k = Number(band[1]);
    const f = bandField[band[2]!]!;
    const bands = m.bands.map((b, i) => {
      if (i !== k) return b;
      if (f === "on") return { ...b, on: v >= 0.5 };
      if (f === "thresholdDb" || f === "rangeDb" || f === "ratio") return b.dynamic ? { ...b, dynamic: { ...b.dynamic, [f]: v } } : b;
      return { ...b, [f]: v };
    });
    return { ...m, bands };
  }
  if (param === "gate.threshold" && m.kind === "comp" && m.design === "loom") return { ...m, gate: { ...m.gate, threshold: v } };
  return { ...m, [param]: v } as Module;
}

/** Find the parameter a control on screen stands for, by its name (its label, as a screen reader
 *  reads it): "Threshold", "Ratio, 4:1", "Point 2 gain". `point` is the EQ point the window has
 *  selected, for its panel's Frequency, Gain and Q. */
export function paramForControl(m: Module, label: string, point: number | null = null): ParamSpec | null {
  const specs = moduleParams(m);
  const l = label.toLowerCase().replace(/[,:(].*$/, "").trim();
  if (!l) return null;
  if (/^(bypass|on|power)\b/.test(l)) return specs.find((s) => s.param === "on") ?? null;
  const exact = specs.find((s) => s.name.toLowerCase() === l);
  if (exact) return exact;
  // An EQ point's panel names its controls without the point: Frequency, Gain, Q, Threshold.
  if (m.kind === "eq" && point !== null) {
    const short = l.replace(/^point\s+\d+\s*/, "");
    const map: Record<string, string> = { frequency: "freq", freq: "freq", gain: "gainDb", q: "q", width: "q", threshold: "thresholdDb", range: "rangeDb", ratio: "ratio", on: "on", mute: "on" };
    const f = map[short];
    if (f) return specs.find((s) => s.param === `band.${point}.${f}`) ?? null;
  }
  return specs.find((s) => l.startsWith(s.name.toLowerCase())) ?? null;
}

/** A parameter's value in words, for the lane and its readout. */
export function paramText(spec: ParamSpec, v: number): string {
  if (spec.unit === "on") return v >= 0.5 ? "On" : "Off";
  if (spec.unit === "Hz") return v >= 1000 ? `${(v / 1000).toFixed(v >= 10_000 ? 1 : 2)} kHz` : `${Math.round(v)} Hz`;
  if (spec.unit === "%") return spec.max <= 1 ? `${Math.round(v * 100)} %` : `${Math.round(v)} %`;
  if (spec.unit === "dB") return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)} dB`;
  if (spec.unit === "ms") return `${v < 10 ? v.toFixed(1) : Math.round(v)} ms`;
  if (spec.unit === ":1") return `${v.toFixed(1)}:1`;
  return v.toFixed(2);
}
