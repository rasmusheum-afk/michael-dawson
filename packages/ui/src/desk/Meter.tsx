// A strip's two level meters: a canvas painter on the fader's scale (pp. 13, 16). Colours are
// read from CSS variables on every redraw, it draws at the device pixel ratio, and it redraws
// only when the level changed. The peak line holds for a moment, then falls.
import { useEffect, useRef } from "react";
import { meterPos } from "./taper.ts";

export function Meter({ peaks, label }: { peaks: readonly [number, number]; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const hold = useRef<[number, number, number]>([0, 0, 0]);
  const [l, r] = peaks;

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth;
    const h = c.clientHeight;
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
    const now = performance.now();
    const pl = meterPos(l);
    const pr = meterPos(r);
    const [hl, hr, at] = hold.current;
    const age = (now - at) / 1000;
    const fall = age > 1.2 ? (age - 1.2) * 0.5 : 0;
    hold.current = [Math.max(pl, hl - fall), Math.max(pr, hr - fall), pl >= hl || pr >= hr ? now : at];
    const bw = (w - 2) / 2;
    const grad = g.createLinearGradient(0, h, 0, 0);
    grad.addColorStop(0, v("--md-green"));
    grad.addColorStop(0.62, v("--md-green"));
    grad.addColorStop(0.64, v("--md-amber"));
    grad.addColorStop(0.79, v("--md-amber"));
    grad.addColorStop(0.81, v("--md-red"));
    [pl, pr].forEach((p, i) => {
      const x = i * (bw + 2);
      g.fillStyle = v("--md-well");
      g.fillRect(x, 0, bw, h);
      g.fillStyle = grad;
      g.fillRect(x, h - p * h, bw, p * h);
      const k = hold.current[i]!;
      if (k > 0) {
        g.fillStyle = v("--md-text");
        g.fillRect(x, h - k * h - 1, bw, 2);
      }
    });
  }, [l, r]);

  const db = (x: number) => (x <= 0 ? "silent" : `${(20 * Math.log10(x)).toFixed(1)} dB`);
  return <canvas ref={canvas} className="md-meter" role="img" aria-label={`${label} level: left ${db(l)}, right ${db(r)}`} data-guide="meter" />;
}
