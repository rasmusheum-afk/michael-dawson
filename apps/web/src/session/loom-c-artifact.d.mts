// Types for loom-c-artifact.mjs, the LUFS compressor and gate artifact's controls, measure and
// render (the parity test's reference).
export declare function artifactCompress(
  chs: Float32Array[],
  fs: number,
  values: Record<string, number>,
  auto: boolean,
): Promise<{
  out: Float32Array[];
  L0: Float32Array;
  L2: Float32Array;
  S: Float32Array;
  mean: number;
  mad0: number;
  gmax: number;
  res: { mkdB: number; guard: number; gr: number; mean2: number; mad2: number };
}>;
