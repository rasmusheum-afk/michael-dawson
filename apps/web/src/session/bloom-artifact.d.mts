/** The owner's Loom B artifact's render and export blend, run on given signals and settings. */
export function artifactBloom(
  chs: Float32Array[],
  fs: number,
  values: { har: number; bia: number; q: number; dec: number; mx: number; gn: number; dmpOn: boolean },
  on: readonly number[],
  lanes: Partial<Record<"dmp" | "bia" | "q" | "dec", { t: number; v: number }[]>>,
): Promise<{ wet: Float32Array; mixed: Float32Array[] } | null>;
