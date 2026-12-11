// Reverb's window painters, after the owner's Quad Reverb artifact (reference/demos/quad-reverb.html:
// its stageSong, stageImpulse, drawRoom, drawHall, drawPlate, drawSpace, drawPad and drawTerrOne,
// with their geometry). Display only: each reads its colours from the CSS variables on every
// redraw and draws what the settings say and what the engine reported; nothing here is heard.
import type { ReverbLook } from "@md/graph";
import type { QuadReverb } from "@md/project";
import { clamp, CQ_COLOURS, pchip, rgba, type Paint } from "./chorusPaint.ts";

/** The engines in the artifact's order, with its names and colours (its --c0 to --c3 are these
 *  tokens' values, as the Quad Chorus's are). */
export const RQ_NAMES = ["Room", "Hall", "Plate", "Space"] as const;
export const RQ_COLOURS = CQ_COLOURS;
/** The captured spaces' names (the artifact's `LIBN`). */
export const RQ_SPACES: Readonly<Record<string, string>> = { stairwell: "Stairwell", church: "Church", tunnel: "Tunnel", tiled: "Tiled room", cave: "Cave" };
/** The territories' labels (the artifact's `TLAB`). */
export const RQ_TLAB = { age: ["5 ms", "26 ms", "136 ms", "0.7 s", "3.6 s", "20 s"], freq: ["20", "79", "317", "1.3k", "5k", "20k Hz"] } as const;

const mono = (p: Paint) => `11px ${p.v("--md-mono")}`;
const sans = (p: Paint) => `500 11px ${p.v("--md-sans")}`;

/** A token's colour as its red, green and blue. */
export function rgbOf(hex: string): [number, number, number] {
  let h = hex.replace("#", "").trim();
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const n = parseInt(h.slice(0, 6), 16);
  return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [128, 128, 128];
}

/** Each engine's gain in the blend (the artifact's `weights`): the puck's equal-power share, its
 *  trim, and nothing when it is muted or another is soloed. */
export function rqWeights(q: Pick<QuadReverb, "bal" | "mute" | "solo" | "trim">): number[] {
  const { x, y } = q.bal;
  const w = [Math.sqrt((1 - x) * (1 - y)), Math.sqrt(x * (1 - y)), Math.sqrt((1 - x) * y), Math.sqrt(x * y)];
  const any = q.solo.some(Boolean);
  return w.map((v, e) => (q.mute[e] || (any && !q.solo[e]) ? 0 : v * 10 ** (q.trim[e]! / 20)));
}

/** The puck's shares as the pad names them (the artifact's wt², without mute, solo or trim). */
export function rqShares(bal: QuadReverb["bal"]): number[] {
  const { x, y } = bal;
  return [(1 - x) * (1 - y), x * (1 - y), (1 - x) * y, x * y];
}

/** The engines' settings with the macros in (the artifact's `eff`): the room's size and walls,
 *  the Hall's decay and its low and high multipliers, the Plate's decay. */
export function rqEffective(q: QuadReverb) {
  const sz = q.size;
  const tn = q.tone;
  const r = q.room;
  const h = q.hall;
  const rs = clamp(r.size + 0.22 * sz, 0, 1);
  const W = 5 + 35 * rs;
  const D = W * 0.68;
  return {
    room: { W, D, H: 3 + 9 * rs, surf: clamp(r.absorb - 25 * tn, 0, 100) },
    hall: { T: clamp(h.decayS * 2 ** sz, 0.3, 12), lowMult: clamp(h.low * 2 ** (-0.5 * tn), 0.3, 3), highMult: clamp(h.high * 2 ** tn, 0.15, 2), build: h.buildMs, density: h.density },
    plate: { T: clamp(q.plate.decayS * 2 ** (0.8 * sz), 0.3, 8) },
  };
}

/** The room's rectangle in the Room's view (the artifact's GEO.room). */
export function roomGeom(w: number, h: number, q: QuadReverb): { x0: number; y0: number; rw: number; rh: number } {
  const E = rqEffective(q).room;
  const pad = 14;
  const s = Math.max(0, Math.min((w - 2 * pad) / E.W, (h - 2 * pad - 8) / E.D));
  const rw = E.W * s;
  const rh = E.D * s;
  return { x0: (w - rw) / 2, y0: (h - rh) / 2 - 4, rw, rh };
}

/** The plate's rectangle in the Plate's view (the artifact's GEO.plate). */
export function plateGeom(w: number, h: number): { x: number; y: number; pw: number; ph: number } {
  const ar = 1.45;
  const ph = Math.max(0, Math.min(h - 24, (w - 24) / ar));
  const pw = ph * ar;
  return { x: (w - pw) / 2, y: (h - ph) / 2 - 4, pw, ph };
}

/** The envelope's gain at u (0 to 1) across the trimmed response: a raised-cosine step between
 *  the four dots (the artifact's `envDb`, as the engine shapes the Space). */
export const envDb = (env: readonly number[], u: number): number => {
  const x = clamp(u, 0, 1) * 3;
  const k = Math.min(2, Math.floor(x));
  const f = x - k;
  const s = 0.5 - 0.5 * Math.cos(Math.PI * f);
  return env[k]! * (1 - s) + env[k + 1]! * s;
};
/** A dot's height for its dB, and back (the artifact's ENVY and its drag). */
export const envY = (h: number, db: number) => h * (0.9 - ((db + 24) / 30) * 0.78);
export const yEnv = (h: number, y: number) => clamp(Math.round(((0.9 - y / h) * 30 / 0.78 - 24) * 2) / 2, -24, 6);

/** The Space's trim handles and dots in its view (the artifact's GEO.space). */
export function spaceGeom(w: number, h: number, sp: QuadReverb["space"]): { xs: number; xe: number; dots: { x: number; y: number }[] } {
  const xs = sp.trimStart * w;
  const xe = sp.trimEnd * w;
  return { xs, xe, dots: [0, 1, 2, 3].map((k) => ({ x: xs + (k / 3) * (xe - xs), y: envY(h, sp.env[k]!) })) };
}

/** The Room (the artifact's `drawRoom`): the room to scale, the first reflections off each wall in
 *  the Room's colour, the direct path dashed, the walls as hard as Absorb leaves them, and its
 *  size. The source and the listener are buttons over it. */
export function paintRoom(p: Paint, q: QuadReverb, on: boolean): void {
  const { g, w, h } = p;
  const E = rqEffective(q).room;
  const G = roomGeom(w, h, q);
  const ink2 = p.v("--md-text-2");
  const col = p.v(RQ_COLOURS[0]);
  g.globalAlpha = on ? 1 : 0.45;
  g.fillStyle = p.v("--md-surface-1");
  g.fillRect(G.x0, G.y0, G.rw, G.rh);
  const r = q.room;
  const sx = r.sx * E.W;
  const sy = r.sy * E.D;
  const lx = r.lx * E.W;
  const ly = r.ly * E.D;
  const s = G.rw / E.W;
  const P = (x: number, y: number): [number, number] => [G.x0 + x * s, G.y0 + y * s];
  g.lineWidth = 1.2;
  g.strokeStyle = rgba(col, 0.5);
  const imgs: [number, number, number, "x" | "y"][] = [[-sx, sy, 0, "x"], [2 * E.W - sx, sy, E.W, "x"], [sx, -sy, 0, "y"], [sx, 2 * E.D - sy, E.D, "y"]];
  for (const [ix, iy, wall, ax] of imgs) {
    let bx: number;
    let by: number;
    if (ax === "x") {
      const t = (wall - ix) / (lx - ix || 1e-9);
      bx = wall;
      by = iy + t * (ly - iy);
    } else {
      const t = (wall - iy) / (ly - iy || 1e-9);
      by = wall;
      bx = ix + t * (lx - ix);
    }
    g.beginPath();
    g.moveTo(...P(sx, sy));
    g.lineTo(...P(bx, by));
    g.lineTo(...P(lx, ly));
    g.stroke();
  }
  g.setLineDash([3, 4]);
  g.strokeStyle = ink2;
  g.beginPath();
  g.moveTo(...P(sx, sy));
  g.lineTo(...P(lx, ly));
  g.stroke();
  g.setLineDash([]);
  g.lineWidth = 2.5;
  g.strokeStyle = rgba(ink2, 1 - E.surf / 160);
  g.strokeRect(G.x0, G.y0, G.rw, G.rh);
  g.fillStyle = ink2;
  g.font = mono(p);
  g.textAlign = "left";
  g.fillText(`${E.W.toFixed(0)} × ${E.D.toFixed(0)} × ${E.H.toFixed(0)} m`, 8, h - 6);
  g.globalAlpha = 1;
}

/** The Hall (the artifact's `drawHall`): its decay against time, the low and high bands dashed
 *  either side of the mid, the build-up, RT60 and the multipliers, and Density as echo ticks. */
export function paintHall(p: Paint, q: QuadReverb, on: boolean): void {
  const { g, w, h } = p;
  const E = rqEffective(q).hall;
  const col = p.v(RQ_COLOURS[1]);
  const ink = p.v("--md-text");
  const ink2 = p.v("--md-text-2");
  const L = 34;
  const R = 10;
  const T = 10;
  const B = 22;
  const pw = w - L - R;
  const ph = h - T - B;
  if (pw <= 0 || ph <= 0) return;
  g.globalAlpha = on ? 1 : 0.45;
  const tmax = Math.min(14, Math.max(1, Math.max(E.T, E.T * E.lowMult, E.T * E.highMult) * 1.1));
  const X = (t: number) => L + (t / tmax) * pw;
  const Y = (db: number) => T + (-db / 60) * ph;
  g.font = mono(p);
  g.fillStyle = ink2;
  g.strokeStyle = p.v("--md-line");
  g.lineWidth = 1;
  g.textBaseline = "middle";
  g.textAlign = "right";
  for (const db of [0, -20, -40, -60]) {
    g.beginPath();
    g.moveTo(L, Y(db));
    g.lineTo(w - R, Y(db));
    g.stroke();
    g.fillText(db === 0 ? "0" : `−${-db}`, L - 5, Y(db));
  }
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  const stp = tmax > 6 ? 2 : 1;
  for (let t = 0; t <= tmax; t += stp) g.fillText(`${t}s`, X(t), h - 6);
  const band = (Tb: number, dash: number[], fill: boolean, lw: number) => {
    const bd = E.build / 1000;
    g.beginPath();
    g.moveTo(X(0), Y(-60));
    g.lineTo(X(Math.max(bd, 0.004)), Y(0));
    g.lineTo(X(Math.min(tmax, Tb)), Y((-60 * Math.min(tmax, Tb)) / Tb));
    if (fill) {
      g.lineTo(X(Math.min(tmax, Tb)), Y(-60));
      g.closePath();
      g.fillStyle = rgba(col, 0.2);
      g.fill();
    }
    g.setLineDash(dash);
    g.strokeStyle = col;
    g.lineWidth = lw;
    g.stroke();
    g.setLineDash([]);
  };
  band(E.T * E.lowMult, [2, 3], false, 1.4);
  band(E.T * E.highMult, [7, 4], false, 1.4);
  band(E.T, [], true, 2.4);
  g.textAlign = "right";
  g.fillStyle = ink;
  g.fillText(`RT60 ${E.T.toFixed(1)} s`, w - R - 6, T + 12);
  g.fillStyle = ink2;
  g.fillText(`low ×${E.lowMult.toFixed(2)}  high ×${E.highMult.toFixed(2)}`, w - R - 6, T + 26);
  // Density: echo ticks along the mid curve.
  const nT = Math.round(8 + E.density * 30);
  g.fillStyle = rgba(col, 0.55);
  for (let i = 0; i < nT; i++) {
    const t = ((i + 0.5) / nT) * Math.min(tmax, E.T);
    g.fillRect(X(t), Y((-60 * t) / E.T) - 3 - Math.sin(i * 12.9898) * 2, 1, 5);
  }
  g.textAlign = "left";
  g.globalAlpha = 1;
}

/** The Plate (the artifact's `drawPlate`): the plate with Splash's rings around the drive and the
 *  dashed path to the pickup (the drive and the pickup are buttons over it), or the spring's coil
 *  and its decay. */
export function paintPlate(p: Paint, q: QuadReverb, on: boolean): void {
  const { g, w, h } = p;
  const E = rqEffective(q).plate;
  const pl = q.plate;
  const col = p.v(RQ_COLOURS[2]);
  const ink2 = p.v("--md-text-2");
  g.globalAlpha = on ? 1 : 0.45;
  g.font = mono(p);
  if (pl.spring) {
    const x0 = 22;
    const x1 = w - 22;
    const cy = h / 2;
    const n = 16;
    g.strokeStyle = col;
    g.lineWidth = 2;
    g.beginPath();
    for (let i = 0; i <= 400; i++) {
      const u = i / 400;
      const x = x0 + u * (x1 - x0);
      const y = cy + Math.sin(u * n * Math.PI * 2) * (h * 0.22) * (0.35 + 0.65 * Math.min(1, u * 8) * Math.min(1, (1 - u) * 8));
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.stroke();
    g.fillStyle = ink2;
    g.fillRect(x0 - 10, cy - 16, 10, 32);
    g.fillRect(x1, cy - 16, 10, 32);
    g.textAlign = "left";
    g.fillText(`spring · decay ${E.T.toFixed(1)} s`, 8, h - 6);
    g.globalAlpha = 1;
    return;
  }
  const G = plateGeom(w, h);
  const gr = g.createLinearGradient(G.x, G.y, G.x + G.pw, G.y + G.ph);
  gr.addColorStop(0, p.v("--md-surface-1"));
  gr.addColorStop(0.5, p.v("--md-surface-2"));
  gr.addColorStop(1, p.v("--md-surface-1"));
  g.fillStyle = gr;
  g.strokeStyle = ink2;
  g.lineWidth = 2;
  g.beginPath();
  if (g.roundRect) g.roundRect(G.x, G.y, G.pw, G.ph, 6);
  else g.rect(G.x, G.y, G.pw, G.ph);
  g.fill();
  g.stroke();
  const dx = G.x + pl.dx * G.pw;
  const dy = G.y + pl.dy * G.ph;
  const qx = G.x + pl.px * G.pw;
  const qy = G.y + pl.py * G.ph;
  g.strokeStyle = rgba(col, 0.35);
  g.lineWidth = 1;
  const rings = 3 + Math.round(pl.splash * 5);
  for (let i = 1; i <= rings; i++) {
    g.beginPath();
    g.arc(dx, dy, i * G.ph * 0.11, 0, 7);
    g.stroke();
  }
  g.setLineDash([3, 4]);
  g.strokeStyle = ink2;
  g.beginPath();
  g.moveTo(dx, dy);
  g.lineTo(qx, qy);
  g.stroke();
  g.setLineDash([]);
  g.fillStyle = ink2;
  g.textAlign = "left";
  g.fillText(`distance ${Math.hypot(pl.dx - pl.px, pl.dy - pl.py).toFixed(2)}`, 8, h - 6);
  g.globalAlpha = 1;
}

/** The Space (the artifact's `drawSpace`): the captured response's peaks, grey outside the trim
 *  and in the Space's colour inside it with the envelope applied; the trim handles, the 0 dB
 *  line, the envelope and its four dots; the response's name and length as trimmed. While its
 *  file is read, or when it is missing, the words say so. `keyed` rings the handle or dot the
 *  keys work on. */
export function paintSpace(p: Paint, sp: QuadReverb["space"], on: boolean, peaks: Float64Array | null, seconds: number, message: string, name: string, keyed: number | null): void {
  const { g, w, h } = p;
  const ink = p.v("--md-text");
  const ink2 = p.v("--md-text-2");
  const col = p.v(RQ_COLOURS[3]);
  const surface = p.v("--md-surface-1");
  g.font = mono(p);
  if (!peaks) {
    g.fillStyle = ink2;
    g.textAlign = "center";
    g.fillText(message, w / 2, h / 2);
    g.textAlign = "left";
    return;
  }
  g.globalAlpha = on ? 1 : 0.45;
  const n = peaks.length;
  const mid = h * 0.5;
  const amp = h * 0.42;
  const G = spaceGeom(w, h, sp);
  g.strokeStyle = p.v("--md-line");
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(0, mid);
  g.lineTo(w, mid);
  g.stroke();
  for (let x = 0; x < w; x++) {
    const i = Math.min(n - 1, Math.floor((x / w) * n));
    let a = peaks[i]!;
    const inside = x >= G.xs && x <= G.xe;
    if (inside) {
      g.fillStyle = rgba(ink2, 0.25);
      let r = Math.sqrt(a) * amp;
      g.fillRect(x, mid - r, 1, 2 * r);
      const u = (x - G.xs) / Math.max(1, G.xe - G.xs);
      a *= 10 ** (envDb(sp.env, u) / 20);
      r = Math.sqrt(a) * amp;
      g.fillStyle = col;
      g.fillRect(x, mid - r, 1, 2 * r);
    } else {
      const r = Math.sqrt(a) * amp;
      g.fillStyle = rgba(ink2, 0.2);
      g.fillRect(x, mid - r, 1, 2 * r);
    }
  }
  // The trim handles.
  for (const [k, x] of [[0, G.xs], [5, G.xe]] as const) {
    g.strokeStyle = ink;
    g.lineWidth = keyed === k ? 2.5 : 1.5;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, h);
    g.stroke();
    g.fillStyle = ink;
    g.fillRect(x - 4, 0, 8, 16);
  }
  // The envelope: the 0 dB line, the curve, the dots.
  g.setLineDash([2, 4]);
  g.strokeStyle = ink2;
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(G.xs, envY(h, 0));
  g.lineTo(G.xe, envY(h, 0));
  g.stroke();
  g.setLineDash([]);
  g.strokeStyle = ink;
  g.lineWidth = 1.6;
  g.beginPath();
  for (let i = 0; i <= 60; i++) {
    const u = i / 60;
    const x = G.xs + u * (G.xe - G.xs);
    const y = envY(h, envDb(sp.env, u));
    if (i) g.lineTo(x, y);
    else g.moveTo(x, y);
  }
  g.stroke();
  G.dots.forEach((d, k) => {
    g.fillStyle = surface;
    g.strokeStyle = ink;
    g.lineWidth = 2;
    g.beginPath();
    g.arc(d.x, d.y, keyed === k + 1 ? 7.5 : 5.5, 0, 7);
    g.fill();
    g.stroke();
  });
  g.fillStyle = ink2;
  g.textAlign = "left";
  g.fillText("+6 dB", 10, envY(h, 6) + 3);
  g.fillText("−24", 10, envY(h, -24) + 3);
  g.textAlign = "right";
  g.fillText(`${name} · ${(seconds * (sp.trimEnd - sp.trimStart)).toFixed(1)} s`, w - 6, h - 6);
  g.textAlign = "left";
  g.globalAlpha = 1;
}

/** The Balance pad (the artifact's `drawPad`): each corner's colour, the engine's name and share,
 *  and the puck. */
export function paintReverbPad(p: Paint, bal: QuadReverb["bal"]): void {
  const { g, w, h } = p;
  const cols = RQ_COLOURS.map((c) => p.v(c));
  const cx = [0, w, 0, w];
  const cy = [0, 0, h, h];
  for (let e = 0; e < 4; e++) {
    const gr = g.createRadialGradient(cx[e]!, cy[e]!, 0, cx[e]!, cy[e]!, w * 0.95);
    gr.addColorStop(0, rgba(cols[e]!, 0.5));
    gr.addColorStop(1, rgba(cols[e]!, 0));
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  }
  g.strokeStyle = p.v("--md-line");
  g.lineWidth = 1;
  g.setLineDash([3, 4]);
  g.beginPath();
  g.moveTo(w / 2, 0);
  g.lineTo(w / 2, h);
  g.moveTo(0, h / 2);
  g.lineTo(w, h / 2);
  g.stroke();
  g.setLineDash([]);
  const share = rqShares(bal);
  g.textBaseline = "top";
  for (let e = 0; e < 4; e++) {
    const right = e % 2 === 1;
    const bot = e >> 1 === 1;
    g.textAlign = right ? "right" : "left";
    const x = right ? w - 8 : 8;
    const y = bot ? h - 32 : 8;
    // A 75 % plum backdrop under the words, so they read over the corner's colour.
    const name = RQ_NAMES[e]!;
    const pct = `${Math.round(share[e]! * 100)}%`;
    g.font = mono(p);
    const pw0 = g.measureText(pct).width;
    g.font = sans(p);
    const bw = Math.max(g.measureText(name).width, pw0) + 8;
    g.fillStyle = rgba(p.v("--md-bg"), 0.75);
    g.fillRect(right ? x - bw + 4 : x - 4, y - 3, bw, 31);
    g.fillStyle = p.v("--md-text");
    g.fillText(name, x, bot ? y + 14 : y);
    g.fillStyle = p.v("--md-text-2");
    g.font = mono(p);
    g.fillText(pct, x, bot ? y : y + 14);
  }
  g.textBaseline = "alphabetic";
  g.textAlign = "left";
  const px = bal.x * w;
  const py = bal.y * h;
  g.fillStyle = p.v("--md-surface-1");
  g.strokeStyle = p.v("--md-text");
  g.lineWidth = 2.5;
  g.beginPath();
  g.arc(px, py, 13, 0, 7);
  g.fill();
  g.stroke();
  g.fillStyle = p.v("--md-text");
  g.beginPath();
  g.arc(px, py, 3.5, 0, 7);
  g.fill();
}

/** A territory's cumulative shares at each node in the priority order (the artifact's
 *  `cumNodes`): three rising boundaries. */
export function rqCumNodes(nodes: QuadReverb["age"], order: QuadReverb["order"]): number[][] {
  const c: number[][] = [[], [], []];
  for (let j = 0; j < nodes.length; j++) {
    let a = 0;
    for (let k = 0; k < 3; k++) {
      a += nodes[j]![order[k]!]!;
      c[k]![j] = a;
    }
  }
  return c;
}

/** The node's shares after boundary `k` moves to `v` between its neighbours (the artifact's
 *  territory drag, in the priority order), rounded to thousandths and summing to 1. */
export function rqMoveBoundary(nodes: QuadReverb["age"], order: QuadReverb["order"], k: number, j: number, v: number): QuadReverb["age"] {
  const cum = rqCumNodes(nodes, order);
  const col = [cum[0]![j]!, cum[1]![j]!, cum[2]![j]!];
  const lo = k > 0 ? col[k - 1]! : 0;
  const hi = k < 2 ? col[k + 1]! : 1;
  col[k] = Math.round(clamp(v, lo, hi) * 1000) / 1000;
  const a = Math.round(col[0]! * 1000) / 1000;
  const b = Math.round((col[1]! - col[0]!) * 1000) / 1000;
  const c = Math.round((col[2]! - col[1]!) * 1000) / 1000;
  const d = Math.max(0, Math.round((1 - a - b - c) * 1000) / 1000);
  const sh = [0, 0, 0, 0];
  sh[order[0]!] = a;
  sh[order[1]!] = b;
  sh[order[2]!] = c;
  sh[order[3]!] = d;
  return nodes.map((n, i) => (i === j ? (sh as unknown as typeof n) : n));
}

/** The territory graphs' padding (the artifact's `TP`). */
export const RTP = { l: 30, r: 10, t: 8, b: 20 } as const;
export const rtX = (w: number, u: number) => RTP.l + u * (w - RTP.l - RTP.r);
export const rtY = (h: number, v: number) => h - RTP.b - v * (h - RTP.t - RTP.b);
export const rtV = (h: number, y: number) => clamp((rtY(h, 0) - y) / (rtY(h, 0) - rtY(h, 1)), 0, 1);

/** A territory (the artifact's `drawTerrOne`): the engines stacked in the priority order, each in
 *  its colour; the three boundaries' nodes; while one is held or picked, the shares at its node. */
export function paintReverbTerritory(p: Paint, kind: "age" | "freq", nodes: QuadReverb["age"], order: QuadReverb["order"], hot: { readonly k: number; readonly j: number } | null): void {
  const { g, w, h } = p;
  const cols = RQ_COLOURS.map((c) => p.v(c));
  const cum = rqCumNodes(nodes, order);
  const fn = cum.map(pchip);
  const ns = 140;
  const bnd: number[][] = [];
  for (let i = 0; i <= ns; i++) {
    const u = i / ns;
    const c1 = clamp(fn[0]!(u), 0, 1);
    const c2 = clamp(Math.max(fn[1]!(u), c1), 0, 1);
    const c3 = clamp(Math.max(fn[2]!(u), c2), 0, 1);
    bnd.push([0, c1, c2, c3, 1]);
  }
  for (let k = 0; k < 4; k++) {
    g.beginPath();
    for (let i = 0; i <= ns; i++) {
      const x = rtX(w, i / ns);
      const y = rtY(h, bnd[i]![k + 1]!);
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    for (let i = ns; i >= 0; i--) g.lineTo(rtX(w, i / ns), rtY(h, bnd[i]![k]!));
    g.closePath();
    g.fillStyle = rgba(cols[order[k]!]!, 0.78);
    g.fill();
  }
  const surface = p.v("--md-surface-1");
  g.strokeStyle = surface;
  g.lineWidth = 1.5;
  for (let k = 1; k <= 3; k++) {
    g.beginPath();
    for (let i = 0; i <= ns; i++) {
      const x = rtX(w, i / ns);
      const y = rtY(h, bnd[i]![k]!);
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.stroke();
  }
  // Each band named where it is tallest between two nodes (colour is never the only cue), in
  // the background's plum over the band's colour.
  g.font = mono(p);
  g.textAlign = "center";
  g.fillStyle = p.v("--md-bg");
  const gap = ns / (nodes.length - 1);
  for (let k = 0; k < 4; k++) {
    let best = -1;
    let tall = 0;
    for (let i = 0; i <= ns; i++) {
      const off = i % gap;
      if (off < gap * 0.3 || off > gap * 0.7) continue;
      const t = rtY(h, bnd[i]![k]!) - rtY(h, bnd[i]![k + 1]!);
      if (t > tall) {
        tall = t;
        best = i;
      }
    }
    if (best >= 0 && tall >= 14) g.fillText(RQ_NAMES[order[k]!]!, rtX(w, best / ns), (rtY(h, bnd[best]![k]!) + rtY(h, bnd[best]![k + 1]!)) / 2 + 4);
  }
  g.fillStyle = p.v("--md-text-2");
  g.textBaseline = "alphabetic";
  RQ_TLAB[kind].forEach((t, j) => {
    g.textAlign = j === 0 ? "left" : j === 5 ? "right" : "center";
    g.fillText(t, rtX(w, j / 5) + (j === 0 ? -RTP.l + 4 : 0), h - 5);
  });
  g.textAlign = "right";
  g.fillText("100", RTP.l - 4, rtY(h, 1) + 8);
  g.fillText("0", RTP.l - 4, rtY(h, 0) + 3);
  const ink = p.v("--md-text");
  for (let k = 0; k < 3; k++) {
    for (let j = 0; j < cum[k]!.length; j++) {
      const x = rtX(w, j / (cum[k]!.length - 1));
      const y = rtY(h, cum[k]![j]!);
      const on = hot !== null && hot.k === k && hot.j === j;
      g.fillStyle = surface;
      g.strokeStyle = ink;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(x, y, on ? 7 : 4.5, 0, 7);
      g.fill();
      g.stroke();
    }
  }
  if (hot) {
    const sh = nodes[hot.j]!;
    g.font = mono(p);
    g.textAlign = "left";
    const t = RQ_NAMES.map((n, e) => `${n[0]} ${Math.round(sh[e]! * 100)}`).join("  ");
    const tw = g.measureText(t).width;
    g.fillStyle = rgba(surface, 0.9);
    g.fillRect(RTP.l + 4, RTP.t + 2, tw + 10, 18);
    g.fillStyle = ink;
    g.fillText(t, RTP.l + 9, RTP.t + 15);
  }
  g.textAlign = "left";
}

/** The stage's Song view (the artifact's `stageSong`): the input's spectrum in the text's grey and
 *  each engine's reverb over it in its colour, at its weight in the blend and the mix's wet
 *  gain, 64 dB down from the input's loudest band; 40 Hz at the bottom, 16 kHz at the top. Each
 *  column is centred on its sample. `span` is the samples across the canvas from the look's
 *  start. The playhead is drawn apart. */
export function paintStageSong(p: Paint, look: ReverbLook, q: QuadReverb, span: number): void {
  const { g, w, h } = p;
  const bg = rgbOf(p.v("--md-well"));
  g.fillStyle = `rgb(${bg[0]},${bg[1]},${bg[2]})`;
  g.fillRect(0, 0, w, h);
  const st = look.stage;
  if (!st || st.cols <= 0 || span <= 0) return;
  const NB = st.dry.length / st.cols;
  const F = st.cols;
  const wts = rqWeights(q);
  const wg = Math.sin((q.neg.mix * Math.PI) / 2);
  const dryC = rgbOf(p.v("--md-text-2"));
  const ec = RQ_COLOURS.map((c) => rgbOf(p.v(c)));
  let mapMax = 0;
  for (let i = 0; i < st.dry.length; i++) if (st.dry[i]! > mapMax) mapMax = st.dry[i]!;
  const lo = 10 * Math.log10(mapMax + 1e-20) - 64;
  const off = document.createElement("canvas");
  off.width = F;
  off.height = NB;
  const ctx = off.getContext("2d");
  if (!ctx) return;
  const im = ctx.createImageData(F, NB);
  const dat = im.data;
  for (let m = 0; m < F; m++) {
    for (let b = 0; b < NB; b++) {
      const i = m * NB + b;
      const pix = ((NB - 1 - b) * F + m) * 4;
      let R = bg[0];
      let G = bg[1];
      let B = bg[2];
      const dd = (10 * Math.log10(st.dry[i]! + 1e-20) - lo) / 64;
      if (dd > 0) {
        const v = clamp(dd, 0, 1) ** 1.5 * 0.75;
        R += dryC[0] * v;
        G += dryC[1] * v;
        B += dryC[2] * v;
      }
      for (let e = 0; e < 4; e++) {
        if (wts[e]! < 1e-4) continue;
        const en = st.stems[e]![i]! * wts[e]! * wts[e]! * wg * wg;
        const a = (10 * Math.log10(en + 1e-20) - lo) / 64;
        if (a > 0) {
          const v = clamp(a, 0, 1) ** 1.5;
          R += ec[e]![0] * v * 0.9;
          G += ec[e]![1] * v * 0.9;
          B += ec[e]![2] * v * 0.9;
        }
      }
      dat[pix] = R > 255 ? 255 : R;
      dat[pix + 1] = G > 255 ? 255 : G;
      dat[pix + 2] = B > 255 ? 255 : B;
      dat[pix + 3] = 255;
    }
  }
  ctx.putImageData(im, 0, 0);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  const x0 = ((-0.5 * st.step) / span) * w;
  const x1 = (((F - 0.5) * st.step) / span) * w;
  g.drawImage(off, x0, 0, x1 - x0, h);
  g.font = mono(p);
  g.fillStyle = rgba(p.v("--md-text"), 0.45);
  g.textBaseline = "alphabetic";
  g.textAlign = "left";
  g.fillText("16k", 4, 12);
  g.fillText("1k", 4, h * 0.5 + 4);
  g.fillText("40", 4, h - 4);
}

/** The stage's Impulse view (the artifact's `stageImpulse`): each engine's energy over age at its
 *  weight in the blend, and their total dashed, against 0 to −80 dB of the total's loudest, 5 ms
 *  to 20 s on a log axis. */
export function paintStageImpulse(p: Paint, look: ReverbLook, q: QuadReverb): void {
  const { g, w, h } = p;
  const bg = rgbOf(p.v("--md-well"));
  g.fillStyle = `rgb(${bg[0]},${bg[1]},${bg[2]})`;
  g.fillRect(0, 0, w, h);
  const cur = look.report.impulse;
  if (cur.length < 4) return;
  const wts = rqWeights(q);
  const NBn = cur[0]!.length;
  const L = 38;
  const R = 10;
  const T = 10;
  const B = 22;
  const pw = w - L - R;
  const ph = h - T - B;
  if (pw <= 0 || ph <= 0 || NBn === 0) return;
  const tot = new Float64Array(NBn);
  let mx = 1e-20;
  for (let e = 0; e < 4; e++) for (let b = 0; b < NBn; b++) tot[b]! += cur[e]![b]! * wts[e]! * wts[e]!;
  for (let b = 0; b < NBn; b++) mx = Math.max(mx, tot[b]!);
  const X = (u: number) => L + u * pw;
  const Y = (db: number) => T + clamp(-db / 80, 0, 1) * ph;
  const db = (v: number) => 10 * Math.log10(v / mx + 1e-12);
  const ink = p.v("--md-text");
  g.font = mono(p);
  g.strokeStyle = rgba(ink, 0.12);
  g.fillStyle = rgba(ink, 0.5);
  g.lineWidth = 1;
  g.textAlign = "right";
  g.textBaseline = "middle";
  for (const d of [0, -20, -40, -60, -80]) {
    g.beginPath();
    g.moveTo(L, Y(d));
    g.lineTo(w - R, Y(d));
    g.stroke();
    g.fillText(d === 0 ? "0" : `−${-d}`, L - 5, Y(d));
  }
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  for (const [t, s] of [[0.005, "5 ms"], [0.02, "20 ms"], [0.1, "0.1 s"], [0.5, "0.5 s"], [2, "2 s"], [10, "10 s"]] as const) {
    const u = Math.log(t / 0.005) / Math.log(4000);
    g.fillText(s, X(u), h - 5);
    g.beginPath();
    g.moveTo(X(u), T);
    g.lineTo(X(u), T + ph);
    g.stroke();
  }
  // Each curve in its engine's colour, named at its peak, so colour is never the only cue (the
  // artifact colours them only).
  const peaks: { e: number; x: number; y: number }[] = [];
  for (let e = 0; e < 4; e++) {
    if (wts[e]! < 1e-4) continue;
    g.beginPath();
    let best = -1;
    let by = Infinity;
    for (let b = 0; b < NBn; b++) {
      const x = X((b + 0.5) / NBn);
      const y = Y(db(cur[e]![b]! * wts[e]! * wts[e]!));
      if (y < by) {
        by = y;
        best = b;
      }
      if (b) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.strokeStyle = p.v(RQ_COLOURS[e]!);
    g.lineWidth = 2;
    g.stroke();
    if (best >= 0 && by < T + ph) peaks.push({ e, x: X((best + 0.5) / NBn), y: by });
  }
  g.beginPath();
  for (let b = 0; b < NBn; b++) {
    const x = X((b + 0.5) / NBn);
    const y = Y(db(tot[b]!));
    if (b) g.lineTo(x, y);
    else g.moveTo(x, y);
  }
  g.strokeStyle = rgba(ink, 0.9);
  g.setLineDash([5, 4]);
  g.lineWidth = 1.5;
  g.stroke();
  g.setLineDash([]);
  // The names, above each peak, nudged apart where two peaks meet.
  g.font = `600 11px ${p.v("--md-sans")}`;
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  const placed: { x: number; y: number }[] = [];
  for (const k of peaks.sort((a, b) => a.y - b.y)) {
    let y = Math.max(T + 11, k.y - 6);
    while (placed.some((o) => Math.abs(o.x - k.x) < 52 && Math.abs(o.y - y) < 13)) y += 13;
    placed.push({ x: k.x, y });
    const x = clamp(k.x, L + 24, w - R - 24);
    g.fillStyle = p.v(RQ_COLOURS[k.e]!);
    g.fillText(RQ_NAMES[k.e]!, x, y);
  }
  g.textAlign = "left";
}
