// Peaks for drawing (draft p. 16, p. 38): per source, per 64 samples, the lowest and highest
// sample over all channels. Peaks are cache, never part of the project.
export const PEAK_BLOCK = 64;

/** Interleaved [min, max] for each block of 64 samples. */
export function computePeaks(channels: readonly Float32Array[], block = PEAK_BLOCK): Float32Array<ArrayBuffer> {
  const frames = channels.reduce((n, c) => Math.max(n, c.length), 0);
  const blocks = Math.ceil(frames / block);
  const out = new Float32Array(blocks * 2);
  for (let b = 0; b < blocks; b++) {
    let lo = 0;
    let hi = 0;
    const end = Math.min(frames, (b + 1) * block);
    for (const ch of channels) {
      for (let i = b * block; i < end && i < ch.length; i++) {
        const x = ch[i]!;
        if (x < lo) lo = x;
        if (x > hi) hi = x;
      }
    }
    out[b * 2] = lo;
    out[b * 2 + 1] = hi;
  }
  return out;
}

/** Peaks over a range of blocks, for drawing at a coarser zoom: [min, max]. */
export function peakRange(peaks: Float32Array, fromBlock: number, toBlock: number): [number, number] {
  let lo = 0;
  let hi = 0;
  const last = Math.min(toBlock, peaks.length / 2);
  for (let b = Math.max(0, fromBlock); b < last; b++) {
    lo = Math.min(lo, peaks[b * 2]!);
    hi = Math.max(hi, peaks[b * 2 + 1]!);
  }
  return [lo, hi];
}
