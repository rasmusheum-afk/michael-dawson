/** A stem as the owner's Quad Chorus artifact keeps it. */
export interface ArtifactStem {
  L: Float32Array;
  R: Float32Array;
  mean: number;
  trace: Record<string, unknown>;
  meta?: { pan: number; lvl: number; bin: number; rank: number; base: number }[];
}

/** The fold-down's loss per band, dB. */
export interface ArtifactMono {
  low: number;
  mid: number;
  high: number;
  tot: number;
}

/** The owner's Quad Chorus artifact's render pipeline and remix, run on a given source and state
 *  (merged over its `baseState()`, in its own names: `char`, `fb`, `center`, flags as 0 or 1). */
export function artifactChorus(
  L: Float32Array,
  R: Float32Array,
  fs: number,
  state: Record<string, unknown>,
): Promise<{
  stems: (ArtifactStem | null)[];
  mix: [Float32Array, Float32Array];
  wet: [Float32Array, Float32Array];
  sep: number[];
  collision: number[][];
  mono: ArtifactMono;
  monoPre: ArtifactMono;
  info: { g: number; Lo: number; Lm: number; att: number };
  gains: Float32Array[];
}>;

/** The artifact's own DSP functions (its `DSP()`). */
export const artifactDsp: {
  rng(seed: number): () => number;
  applyFG(L: Float32Array, R: Float32Array, fg: Float32Array, fs: number): { L: Float32Array; R: Float32Array };
  genDoubler(x: Float32Array, N: number, fs: number, p: Record<string, unknown>): { L: Float32Array; R: Float32Array; mean: number; trace: { dly: Float32Array; pit: Float32Array } };
};
