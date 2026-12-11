// PAN+'s window's canvas painters, after the owner's PAN+ artifact (its drawTimeline, drawFold,
// drawGonio, drawScene, drawElev, drawTri, drawCurve and drawPolar). Each paints from what it is
// given, reading its colours from CSS variables on every redraw (`v`), and is called only when
// what it draws has changed. Readouts: nothing here reaches the sound.

type Css = (name: string) => string;

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const D2R = Math.PI / 180;

/** A colour from a CSS variable at an opacity: #rgb, #rrggbb or rgb(...). */
export function alpha(colour: string, a: number): string {
  let c = colour.trim();
  if (c.startsWith("#")) {
    c = c.slice(1);
    if (c.length === 3) c = [...c].map((x) => x + x).join("");
    return `rgba(${parseInt(c.slice(0, 2), 16)},${parseInt(c.slice(2, 4), 16)},${parseInt(c.slice(4, 6), 16)},${a})`;
  }
  const m = /rgba?\(([^)]+)\)/.exec(c);
  if (!m) return c;
  const [r, g, b] = m[1]!.split(",").map((x) => x.trim());
  return `rgba(${r},${g},${b},${a})`;
}

const mono = (v: Css) => `10px ${v("--md-mono")}`;
/** dB in words for the readouts: −∞ at −69 and below. */
export const dbs = (x: number) => (x <= -69 ? "−∞" : `${x > 0.0005 ? "+" : x < -0.0005 ? "−" : ""}${Math.abs(x).toFixed(1)}`);

function hint(g: CanvasRenderingContext2D, w: number, h: number, v: Css, msg: string): void {
  g.fillStyle = v("--md-text-2");
  g.font = mono(v);
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(msg, w / 2, h / 2);
  g.textBaseline = "alphabetic";
}

/** How loss in the mono sum shows: the row's height as well as its colour, so colour is never the
 *  only cue (safe a thin line, some loss half, heavy loss whole). */
function lossBar(v: Css, rho: number): { fill: string; part: number } {
  return rho < -0.5 ? { fill: v("--md-red"), part: 1 } : rho < 0 ? { fill: v("--md-amber"), part: 0.55 } : { fill: alpha(v("--md-text-2"), 0.22), part: 0.25 };
}

/** The timeline: the heard bounce's waveform, then the fold row, the playhead on top. */
export function paintTimeline(g: CanvasRenderingContext2D, w: number, h: number, v: Css, d: { readonly peaks: Float32Array | null; readonly flags: Float32Array | null; readonly gain: number; readonly win: number; readonly length: number; readonly at: number; readonly monoBounce: boolean }): void {
  const fh = 16;
  const top = 4;
  const wh = h - fh - top - 8;
  const mid = top + wh / 2;
  g.strokeStyle = v("--md-line");
  g.lineWidth = 1;
  for (let b = 0; b <= 8; b++) {
    const x = Math.round((b / 8) * (w - 1)) + 0.5;
    g.beginPath();
    g.moveTo(x, top);
    g.lineTo(x, h - fh - 5);
    g.stroke();
  }
  if (d.peaks) {
    g.fillStyle = alpha(v("--md-text-2"), 0.6);
    const n = d.peaks.length;
    for (let x = 0; x < w; x++) {
      const p = Math.min(1, d.peaks[Math.min(n - 1, Math.floor((x / w) * n))]! * d.gain);
      const hh = Math.max(0.5, (p * wh) / 2);
      g.fillRect(x, mid - hh, 1, hh * 2);
    }
  }
  const y0 = h - fh - 1;
  if (d.flags && d.win > 0 && d.length > 0) {
    // Each window where it lies in the song; the last one is as short as what is left.
    const px = w / d.length;
    for (let k = 0; k < d.flags.length && k * d.win < d.length; k++) {
      const { fill, part } = lossBar(v, d.flags[k]!);
      const bh = (fh - 3) * part;
      const W = Math.min(d.win, d.length - k * d.win) * px;
      g.fillStyle = fill;
      g.fillRect(k * d.win * px + 0.5, y0 + (fh - 3 - bh), Math.max(1, W - 1), bh);
    }
  } else {
    g.fillStyle = alpha(v("--md-text-2"), 0.14);
    g.fillRect(0, y0, w, fh - 3);
    g.fillStyle = v("--md-text-2");
    g.font = mono(v);
    g.textAlign = "left";
    g.fillText(d.monoBounce ? "Mono bounce: nothing left to fold" : "Measuring…", 6, y0 + 11);
  }
  const x = d.at * w;
  g.strokeStyle = v("--md-text");
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(x, 0);
  g.lineTo(x, h);
  g.stroke();
}

/** The Mono card: the fold's two weights (with Keep level's lift) and the channel's own two sides'
 *  correlation over the song. */
export function paintFold(g: CanvasRenderingContext2D, w: number, h: number, v: Css, d: { readonly stereo: boolean; readonly wl: number; readonly wr: number; readonly kg: number; readonly corr: Float32Array | null; readonly at: number; readonly colour: string }): void {
  if (!d.stereo) return hint(g, w, h, v, "Mono source: level only");
  const x0 = 24;
  const bw = w - x0 - 70;
  ([["L", d.wl * d.kg], ["R", d.wr * d.kg]] as const).forEach(([n, x], k) => {
    const y = 10 + k * 20;
    const db = 20 * Math.log10(Math.max(x, 1e-3));
    const u = clamp((db + 24) / 30, 0, 1);
    g.fillStyle = alpha(v("--md-text-2"), 0.2);
    g.fillRect(x0, y, bw, 12);
    g.fillStyle = d.colour;
    g.fillRect(x0, y, bw * u, 12);
    g.fillStyle = v("--md-text");
    g.font = mono(v);
    g.textAlign = "left";
    g.fillText(n, 6, y + 10);
    g.textAlign = "right";
    g.fillText(`${dbs(db)} dB`, w - 6, y + 10);
  });
  const zx = x0 + bw * (24 / 30);
  g.strokeStyle = v("--md-text");
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(zx, 6);
  g.lineTo(zx, 52);
  g.stroke();
  const ry = 60;
  const rh = h - ry - 8;
  g.fillStyle = alpha(v("--md-text-2"), 0.12);
  g.fillRect(0, ry, w, rh);
  if (d.corr && d.corr.length) {
    const W = w / d.corr.length;
    for (let k = 0; k < d.corr.length; k++) {
      const r = d.corr[k]!;
      const u = (r + 1) / 2;
      g.fillStyle = r < -0.5 ? v("--md-red") : r < 0 ? v("--md-amber") : alpha(d.colour, 0.8);
      g.fillRect(k * W, ry + rh - u * rh, Math.max(1, W - 1), u * rh);
    }
  }
  g.strokeStyle = v("--md-text-2");
  g.setLineDash([3, 3]);
  g.beginPath();
  g.moveTo(0, ry + rh / 2);
  g.lineTo(w, ry + rh / 2);
  g.stroke();
  g.setLineDash([]);
  g.font = mono(v);
  g.fillStyle = alpha(v("--md-surface-1"), 0.85);
  g.fillRect(2, ry + 2, 96, 14);
  g.fillStyle = v("--md-text-2");
  g.textAlign = "left";
  g.fillText("L/R correlation", 5, ry + 13);
  const px = d.at * w;
  g.strokeStyle = v("--md-text");
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(px, ry);
  g.lineTo(px, ry + rh);
  g.stroke();
}

/** The Stereo card: a goniometer of the channel's Stereo panner around the playhead, then its
 *  left, right, mid and side levels over the song. */
export function paintGonio(g: CanvasRenderingContext2D, w: number, h: number, v: Css, d: { readonly scope: { readonly l: Float32Array; readonly r: Float32Array } | null; readonly peak: number; readonly sums: { readonly ll: number; readonly rr: number; readonly lr: number } | null; readonly colour: string }): void {
  const sz = Math.min(h - 8, w * 0.5);
  const cx = sz / 2 + 6;
  const cy = h / 2;
  const r = sz / 2 - 4;
  g.strokeStyle = v("--md-line");
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(cx, cy - r);
  g.lineTo(cx + r, cy);
  g.lineTo(cx, cy + r);
  g.lineTo(cx - r, cy);
  g.closePath();
  g.stroke();
  g.beginPath();
  g.moveTo(cx, cy - r);
  g.lineTo(cx, cy + r);
  g.moveTo(cx - r, cy);
  g.lineTo(cx + r, cy);
  g.stroke();
  g.fillStyle = v("--md-text-2");
  g.font = mono(v);
  g.textAlign = "center";
  g.fillText("M", cx, cy - r - 1);
  g.fillText("L", cx - r * 0.7 - 8, cy - r * 0.7 + 4);
  g.fillText("R", cx + r * 0.7 + 8, cy - r * 0.7 + 4);
  if (d.scope) {
    const sc = (0.85 * r) / Math.max(0.2, d.peak);
    g.fillStyle = alpha(d.colour, 0.55);
    const n = Math.min(d.scope.l.length, d.scope.r.length);
    for (let i = 0; i < n; i += 2) {
      const l = d.scope.l[i]!;
      const rr = d.scope.r[i]!;
      const mx = (l + rr) * Math.SQRT1_2 * sc;
      const sx = (rr - l) * Math.SQRT1_2 * sc;
      g.fillRect(cx + clamp(sx, -r, r) - 0.8, cy - clamp(mx, -r, r) - 0.8, 1.6, 1.6);
    }
  }
  const cs = d.sums;
  if (!cs) return;
  const bars = [["L", cs.ll], ["R", cs.rr], ["M", 0.25 * (cs.ll + cs.rr + 2 * cs.lr)], ["S", 0.25 * (cs.ll + cs.rr - 2 * cs.lr)]] as const;
  const bx = sz + 24;
  const bw = w - bx - 52;
  bars.forEach(([n, e], q) => {
    const y = 14 + q * 26;
    const db = 10 * Math.log10(e + 1e-9);
    const u = clamp((db + 54) / 54, 0, 1);
    g.fillStyle = alpha(v("--md-text-2"), 0.2);
    g.fillRect(bx, y, bw, 12);
    g.fillStyle = n === "S" ? v("--md-text-2") : d.colour;
    g.fillRect(bx, y, bw * u, 12);
    g.fillStyle = v("--md-text");
    g.textAlign = "left";
    g.fillText(n, bx - 14, y + 10);
    g.textAlign = "right";
    g.fillText(dbs(db), w - 4, y + 10);
  });
}

/** The scene's distance scale: 0.3 m near the head to 10 m at the rim, even in ratio. */
export const DIST_MIN = 0.3;
export const DIST_MAX = 10;
export const distR = (dist: number, R: number) => R * (0.2 + (0.7 * Math.log(clamp(dist, DIST_MIN, DIST_MAX) / DIST_MIN)) / Math.log(DIST_MAX / DIST_MIN));
export const rDist = (rad: number, R: number) => DIST_MIN * Math.pow(DIST_MAX / DIST_MIN, clamp((rad / R - 0.2) / 0.7, 0, 1));
export const spot = (cx: number, cy: number, az: number, rad: number): [number, number] => [cx + rad * Math.sin(az * D2R), cy - rad * Math.cos(az * D2R)];

export interface SceneChannel {
  readonly id: string;
  readonly az: number;
  readonly dist: number;
  /** Half the spread each side for a stereo channel, else null. */
  readonly spread: number | null;
  readonly colour: string;
  readonly muted: boolean;
}

/** The handles of the channel being placed: its L and R speakers (stereo) and its centre. */
export function sceneHandles(cx: number, cy: number, R: number, c: SceneChannel): { k: "l" | "r" | "c"; x: number; y: number }[] {
  const r = distR(c.dist, R);
  const out: { k: "l" | "r" | "c"; x: number; y: number }[] = [];
  if (c.spread !== null) {
    for (const s of [-1, 1] as const) {
      const [x, y] = spot(cx, cy, c.az + (s * c.spread) / 2, r);
      out.push({ k: s < 0 ? "l" : "r", x, y });
    }
  }
  const [x, y] = spot(cx, cy, c.az, r);
  out.push({ k: "c", x, y });
  return out;
}

/** The Binaural scene, seen from above: distance rings, the loudness by direction on the rim, the
 *  head, the other channels, and the one being placed (its speakers for a stereo channel). The
 *  path playing and the take being recorded are drawn by the window on top. */
export function paintScene(g: CanvasRenderingContext2D, w: number, h: number, v: Css, d: { readonly me: SceneChannel; readonly others: readonly SceneChannel[]; readonly sectors: Float64Array | null; readonly zero: boolean; readonly armed: boolean }): void {
  const cx = w / 2;
  const cy = h / 2;
  const R = Math.min(w, h) / 2 - 16;
  g.strokeStyle = v("--md-line");
  g.lineWidth = 1;
  g.font = mono(v);
  for (const dist of [0.5, 1, 2, 4]) {
    g.beginPath();
    g.arc(cx, cy, distR(dist, R), 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = v("--md-text-2");
    g.textAlign = "left";
    g.fillText(`${dist} m`, cx + 3, cy - distR(dist, R) + 11);
  }
  g.beginPath();
  g.moveTo(cx, cy - R);
  g.lineTo(cx, cy + R);
  g.moveTo(cx - R, cy);
  g.lineTo(cx + R, cy);
  g.stroke();
  g.fillStyle = v("--md-text-2");
  g.textAlign = "center";
  g.fillText("Front", cx, cy - R - 4);
  g.fillText("Back", cx, cy + R + 12);
  g.textAlign = "left";
  g.fillText("R", cx + R + 3, cy + 4);
  g.textAlign = "right";
  g.fillText("L", cx - R - 3, cy + 4);
  // Loudness by direction around the rim.
  if (d.sectors) {
    let mx = 1e-9;
    for (const s of d.sectors) if (s > mx) mx = s;
    for (let s = 0; s < 24; s++) {
      const e = d.sectors[s]!;
      if (e <= 0) continue;
      const a0 = (s * 15 - 7.5) * D2R;
      const a1 = (s * 15 + 7.5) * D2R;
      const u = clamp((10 * Math.log10(e / mx) + 30) / 30, 0, 1);
      g.fillStyle = alpha(v("--md-text-2"), 0.35 + 0.4 * u);
      g.beginPath();
      g.arc(cx, cy, R + 1, a0 - Math.PI / 2, a1 - Math.PI / 2);
      g.arc(cx, cy, R - 3 - 9 * u, a1 - Math.PI / 2, a0 - Math.PI / 2, true);
      g.closePath();
      g.fill();
    }
  }
  // The head, nose ahead, ears either side.
  g.fillStyle = v("--md-surface-2");
  g.strokeStyle = v("--md-text-2");
  g.lineWidth = 1.5;
  g.beginPath();
  g.arc(cx, cy, 11, 0, Math.PI * 2);
  g.fill();
  g.stroke();
  g.beginPath();
  g.moveTo(cx - 4, cy - 10);
  g.lineTo(cx, cy - 17);
  g.lineTo(cx + 4, cy - 10);
  g.stroke();
  g.fillStyle = v("--md-text-2");
  g.fillRect(cx - 14, cy - 3, 3, 6);
  g.fillRect(cx + 11, cy - 3, 3, 6);
  // The other channels.
  for (const o of d.others) {
    const r = distR(o.dist, R);
    const az = o.spread !== null ? [o.az - o.spread / 2, o.az + o.spread / 2] : [o.az];
    for (const a of az) {
      const [x, y] = spot(cx, cy, a, r);
      g.fillStyle = alpha(o.colour, o.muted ? 0.15 : 0.5);
      g.beginPath();
      g.arc(x, y, 5, 0, Math.PI * 2);
      g.fill();
    }
  }
  const me = d.me;
  const col = me.colour;
  const hs = sceneHandles(cx, cy, R, me);
  const c = hs.find((q) => q.k === "c")!;
  if (me.spread !== null) {
    g.strokeStyle = alpha(col, 0.7);
    g.lineWidth = 2;
    g.beginPath();
    g.arc(cx, cy, distR(me.dist, R), (me.az - me.spread / 2 - 90) * D2R, (me.az + me.spread / 2 - 90) * D2R);
    g.stroke();
    for (const q of hs) {
      if (q.k === "c") continue;
      g.fillStyle = col;
      g.beginPath();
      g.arc(q.x, q.y, 8, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = v("--md-surface-1");
      g.font = `600 10px ${v("--md-mono")}`;
      g.textAlign = "center";
      g.fillText(q.k === "l" ? "L" : "R", q.x, q.y + 3.5);
    }
    g.fillStyle = v("--md-surface-1");
    g.strokeStyle = col;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(c.x, c.y - 6);
    g.lineTo(c.x + 6, c.y);
    g.lineTo(c.x, c.y + 6);
    g.lineTo(c.x - 6, c.y);
    g.closePath();
    g.fill();
    g.stroke();
  } else {
    g.fillStyle = col;
    g.beginPath();
    g.arc(c.x, c.y, 9, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = v("--md-surface-1");
    g.lineWidth = 2;
    g.stroke();
  }
  // Motion armed: a ring around the centre.
  if (d.armed) {
    g.strokeStyle = v("--md-amber");
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(c.x, c.y, 13, 0, Math.PI * 2);
    g.stroke();
  }
  if (d.zero) {
    g.fillStyle = alpha(v("--md-surface-1"), 0.6);
    g.fillRect(0, 0, w, h);
    hint(g, w, h, v, "Blend is set to zero binaural");
  }
}

/** The height strip: 90° up to 40° down, the channel's height as a dot. */
export const elevY = (el: number, h: number) => 8 + ((90 - el) / 130) * (h - 16);
export function paintElev(g: CanvasRenderingContext2D, w: number, h: number, v: Css, d: { readonly el: number; readonly colour: string }): void {
  g.font = mono(v);
  // The axis sits left of centre when the strip is too narrow for its widest label.
  const label = (e: number) => `${e < 0 ? "−" : ""}${Math.abs(e)}°`;
  const ax = Math.max(9, Math.min(w / 2, w - g.measureText(label(-40)).width - 10));
  g.strokeStyle = v("--md-line");
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(ax, 8);
  g.lineTo(ax, h - 8);
  g.stroke();
  g.fillStyle = v("--md-text-2");
  g.textAlign = "left";
  for (const e of [90, 45, 0, -40]) {
    g.beginPath();
    g.moveTo(ax - 5, elevY(e, h));
    g.lineTo(ax + 5, elevY(e, h));
    g.stroke();
    g.fillText(label(e), ax + 8, elevY(e, h) + 4);
  }
  g.fillStyle = d.colour;
  g.beginPath();
  g.arc(ax, elevY(d.el, h), 7, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = v("--md-surface-1");
  g.lineWidth = 2;
  g.stroke();
}

/** The blend triangle's corners: Mono at the top, Stereo bottom left, Binaural bottom right. */
export function triCorners(w: number, h: number): { m: [number, number]; s: [number, number]; b: [number, number] } {
  const p = 14;
  return { m: [w / 2, p + 6], s: [p + 6, h - p - 6], b: [w - p - 6, h - p - 6] };
}
export function paintTri(g: CanvasRenderingContext2D, w: number, h: number, v: Css, d: { readonly m: number; readonly s: number; readonly b: number; readonly colour: string }): void {
  const P = triCorners(w, h);
  g.fillStyle = alpha(v("--md-text-2"), 0.1);
  g.strokeStyle = v("--md-text-2");
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(...P.m);
  g.lineTo(...P.s);
  g.lineTo(...P.b);
  g.closePath();
  g.fill();
  g.stroke();
  g.fillStyle = v("--md-text");
  g.font = mono(v);
  g.textAlign = "center";
  g.fillText("Mono", P.m[0], P.m[1] - 8);
  g.textAlign = "left";
  g.fillText("Stereo", 2, h - 2);
  g.textAlign = "right";
  g.fillText("Binaural", w - 2, h - 2);
  const t = d.m + d.s + d.b || 1;
  const [m, s, b] = [d.m / t, d.s / t, d.b / t];
  const x = m * P.m[0] + s * P.s[0] + b * P.b[0];
  const y = m * P.m[1] + s * P.s[1] + b * P.b[1];
  g.fillStyle = d.colour;
  g.beginPath();
  g.arc(x, y, 8, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = v("--md-surface-1");
  g.lineWidth = 2;
  g.stroke();
}

/** The ear curves: the level difference between the ears (solid, filled) and the colour (dashed)
 *  over 100 Hz to 16 kHz. */
export function paintCurve(g: CanvasRenderingContext2D, w: number, h: number, v: Css, d: { readonly ild: readonly number[]; readonly col: readonly number[]; readonly colour: string }): void {
  const l = 34;
  const r = 8;
  const t = 8;
  const b = 18;
  const n = d.ild.length;
  if (n < 2) return;
  const X = (i: number) => l + ((w - l - r) * i) / (n - 1);
  let peak = 0;
  for (const x of [...d.ild, ...d.col]) peak = Math.max(peak, Math.abs(x));
  const rng = Math.max(12, Math.ceil(peak / 6) * 6);
  const Y = (x: number) => t + (h - t - b) * (0.5 - x / (2 * rng));
  g.strokeStyle = v("--md-line");
  g.lineWidth = 1;
  g.fillStyle = v("--md-text-2");
  g.font = mono(v);
  g.textAlign = "right";
  for (const x of [-rng, 0, rng]) {
    g.beginPath();
    g.moveTo(l, Y(x));
    g.lineTo(w - r, Y(x));
    g.stroke();
    g.fillText(`${x > 0 ? "+" : ""}${x}`, l - 4, Y(x) + 4);
  }
  g.textAlign = "center";
  for (const f of [100, 1_000, 10_000]) {
    const x = X(((n - 1) * Math.log(f / 100)) / Math.log(160));
    g.beginPath();
    g.moveTo(x, t);
    g.lineTo(x, h - b);
    g.stroke();
    g.fillText(f >= 1_000 ? `${f / 1_000}k` : String(f), x, h - 4);
  }
  g.beginPath();
  for (let i = 0; i < n; i++) g.lineTo(X(i), Y(d.ild[i]!));
  g.lineTo(X(n - 1), Y(0));
  g.lineTo(X(0), Y(0));
  g.closePath();
  g.fillStyle = alpha(d.colour, 0.22);
  g.fill();
  g.strokeStyle = d.colour;
  g.lineWidth = 2;
  g.beginPath();
  for (let i = 0; i < n; i++) (i ? g.lineTo : g.moveTo).call(g, X(i), Y(d.ild[i]!));
  g.stroke();
  g.strokeStyle = v("--md-text-2");
  g.lineWidth = 1.2;
  g.setLineDash([4, 3]);
  g.beginPath();
  for (let i = 0; i < n; i++) (i ? g.lineTo : g.moveTo).call(g, X(i), Y(d.col[i]!));
  g.stroke();
  g.setLineDash([]);
}

/** The bridge's polar plot: loudness by direction around the head, the in-head share in the
 *  centre. */
export function paintPolar(g: CanvasRenderingContext2D, w: number, h: number, v: Css, d: { readonly sectors: Float64Array; readonly inHead: number }): void {
  const cx = w / 2;
  const cy = h / 2;
  const R = Math.min(w, h) / 2 - 14;
  let mx = Math.max(d.inHead, 1e-9);
  for (const s of d.sectors) if (s > mx) mx = s;
  g.strokeStyle = v("--md-line");
  g.lineWidth = 1;
  g.beginPath();
  g.arc(cx, cy, R, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.arc(cx, cy, R * 0.5, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.moveTo(cx, cy - R);
  g.lineTo(cx, cy + R);
  g.moveTo(cx - R, cy);
  g.lineTo(cx + R, cy);
  g.stroke();
  g.fillStyle = v("--md-text-2");
  g.font = mono(v);
  g.textAlign = "center";
  g.fillText("Front", cx, cy - R - 3);
  g.fillText("Back", cx, cy + R + 11);
  for (let s = 0; s < 24; s++) {
    const e = d.sectors[s]!;
    if (e <= 0) continue;
    const a0 = (s * 15 - 7) * D2R - Math.PI / 2;
    const a1 = (s * 15 + 7) * D2R - Math.PI / 2;
    const u = clamp((10 * Math.log10(e / mx) + 30) / 30, 0, 1);
    g.fillStyle = alpha(v("--md-text"), 0.55);
    g.beginPath();
    g.moveTo(cx, cy);
    g.arc(cx, cy, 8 + (R - 8) * u, a0, a1);
    g.closePath();
    g.fill();
  }
  const ih = clamp((10 * Math.log10((d.inHead + 1e-12) / mx) + 30) / 30, 0, 1);
  g.fillStyle = alpha(v("--md-amber"), 0.9);
  g.beginPath();
  g.arc(cx, cy, 5 + 9 * ih, 0, Math.PI * 2);
  g.fill();
}
