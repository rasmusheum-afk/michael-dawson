/** One engine's final response as the artifact's pipeline keeps it. */
export interface ArtifactResponse {
  L: Float32Array;
  R: Float32Array;
  lead: number;
}

/** The owner's Quad Reverb artifact's render pipeline and remix, run on a given source and state
 *  (merged over its `baseState()`, in its own names: `T`, `build`, `mode`, `trimS`, `clar`,
 *  `hold`, `pre`, `macro`, flags as 0 or 1), and, for the Space's 'file', the file's two sides. */
export function artifactReverb(
  L: Float32Array,
  R: Float32Array,
  fs: number,
  state: Record<string, unknown>,
  file?: { L: Float32Array; R: Float32Array },
): Promise<{
  mix: [Float32Array, Float32Array];
  wet: [Float32Array, Float32Array];
  fin: ArtifactResponse[];
  raw: ArtifactResponse[];
  agree: { rho: number[][]; lag: number[][]; pol: number[][] };
  impulse: Float32Array[];
  info: { g: number; Lo: number; Lm: number; att: number };
  ref: number;
}>;

/** The artifact's own DSP functions (its `DSP()`). */
export const artifactDsp: {
  rng(seed: number): () => number;
  libIR(name: string, fs: number): { L: Float32Array; R: Float32Array };
};
