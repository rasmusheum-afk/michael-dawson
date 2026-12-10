// Types for clip-desk-mxf.mjs, the Clip Desk artifact's magic crossfade (the parity test's reference).
export declare const FS: number;
export declare const SRC: Record<string, { x: Float32Array }>;
export interface ArtifactClip { id: number; src: string; s0: number; len: number; t: number; gain: number }
export interface ArtifactSteps { pitch: boolean; phase: boolean; fade: boolean }
export interface ArtifactRecipe { S: number; E: number; J: number; delta: number; cap: number; note: string; notesA: string; notesB: string; steps: ArtifactSteps }
export declare function addSrc(id: string, name: string, x: Float32Array): unknown;
export declare function magicAnalyze(tr: { clips: ArtifactClip[] }, S: number, E: number): { ok: boolean; why?: string; cents?: number; note?: string };
export declare function magicPrepare(info: unknown, opt: { cap: number }): ArtifactRecipe;
export declare function magicRender(M: ArtifactRecipe): { x: Float32Array; delta: number; capped: boolean; n: number; xfMs: number; coherence: number };
