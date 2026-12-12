// A strip's two level meters: a canvas painter on the fader's scale (pp. 13, 16). Colours are
// read from CSS variables on every redraw, it draws at the device pixel ratio, and it redraws
// only when what it shows changed (it follows the level each frame while there is one, so the
// peak line's hold counts from when the level drops). After the Desk artifact: green to 52 %
// of the travel, amber to 76 %, red from 80 % (0 dB), segments of 4 px, and a 2 px peak line that
// holds the highest recent peak for 1.2 s, then falls half the travel a second, and goes when
// playback stops; the master's wider pair sits 4 px apart.
import { useEffect, useRef } from "react";
import { meterPos } from "./taper.ts";

/** One side's peak line: the peak it holds (a position) and when it was set. */
interface Hold {
  pk: number;
  at: number;
}

const HOLD_S = 1.2;
const FALL_PER_S = 0.5;

/** Where a side's peak line stands now, given the bar at `p` (it rises with the bar at once). */
function lineAt(h: Hold, p: number, now: number): number {
  const age = (now - h.at) / 1000;
  const line = h.pk - (age > HOLD_S ? (age - HOLD_S) * FALL_PER_S : 0);
  if (p >= line) {
    h.pk = p;
    h.at = now;
    return p;
  }
  return line;
}

export function Meter({ peaks, label, playing = false, pos }: {
  peaks: readonly [number, number];
  label: string;
  /** The transport plays: when it stops, the peak lines go (the Desk artifact). */
  playing?: boolean;
  /** The fader's taper (dB to position) the meter is drawn on; the channels' when left out. */
  pos?: (db: number) => number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const holds = useRef<[Hold, Hold]>([{ pk: 0, at: 0 }, { pk: 0, at: 0 }]);
  const frame = useRef(0);
  // What the canvas shows (size, bars and lines in device pixels): it is drawn again only when
  // this changes.
  const shown = useRef("");
  const [l, r] = peaks;

  useEffect(() => {
    if (!playing) holds.current = [{ pk: 0, at: 0 }, { pk: 0, at: 0 }];
    const bars = [meterPos(l, pos), meterPos(r, pos)] as const;
    // Each frame while there is a level or a line to fall: a level that stays at its peak keeps
    // the line held (the artifact's age starts again while the level reaches it), so the hold
    // counts from the moment the level drops, not from when the peak was first reached.
    const tick = () => {
      frame.current = 0;
      const c = canvas.current;
      if (!c) return;
      const now = performance.now();
      const lines = [lineAt(holds.current[0], bars[0], now), lineAt(holds.current[1], bars[1], now)] as const;
      const dpr = window.devicePixelRatio || 1;
      const w = c.clientWidth;
      const h = c.clientHeight;
      // Heights in device pixels: what is drawn is exactly what is compared.
      const px = (x: number) => Math.max(0, Math.round(x * h * dpr));
      const q = { bars: [px(bars[0]), px(bars[1])] as const, lines: [px(lines[0]), px(lines[1])] as const };
      const sig = `${w}x${h}@${dpr}|${q.bars.join(",")}|${q.lines.join(",")}`;
      if (sig !== shown.current) {
        shown.current = sig;
        draw(c, w, h, dpr, q.bars, q.lines);
      }
      if (bars[0] > 0 || bars[1] > 0 || lines[0] > bars[0] || lines[1] > bars[1]) frame.current = requestAnimationFrame(tick);
    };
    cancelAnimationFrame(frame.current);
    tick();
    return () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [l, r, playing, pos]);

  const db = (x: number) => (x <= 0 ? "silent" : `${(20 * Math.log10(x)).toFixed(1)} dB`);
  return <canvas ref={canvas} className="md-meter" role="img" aria-label={`${label} level: left ${db(l)}, right ${db(r)}`} data-guide="meter" />;
}

/** Paint both sides: the well, the bar in its zones and segments, and the peak line, from heights
 *  in device pixels. Colours are read from the CSS variables each time. */
function draw(c: HTMLCanvasElement, w: number, h: number, dpr: number, bars: readonly [number, number], lines: readonly [number, number]): void {
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  const g = c.getContext("2d");
  if (!g) return;
  const css = getComputedStyle(c);
  const v = (n: string) => css.getPropertyValue(n).trim();
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const gap = w >= 20 ? 4 : 2;
  const bw = (w - gap) / 2;
  const well = v("--md-well");
  const grad = g.createLinearGradient(0, h, 0, 0);
  grad.addColorStop(0, v("--md-green"));
  grad.addColorStop(0.52, v("--md-green"));
  grad.addColorStop(0.52, v("--md-amber"));
  grad.addColorStop(0.76, v("--md-amber"));
  grad.addColorStop(0.8, v("--md-red"));
  grad.addColorStop(1, v("--md-red"));
  bars.forEach((dp, i) => {
    const x = i * (bw + gap);
    const top = dp / dpr;
    g.fillStyle = well;
    g.fillRect(x, 0, bw, h);
    g.fillStyle = grad;
    g.fillRect(x, h - top, bw, top);
    // The segments: a line of the well every 4 px from the bottom.
    g.fillStyle = well;
    for (let y = h - 4; y > h - top - 4 && y >= 0; y -= 4) g.fillRect(x, y, bw, 1);
    const k = lines[i]! / dpr;
    if (k > 0) {
      g.globalAlpha = 0.85;
      g.fillStyle = v("--md-text");
      g.fillRect(x, Math.max(0, h - k - 2), bw, 2);
      g.globalAlpha = 1;
    }
  });
}
