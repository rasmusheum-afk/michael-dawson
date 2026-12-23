/** The owner's Smart-Rider preview's engine (detect.js, dsp.js), as smart-parity.test.ts uses it. */
export const SRDSP: {
  prepare(chs: readonly Float32Array[], rate: number, from: number, to: number): { readonly T: number };
  render(prep: unknown, params: Readonly<Record<string, number>>): {
    readonly chans: readonly Float32Array[];
    readonly peak: number;
    readonly metrics: { readonly matchDb: number };
    readonly curves: Readonly<Record<"lev" | "dE" | "dB" | "dk" | "ds", ArrayLike<number>>>;
  };
};
export const SRDET: unknown;
