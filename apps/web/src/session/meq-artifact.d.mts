/** A node of the artifact (its `mkNode`). */
export interface ArtifactMeqNode {
  type: "bell" | "ls" | "hs" | "lc" | "hc";
  f: number;
  g: number;
  q: number;
  slope: 12 | 24 | 48;
  p: "b" | "m" | "s";
  on: boolean;
  dyn: boolean;
  mode: "louder" | "quieter";
  thr: number;
  range: number;
}

/** The artifact's analysis (its `analyse`). */
export interface ArtifactMeqAnalysis {
  nF: number;
  nB: number;
  m: Float32Array;
  s: Float32Array | null;
  hop: number;
}

export interface ArtifactMeqRenderJob {
  src: { L: Float32Array; R: Float32Array } | { x: Float32Array };
  proc: "lr" | "ms";
  amount: number;
  nodes: unknown[];
  quality: "final" | "draft";
  nAna: number;
  anaHop: number;
}

export interface ArtifactMeqEngine {
  FS: number;
  NB: number;
  NW: number;
  HOP: number;
  analyse(L: Float32Array, R: Float32Array | null, o?: { circ?: boolean; hop?: number; maxFrames?: number }): ArtifactMeqAnalysis;
  nodeDb(n: ArtifactMeqNode, f: number, g: number): number;
  detLevel(a: ArtifactMeqAnalysis, path: "m" | "s", f: number): Float32Array;
  dynSeries(lev: Float32Array, thr: number, mode: "louder" | "quieter"): Float32Array;
  render(m: ArtifactMeqRenderJob): { L: Float32Array; R: Float32Array } | { x: Float32Array };
  effGain(n: ArtifactMeqPrepped, d: Float32Array | undefined, u: number): number;
  FC: Float64Array;
  KA: Int32Array;
  KB: Int32Array;
}

export const artifactEq: ArtifactMeqEngine;
/** A node ready to render: a dynamic one carries its detector series (`dm`, and `ds` for Side). */
export type ArtifactMeqPrepped = ArtifactMeqNode & { dm?: Float32Array; ds?: Float32Array };
export function artifactPrep(nodes: ArtifactMeqNode[], ana: ArtifactMeqAnalysis | null, proc: "lr" | "ms", mono: boolean): ArtifactMeqPrepped[];
export function artifactAfter(o: ArtifactMeqAnalysis, nodes: ArtifactMeqPrepped[], proc: "lr" | "ms", amount: number, mono: boolean): ArtifactMeqAnalysis;
export function artifactSideTile(c: ArtifactMeqAnalysis): number;
