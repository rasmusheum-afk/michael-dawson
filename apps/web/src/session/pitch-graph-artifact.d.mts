// Types for pitch-graph-artifact.mjs, the pitch graph artifact's analysis and harmonic engine (the
// parity test's reference).
export interface ArtifactNode { t: number; m: number }
export declare function artifactPitch(chs: Float32Array[], fs: number, curves: { n: ArtifactNode[] }[], formantPct: number): Promise<{ P: Float32Array; A: Float32Array; B: Float32Array; out: Float32Array[] | null }>;
