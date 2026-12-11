/** An area of the artifact: seconds and hertz. */
export interface ArtifactNoiseArea {
  kind: "noise" | "apply";
  t0: number;
  t1: number;
  f0: number;
  f1: number;
}

/** The artifact's settings (its `S.P`). */
export interface ArtifactNoiseSettings {
  reduction: number;
  sens: number;
  tau: number;
  linked: boolean;
  ftime: number;
  fpitch: number;
  extend: number;
}

/** The artifact's settings for one render (its `paramsFor`). */
export interface ArtifactNoiseParams extends ArtifactNoiseSettings {
  N: number;
  hop: number;
  scope: "areas" | "whole";
  minFrames: number;
  tsnr: boolean;
  smoothF: boolean;
}

/** What the artifact's `estimate` returns. */
export interface ArtifactNoiseModel {
  lamL: Float64Array;
  lamR: Float64Array;
  meas: Uint8Array;
  act: Uint8Array;
  ext: Uint8Array;
  neff: number;
  cover: number;
  frames: number;
  used: number;
}

/** What the artifact's render job returns (its `job({kind: 'render'})`). */
export interface ArtifactNoiseJob {
  yL: Float32Array;
  yR: Float32Array;
  model?: { val: Float32Array; meas: Uint8Array; cv: Uint8Array; neff: number; cover: number; frames: number };
  noiseRed?: number | null;
  lvl: number;
  specY: Uint8Array;
  specR: Uint8Array;
  ms: number;
}

/** The owner's Spectrogram Noise Editor artifact's DSP (its `NRDSP()`), unchanged. */
export const artifactNoise: {
  render(L: Float32Array, R: Float32Array, regs: ArtifactNoiseArea[], P: ArtifactNoiseParams): { yL: Float32Array; yR: Float32Array; est: ArtifactNoiseModel | null };
  estimate(L: Float32Array, R: Float32Array, regs: ArtifactNoiseArea[], N: number, hop: number, opt: ArtifactNoiseParams): ArtifactNoiseModel;
  specDisplay(aL: Float32Array, aR: Float32Array, bL: Float32Array | null, bR: Float32Array | null, cols: number, rows: number, Nd: number, fmin: number, fmax: number): Uint8Array;
  modelRows(est: ArtifactNoiseModel, N: number, rows: number, Nd: number, fmin: number, fmax: number): { val: Float32Array; meas: Uint8Array; cv: Uint8Array };
  areaEnergy(L: Float32Array, R: Float32Array, regs: ArtifactNoiseArea[], N: number, hop: number): number;
  job(m: { kind: "render"; regions: ArtifactNoiseArea[]; params: ArtifactNoiseParams; truth?: boolean }, store: Record<string, Float32Array>): ArtifactNoiseJob;
  ROWS: number;
  COLS: number;
  NDISP: number;
  FMIN: number;
  FMAX: number;
  FS: number;
};
export const ARTIFACT_DEF: ArtifactNoiseSettings;
export const ARTIFACT_PRESET: { draft: { N: number; hop: number }; final: { N: number; hop: number } };
export function artifactParams(q: "draft" | "final", P: ArtifactNoiseSettings, anyApply: boolean): ArtifactNoiseParams;
