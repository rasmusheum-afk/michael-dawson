// The EQ window's Listen (the Graph EQ artifact's deriveBuf): what playback plays from the EQ
// while Mid, Side, Left, Right or Mono is chosen. A view of the sound only: nothing is written.
import type { EqListen } from "@md/ui";

export type ListenMode = EqListen["mode"] | "out";

/** One speaker's sample as the EQ window's Listen plays it (the Graph EQ artifact's): the Mid or a
 *  mono sum is (L + R) / 2 on both speakers, the Side (L − R) / 2, Left or Right that side alone. */
export function listenSample(mode: ListenMode, l: number, r: number, right: boolean): number {
  switch (mode) {
    case "out":
      return right ? r : l;
    case "side":
      return (l - r) * 0.5;
    case "left":
      return l;
    case "right":
      return r;
    default:
      return (l + r) * 0.5;
  }
}

/** Apply the EQ window's Listen to one interleaved block in place; a change of what is heard
 *  crossfades from the old to the new over the block, so it never clicks. Playback only, and
 *  nothing is allocated. */
export function listenTo(out: Float32Array, n: number, was: ListenMode, now: ListenMode): void {
  for (let i = 0; i < n; i++) {
    const l = out[i * 2]!;
    const r = out[i * 2 + 1]!;
    const a = listenSample(now, l, r, false);
    const b = listenSample(now, l, r, true);
    if (was === now) {
      out[i * 2] = a;
      out[i * 2 + 1] = b;
      continue;
    }
    const k = (i + 1) / n;
    const c = listenSample(was, l, r, false);
    const d = listenSample(was, l, r, true);
    out[i * 2] = c + (a - c) * k;
    out[i * 2 + 1] = d + (b - d) * k;
  }
}
