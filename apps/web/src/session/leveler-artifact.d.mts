// Types for leveler-artifact.mjs, the loudness leveler artifact's measure, gain curve and render
// (the parity test's reference).
export declare function artifactLevel(
  chs: Float32Array[],
  fs: number,
  values: Record<"div" | "sp" | "tn" | "la" | "wn", number>,
): Promise<{
  out: Float32Array[];
  L0: Float32Array;
  L2: Float32Array;
  S: Float32Array;
  mean: number;
  mad0: number;
  res: { r: number; mean2: number; mad2: number; gmin: number; gmax: number; guard: number };
}>;
