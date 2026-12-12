// Master Metrics' Hear Reference after the owner's Master Metrics artifact (reference/demos/
// master-metrics.html, which switches its mixes by gain): the reference plays in the mix's place,
// level-matched, from the song's start. A view of the sound only: nothing is written.
import type { Engine, EngineBuffer } from "@md/engine-wasm";

/** What Hear Reference plays in a block: the reference's sides, the project sample its first
 *  sample plays at, its level-matched gain and whether the mix heard is folded to mono. */
export interface RefPlay {
  readonly l: Float32Array;
  readonly r: Float32Array;
  readonly start: number;
  readonly gainDb: number;
  readonly mono: boolean;
}

type Lane = readonly { readonly at: number; readonly db: number }[];

const sameSource = (a: RefPlay, b: RefPlay) => a.l === b.l && a.r === b.r && a.start === b.start && a.mono === b.mono;

/** A blender for one playback. Each call takes one interleaved stereo block of the mix at project
 *  sample `at` and what the reference plays now (null: the mix), and plays the reference in the
 *  mix's place, in place. A change of choice glides over the switch length (20 ms), as the format
 *  switch does. A new level glides over it too, and a new start, fold or track crossfades over it.
 *  The reference fades in at its start and out at its end over the same length, then silence
 *  plays. Playback starts in the choice set before it, with nothing to fade from. All the maths is
 *  the engine's. */
export function refBlender(engine: Engine, rate: number): (out: Float32Array, at: number, n: number, rp: RefPlay | null) => void {
  const fadeLen = engine.switchLength(rate);
  let refOn: boolean | null = null;
  let refSince = -1;
  // What plays as the reference, and what played before a change of it while it fades out.
  let refCur: RefPlay | null = null;
  let refPrev: { readonly rp: RefPlay; readonly since: number } | null = null;
  return (out, at, n, rp) => {
    const on = rp !== null;
    if (refOn === null) refOn = on;
    else if (on !== refOn) {
      refOn = on;
      refSince = at;
    }
    const fading = refSince >= 0 && at < refSince + fadeLen;
    if (rp && refCur && !(sameSource(rp, refCur) && rp.gainDb === refCur.gainDb)) refPrev = { rp: refCur, since: at };
    if (rp) refCur = rp;
    if (refPrev && at >= refPrev.since + fadeLen) refPrev = null;
    if (!on && !fading) {
      refCur = null;
      refPrev = null;
      return;
    }
    const src = refCur;
    if (!src) return;
    const e = engine;
    const held: EngineBuffer[] = [];
    const buf = (x: Float32Array) => {
      const b = e.load(x);
      held.push(b);
      return b;
    };
    // One reference setting for this block: its samples from the song's start at a gain lane,
    // folded for a folded mix, faded in at its start and out at its end.
    const render = (x: RefPlay, gain: Lane): [EngineBuffer, EngineBuffer] => {
      const yl = new Float32Array(n);
      const yr = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const j = at + i - x.start;
        if (j >= 0 && j < x.l.length) {
          yl[i] = x.l[j]!;
          yr[i] = x.r[j]!;
        }
      }
      let fl = buf(yl);
      let fr = buf(yr);
      e.gainLane(fl, fr, at, gain);
      if (x.mono) e.monoFold(fl, fr);
      const ends = x.start + x.l.length;
      if (at < x.start + fadeLen && at + n > x.start) {
        // From silence: the blend lands in the silent buffers.
        const zl = buf(new Float32Array(n));
        const zr = buf(new Float32Array(n));
        e.switchFade(zl, fl, at, x.start, rate);
        e.switchFade(zr, fr, at, x.start, rate);
        [fl, fr] = [zl, zr];
      }
      if (at < ends && at + n > ends - fadeLen) {
        e.switchFade(fl, buf(new Float32Array(n)), at, ends - fadeLen, rate);
        e.switchFade(fr, buf(new Float32Array(n)), at, ends - fadeLen, rate);
      }
      return [fl, fr];
    };
    try {
      const xl = new Float32Array(n);
      const xr = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        xl[i] = out[i * 2]!;
        xr[i] = out[i * 2 + 1]!;
      }
      const mix: [EngineBuffer, EngineBuffer] = [buf(xl), buf(xr)];
      const was = refPrev;
      let ref: [EngineBuffer, EngineBuffer];
      if (was && sameSource(was.rp, src)) {
        // Only the level changed: it glides.
        ref = render(src, [{ at: was.since, db: was.rp.gainDb }, { at: was.since + fadeLen, db: src.gainDb }]);
      } else if (was) {
        // Another start, fold or track: the old setting crossfades into the new.
        const old = render(was.rp, [{ at: 0, db: was.rp.gainDb }]);
        const neu = render(src, [{ at: 0, db: src.gainDb }]);
        e.switchFade(old[0], neu[0], at, was.since, rate);
        e.switchFade(old[1], neu[1], at, was.since, rate);
        ref = old;
      } else ref = render(src, [{ at: 0, db: src.gainDb }]);
      let res = ref;
      if (fading) {
        // From what played before the switch to what plays now: the blend lands in the first.
        const [a, b] = on ? [mix, ref] : [ref, mix];
        e.switchFade(a[0], b[0], at, refSince, rate);
        e.switchFade(a[1], b[1], at, refSince, rate);
        res = a;
      }
      const l = e.read(res[0]);
      const r = e.read(res[1]);
      for (let i = 0; i < n; i++) {
        out[i * 2] = l[i]!;
        out[i * 2 + 1] = r[i]!;
      }
    } finally {
      for (const b of held) e.free(b);
    }
  };
}
