// Engine rules 1 and 3 (docs/spec/systems/engine.md; draft pp. 23–24, 38).
// Every position, length and offset is an integer number of samples.

/** An integer number of samples. The brand stops plain numbers (seconds) slipping in. */
export type Samples = number & { readonly __unit: "samples" };

export function samples(n: number): Samples {
  if (!Number.isSafeInteger(n)) {
    throw new RangeError(`Sample counts must be whole numbers, got ${n}.`);
  }
  return n as Samples;
}

/**
 * A piece from t to end (seconds) starts at round(t × rate) and has length
 * round(end × rate) − start, so pieces that meet at a join touch exactly.
 */
export function piece(t: number, end: number, rate: number): { start: Samples; length: Samples } {
  const start = Math.round(t * rate);
  return { start: samples(start), length: samples(Math.round(end * rate) - start) };
}
