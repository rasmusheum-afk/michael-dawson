/** The artifact's settings for one render (its `paramsFor`). */
export interface ArtifactTamerParams {
  N: number;
  hop: number;
  depth: number;
  sens: number;
  speed: number;
  sharp: number;
  lo: number;
  hi: number;
  linked: boolean;
  maxCut: number;
}

/** What the artifact's `render` returns. */
export interface ArtifactTamerRender {
  yL: Float32Array;
  yR: Float32Array;
  CUT: Float32Array[];
  nw: number;
  kA: number;
  nfr: number;
  N: number;
  hop: number;
  df: number;
}

/** The owner's High-End Tamer artifact's DSP (its `TMDSP()`), unchanged. */
export const artifactTamer: {
  render(L: Float32Array, R: Float32Array, P: ArtifactTamerParams): ArtifactTamerRender;
  cutDisplay(r: ArtifactTamerRender, n: number): Uint8Array;
  markers(r: ArtifactTamerRender): { f: number; db: number }[];
  specDisplay(aL: Float32Array, aR: Float32Array, bL: Float32Array | null, bR: Float32Array | null): Uint8Array;
  thrOf(s: number): number;
  tauOf(sp: number): number;
  COLS: number;
  ROWS: number;
  DF0: number;
  DF1: number;
  FS: number;
};

/** The artifact's `paramsFor('final')` from its state (`depth` and `speed` 0 to 100, `sens` 0 to
 *  2, `sharp` in octaves, `print` for Print or Live). */
export function artifactParams(S: { depth: number; sens: number; speed: number; sharp: number; lo: number; hi: number; linked: boolean; print: boolean }): ArtifactTamerParams;
