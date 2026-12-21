// Playing at half speed, as a tape machine does (owner's notes, 2026-12-21, "verispeed"): the
// sound lasts twice as long and is an octave lower. For listening only: nothing rendered or
// exported comes through here.
//
// Each source frame is followed by one worked out half-way to the next, by a windowed sinc over
// the 16 frames either side. The table is the filter; there is no other maths.
const HALF = new Float32Array([
  0.6343196005, -0.2053360785, 0.1161536882, -0.0758876244,
  0.0523224253, -0.0367236636, 0.0257432073, -0.0178009901,
  0.0120244030, -0.0078627851, 0.0049280251, -0.0029238150,
  0.0016133650, -0.0008046023, 0.0003431484, -0.0001083037,
]);
const REACH = HALF.length;

/** Gives `n` interleaved stereo frames from source frame `from` on. */
export type Frames = (from: number, n: number) => Float32Array;

/** Turns a source read at full speed into one read at half speed. Calls must follow on from each
 *  other, as a player's do. */
export function halfSpeed(source: Frames): Frames {
  // Source frames from `base` on; what lies before the first is silence.
  let held = new Float32Array(REACH * 2);
  let base = -REACH;
  const to = (frame: number) => {
    const have = base + held.length / 2;
    if (frame <= have) return;
    const more = source(have, frame - have);
    const next = new Float32Array(held.length + (frame - have) * 2);
    next.set(held);
    next.set(more, held.length);
    held = next;
  };
  return (from, n) => {
    const first = Math.floor(from / 2);
    const last = Math.floor((from + n - 1) / 2);
    to(last + REACH + 1);
    const drop = first - REACH - base;
    if (drop > 0) {
      held = held.slice(drop * 2);
      base += drop;
    }
    const out = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const at = from + i;
      const k = (at >> 1) - base;
      for (let ch = 0; ch < 2; ch++) {
        if ((at & 1) === 0) out[i * 2 + ch] = held[k * 2 + ch]!;
        else {
          let y = 0;
          for (let j = 0; j < REACH; j++) y += HALF[j]! * (held[(k - j) * 2 + ch]! + held[(k + 1 + j) * 2 + ch]!);
          out[i * 2 + ch] = y;
        }
      }
    }
    return out;
  };
}
