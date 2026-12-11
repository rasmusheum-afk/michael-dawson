/** The artifact's settings (its `newSet` shape). */
export interface ArtifactMaxSet {
  feel: "tight" | "natural" | "slow";
  lift: { on: boolean; amt: number; thr: number; floor: number };
  sq: { on: boolean; amt: number; thr: number };
  lim: { on: boolean; mode: "push" | "target"; push: number; target: number; ceil: number; soft: number };
}

/** What the artifact's `render` returns. */
export interface ArtifactMaxResult {
  out: { x: Float32Array } | { L: Float32Array; R: Float32Array };
  push: number;
  reached: boolean;
  integOut: number;
  seg: Float32Array;
  outLev: Float32Array;
  glim: Float32Array;
  limMax: number;
  limAvg: number;
  pkIn: Float32Array | null;
  pkOut: Float32Array;
  tpOut: number;
  tpExact: boolean;
}

/** The artifact's Maximizer engine (its `MAXDSP`). */
export const artifactMax: {
  FS: number;
  SEG: number;
  HOP: number;
  FEEL: Record<"tight" | "natural" | "slow", { win: number; rel: number }>;
  KNEE: number;
  LIFTMAX: number;
  powK(L: Float32Array, R: Float32Array | null): Float64Array;
  segOf(pw: Float64Array): Float64Array;
  integ(seg: Float64Array): number;
  lra(seg: Float64Array): number;
  levOf(pw: Float64Array, hop: number, win: number, ahead: number): Float32Array;
  aheadOf(win: number): number;
  liftAt(L: number, l: ArtifactMaxSet["lift"]): number;
  squeezeAt(L: number, s: ArtifactMaxSet["sq"]): number;
  curveAt(L: number, p: ArtifactMaxSet): number;
  tpSeries(L: Float32Array, R: Float32Array | null, skip?: number): Float32Array;
  render(m: { src: { x: Float32Array } | { L: Float32Array; R: Float32Array }; p: ArtifactMaxSet; quality: "final" | "draft" }): ArtifactMaxResult;
  dbOf(p: number): number;
};
