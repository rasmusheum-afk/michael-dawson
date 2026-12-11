// PAN+'s three cards, after the owner's PAN+ artifact: the Mono bounce (the fold view, Fold and
// Keep level), the Stereo mix (the goniometer, Pan or Balance, the left and right gains, Mid /
// Side, the pan law) and Binaural (the scene from above with the channel's handles and the
// others', the height strip, the ear curves, the blend, the dials and Detail, and Motion). A card
// whose bounce is not heard now is dimmed and says why. Each dial previews while it moves and is
// one step when it lets go; ⌘ moves it alone, outside Link; ⌥ is fine.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import {
  beatAt, beatTime, isStereoChannel, placeAt, placeOf, positionOf, setMotionPass, setPan, setPanPlus, setPanPlusPosition, setPanPlusWidth, setPlace, PAIR_SPREAD, PAN,
  type Edit, type OutFormat, type PanPlus, type Place, type PlacePoint, type Project, type Track,
} from "@md/project";
import { automated } from "./automated.ts";
import { PanKnob, type KnobProps } from "./PanKnob.tsx";
import { distR, paintCurve, paintElev, paintFold, paintGonio, paintScene, paintTri, rDist, sceneHandles, spot, triCorners, DIST_MAX, DIST_MIN, type SceneChannel } from "./panPaint.ts";
import { angFmt, chain, clamp, foldW, pct, posFmt, sgn, useCanvas, wrap180, FORMAT_NAME } from "./panKit.ts";
import type { WinProps } from "./windows.tsx";
import type { PanView } from "./Desk.tsx";

/** What the cards share: the window's props, the channel as committed (`t`) and as shown with a
 *  drag's preview (`tq` in `q`), and how a dial previews and makes its step. */
export interface PanCtx {
  readonly p: WinProps;
  readonly t: Track;
  readonly q: Project;
  readonly tq: Track;
  readonly pp: PanPlus;
  readonly stereo: boolean;
  readonly format: OutFormat;
  readonly view: PanView | null;
  /** The channel's colour variable, such as --md-hue-3. */
  readonly hue: string;
  /** Loudness by direction around the head (24 sectors of 15°) and in the head. */
  readonly sectors: Float64Array;
  /** Show a project as it would be while a control moves (heard and drawn), or none. */
  show(project: Project | null): void;
  /** A dial's preview and its one step, named `${name} · Pan+ · channel`. With `rest`, the
   *  preview plays the resting place (no recorded pass), so the hand is heard. */
  dial(name: string, make: (x: Project, v: number, alone: boolean) => Edit, rest?: boolean): Pick<KnobProps, "onPreview" | "onCommit">;
  /** Switch the window to another channel. */
  select(id: string): void;
}

const round2 = (x: number) => Math.round(x * 100) / 100;
const xFmt = (v: number) => `×${v.toFixed(2)}`;

/** The project with the channel's recorded pass off: a preview plays the resting place, so the
 *  stand-in follows the hand. */
export function resting(p: Project, id: string): Project {
  const t = p.tracks.find((x) => x.id === id);
  if (!t || positionOf(t).active < 0) return p;
  const r = setMotionPass(p, id, -1);
  return r.ok ? r.project : p;
}

function CardHead(p: { f: "M" | "S" | "B"; title: string; note: string }) {
  return (
    <div className="md-pp-fh">
      <span className="md-pp-ft md-pp-big" data-t={p.f} aria-hidden="true">{p.f}</span>
      <h3>{p.title}</h3>
      <span className="md-pp-fnote">{p.note}</span>
    </div>
  );
}

// ---- Mono bounce ----

export function MonoCard({ c, active, note }: { c: PanCtx; active: boolean; note: string }) {
  const { p, tq, pp, stereo, view } = c;
  const o = view?.overview ?? null;
  const fig = o?.channels.get(tq.id) ?? null;
  const corr = fig?.corr ?? null;
  const [wl, wr] = foldW(pp.fold);
  const kg = pp.keep ? (view?.keep ?? 1) : 1;
  const at = o && o.length > 0 ? clamp((view?.playhead ?? 0) / o.length, 0, 1) : 0;
  const ref = useCanvas((g, w, h, v) => paintFold(g, w, h, v, { stereo, wl, wr, kg, corr, at, colour: v(c.hue) }), [stereo, wl, wr, kg, corr, at, c.hue]);
  let ro = "";
  if (stereo && corr && corr.length) {
    let m = 0;
    let lo = 1;
    for (const r of corr) {
      m += r;
      if (r < lo) lo = r;
    }
    m /= corr.length;
    ro = `Source correlation ${m.toFixed(2)}${lo < 0 ? ". Parts of it fold with a loss." : ". Folds without cancelling."}`;
  }
  return (
    <section className={`md-pp-card${active ? "" : " md-pp-inactive"}`} data-f="mono" data-guide="pan-mono-card" aria-label={`Mono bounce, ${note}`}>
      <CardHead f="M" title="Mono bounce" note={note} />
      <p className="md-pp-sub">Where a stereo channel leans when the left and right channels collapse into one.</p>
      {stereo ? (
        <>
          <canvas ref={ref} className="md-pp-cv md-pp-h110" role="img" aria-label="Fold-down weights and left/right correlation over time" data-guide="pan-fold" />
          <p className="md-pp-ro">{ro}</p>
          <div className="md-pp-knobs">
            <PanKnob label="Fold" tag="M" value={pp.fold} min={-1} max={1} step={0.01} bi def={0} fmt={posFmt} {...c.dial("Fold", (x, v, alone) => setPanPlusPosition(x, tq.id, "fold", v, alone))} />
          </div>
          <div className="md-pp-crow">
            <button
              className="md-pp-btn md-pp-sm"
              aria-pressed={pp.keep}
              title="Lifts the folded channel back up when out-of-phase content cancels in the sum (at most +6 dB)"
              onClick={() => p.onEdit(`Keep level ${pp.keep ? "off" : "on"} · Pan+ · ${tq.name}`, (x) => setPanPlus(x, tq.id, { keep: !pp.keep }))}
            >
              Keep level
            </button>
          </div>
        </>
      ) : (
        <p className="md-pp-cnote" data-testid="pan-mono">A mono source has no position in a mono bounce: only its level counts.</p>
      )}
    </section>
  );
}

// ---- Stereo mix ----

const LAWS = [3, 4.5, 6] as const;

export function StereoCard({ c, active, note }: { c: PanCtx; active: boolean; note: string }) {
  const { p, t, tq, pp, stereo, view } = c;
  const fig = view?.overview?.channels.get(tq.id) ?? null;
  const scope = view?.scope ?? null;
  const ref = useCanvas((g, w, h, v) => paintGonio(g, w, h, v, { scope, peak: fig?.peak ?? 0, sums: fig, colour: v(c.hue) }), [scope, fig, c.hue]);
  // Pan (a mono channel) and Balance (a stereo one) are the strip's pan: its lane drives them, and
  // armed and playing, moving them rides it.
  const [live, setLive] = useState<number | null>(null);
  const a = automated(p, t, PAN, live);
  const panValue = live ?? (a.automated ? a.value : tq.pan);
  const panDial: Pick<KnobProps, "onPreview" | "onCommit"> = {
    onPreview: (x, alone) => {
      setLive(x);
      if (a.riding) return p.onRide(a.key, x);
      if (x === null) return c.show(null);
      const r = setPan(p.project, t.id, x, alone);
      if (r.ok) c.show(r.project);
    },
    onCommit: (x, alone) => {
      // A ride is kept when playback stops; letting go glides back to the lane.
      if (!a.riding) p.onEdit(`${stereo ? "Balance" : "Pan"} · ${t.name}`, (q) => setPan(q, t.id, x, alone));
    },
  };
  const rho = fig ? fig.lr / Math.sqrt(fig.ll * fig.rr + 1e-18) : null;
  const gain = (v: number) => `${sgn(v, 1)} dB`;
  return (
    <section className={`md-pp-card${active ? "" : " md-pp-inactive"}`} data-f="stereo" data-guide="pan-stereo-card" aria-label={`Stereo mix, ${note}`}>
      <CardHead f="S" title="Stereo mix" note={note} />
      <p className="md-pp-sub">A pan dial for a mono source; left and right gains plus a mid/side balance for a stereo one.</p>
      <canvas ref={ref} className="md-pp-cv md-pp-h150" role="img" aria-label="Goniometer and left, right, mid and side levels" data-guide="pan-gonio" />
      <p className="md-pp-ro">{rho === null ? "" : `Correlation ${rho.toFixed(2)}${rho < 0 ? ". Out-of-phase content folds with a loss." : rho < 0.3 ? ". Wide." : ". Mostly centred."}`}</p>
      <div className="md-pp-knobs">
        <PanKnob label={stereo ? "Balance" : "Pan"} tag="S" value={panValue} min={-1} max={1} step={0.01} bi def={0} fmt={posFmt} note={a.words} className={a.className} onPointerDownCapture={a.capture} {...panDial} />
        {stereo && (
          <>
            <PanKnob label="Left gain" tag="S" value={pp.gl} min={-24} max={6} step={0.5} def={0} fmt={gain} {...c.dial("Left gain", (x, v, alone) => setPanPlusPosition(x, tq.id, "gl", v, alone))} />
            <PanKnob label="Right gain" tag="S" value={pp.gr} min={-24} max={6} step={0.5} def={0} fmt={gain} {...c.dial("Right gain", (x, v, alone) => setPanPlusPosition(x, tq.id, "gr", v, alone))} />
            <PanKnob label="Mid / Side" tag="S" value={pp.ms} min={-1} max={1} step={0.01} bi def={0} fmt={(v) => (Math.abs(v) < 0.03 ? "Even" : `${v < 0 ? "Mid" : "Side"} ${Math.round(Math.abs(v) * 100)}%`)} {...c.dial("Mid / Side", (x, v, alone) => setPanPlusWidth(x, tq.id, "ms", v, alone))} />
          </>
        )}
      </div>
      {!stereo && (
        <div className="md-pp-crow">
          <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Pan law" data-guide="pan-law">
            {LAWS.map((l) => (
              <button key={l} aria-pressed={pp.law === l} onClick={() => pp.law !== l && p.onEdit(`Pan law −${l} dB · Pan+ · ${tq.name}`, (x) => setPanPlus(x, tq.id, { law: l }))}>−{l} dB</button>
            ))}
          </div>
          <span className="md-pp-cnote">pan law</span>
        </div>
      )}
    </section>
  );
}

// ---- Binaural ----

const STATE_TEXT = {
  hatched: "Out of date: this channel plays the stand-in, a preview of the time and level differences between the ears, until its render is ready.",
  progress: "Rendering binaural… the stand-in plays meanwhile.",
  outlined: "Draft binaural render playing; the final is on its way.",
  solid: "Binaural render ready.",
} as const;

export function BinauralCard({ c, active, note, zero }: { c: PanCtx; active: boolean; note: string; zero: boolean }) {
  const { p, t, q, tq, pp, stereo, view } = c;
  const [motion, setMotion] = useState(false);
  // The puck while Motion records (the session follows the hand; the project does not change).
  const [livePlace, setLivePlace] = useState<Place | null>(null);
  const pos = positionOf(tq);
  const path = view?.path ?? [];
  const moving = pos.active >= 0;
  const rec = view?.recording ?? null;
  const here: Place = livePlace ?? (moving ? placeAt(path, view?.playhead ?? 0) : placeOf(tq));
  const spread = stereo ? pp.spread : null;

  // ---- the scene ----
  const others: SceneChannel[] = q.tracks.filter((x) => x.id !== t.id).map((x) => ({
    id: x.id,
    az: placeOf(x).az,
    dist: placeOf(x).dist,
    spread: isStereoChannel(q, x) ? (x.panPlus?.spread ?? PAIR_SPREAD) : null,
    colour: `--md-hue-${x.hue % 8}`,
    muted: x.mute,
  }));
  const meOf = (colour: string): SceneChannel => ({ id: t.id, az: here.az, dist: here.dist, spread, colour, muted: tq.mute });
  const othersKey = others.map((o) => `${o.id}:${o.az}:${o.dist}:${o.spread}:${o.colour}:${o.muted}`).join("|");
  const scene = useCanvas((g, w, h, v) => {
    paintScene(g, w, h, v, { me: meOf(v(c.hue)), others: others.map((o) => ({ ...o, colour: v(o.colour) })), sectors: c.sectors, zero, armed: motion });
    // The pass playing (dashed) and the take being recorded, with a dot at every beat.
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) / 2 - 16;
    const xy = (pl: Place) => spot(cx, cy, pl.az, distR(pl.dist, R));
    const drawPath = (pts: readonly PlacePoint[], colour: string, dash: number[]) => {
      if (pts.length < 2) return;
      g.strokeStyle = colour;
      g.lineWidth = 1.5;
      g.setLineDash(dash);
      g.beginPath();
      const a0 = pts[0]!.at;
      const a1 = pts[pts.length - 1]!.at;
      const steps = Math.min(400, Math.max(2, pts.length * 4));
      for (let i = 0; i <= steps; i++) {
        const [x, y] = xy(placeAt(pts, a0 + ((a1 - a0) * i) / steps));
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = colour;
      const b0 = Math.ceil(beatAt(p.project, a0));
      for (let b = b0; b < b0 + 2000; b++) {
        const tb = beatTime(p.project, b);
        if (tb > a1) break;
        const [x, y] = xy(placeAt(pts, tb));
        g.beginPath();
        g.arc(x, y, 1.8, 0, Math.PI * 2);
        g.fill();
      }
    };
    if (moving) drawPath(path, v("--md-text-3"), [4, 3]);
    if (rec && rec.length) drawPath(rec, v("--md-amber"), []);
  }, [here.az, here.dist, spread, othersKey, c.sectors, zero, motion, moving, moving ? path : null, rec, rec?.length, c.hue, tq.mute, p.project]);

  const geo = () => {
    const cv = scene.current!;
    const w = cv.clientWidth;
    const h = cv.clientHeight;
    return { cx: w / 2, cy: h / 2, R: Math.min(w, h) / 2 - 16 };
  };
  const drag = useRef<{ k: "l" | "r" | "c"; recording: boolean; edit: ((x: Project) => Edit) | null } | null>(null);
  const sceneApply = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d) return;
    const b = e.currentTarget.getBoundingClientRect();
    const { cx, cy, R } = geo();
    const dx = e.clientX - b.left - cx;
    const dy = e.clientY - b.top - cy;
    const raw = wrap180((Math.atan2(dx, -dy) * 180) / Math.PI);
    // ⇧ keeps the distance; ⌥ places to a tenth of a degree; ⌘ moves the angle alone, outside Link.
    const dist = e.shiftKey ? here.dist : round2(rDist(Math.hypot(dx, dy), R));
    const alone = e.metaKey || e.ctrlKey;
    if (d.k === "c") {
      const az = e.altKey ? Math.round(raw * 10) / 10 : Math.round(raw);
      if (d.recording) {
        const pl = { az, el: here.el, dist };
        setLivePlace(pl);
        p.onMotion?.(t.id, pl);
        return;
      }
      d.edit = (x) => chain(x, [(y) => setPanPlusPosition(y, t.id, "az", az, alone), (y) => setPlace(y, t.id, { dist })]);
    } else {
      const s = clamp(Math.round(2 * Math.abs(wrap180(raw - placeOf(t).az))), 0, 120);
      d.edit = (x) => chain(x, e.shiftKey ? [(y) => setPanPlusWidth(y, t.id, "spread", s, alone)] : [(y) => setPanPlusWidth(y, t.id, "spread", s, alone), (y) => setPlace(y, t.id, { dist })]);
    }
    const r = d.edit(resting(p.project, t.id));
    if (r.ok) c.show(r.project);
  };
  const sceneDown = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const b = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - b.left;
    const y = e.clientY - b.top;
    const { cx, cy, R } = geo();
    let best: "l" | "r" | "c" | null = null;
    let bd = 20;
    for (const hd of sceneHandles(cx, cy, R, meOf(""))) {
      const dd = Math.hypot(hd.x - x, hd.y - y);
      if (dd < bd) {
        bd = dd;
        best = hd.k;
      }
    }
    if (!best) {
      // A click on another channel's dot switches the window to it.
      let ob: string | null = null;
      let od = 16;
      for (const o of others) {
        for (const s of o.spread !== null ? [-1, 1] : [0]) {
          const [px, py] = spot(cx, cy, o.az + (s * (o.spread ?? 0)) / 2, distR(o.dist, R));
          const dd = Math.hypot(px - x, py - y);
          if (dd < od) {
            od = dd;
            ob = o.id;
          }
        }
      }
      if (ob) {
        e.preventDefault();
        c.select(ob);
        return;
      }
      best = "c";
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus({ preventScroll: true });
    drag.current = { k: best, recording: best === "c" && motion && !!view?.playing, edit: null };
    sceneApply(e);
    e.preventDefault();
  };
  const sceneUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.recording) {
      setLivePlace(null);
      p.onMotion?.(t.id, null);
      return;
    }
    c.show(null);
    const edit = d.edit;
    if (edit) p.onEdit(`${d.k === "c" ? "Place" : "Spread"} · Pan+ · ${t.name}`, edit);
  };
  // ←/→ turn 3° (⇧ 15°, ⌥ 1°), ↑ nearer and ↓ further by a tenth, Home ahead; one step a press.
  const sceneKey = (e: KeyboardEvent<HTMLCanvasElement>) => {
    const alone = e.metaKey || e.ctrlKey;
    const base = placeOf(t);
    const step = e.shiftKey ? 15 : e.altKey ? 1 : 3;
    let edit: ((x: Project) => Edit) | null = null;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const az = wrap180(base.az + (e.key === "ArrowRight" ? step : -step));
      edit = (x) => setPanPlusPosition(x, t.id, "az", az, alone);
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const dist = round2(clamp(e.key === "ArrowUp" ? base.dist / 1.1 : base.dist * 1.1, DIST_MIN, DIST_MAX));
      edit = (x) => setPlace(x, t.id, { dist });
    } else if (e.key === "Home") edit = (x) => setPanPlusPosition(x, t.id, "az", 0, alone);
    if (!edit) return;
    e.preventDefault();
    e.stopPropagation();
    p.onEdit(`Place · Pan+ · ${t.name}`, edit);
  };

  // ---- the height strip ----
  const elev = useCanvas((g, w, h, v) => paintElev(g, w, h, v, { el: here.el, colour: v(c.hue) }), [here.el, c.hue]);
  const elevDrag = useRef<number | null>(null);
  const elevAt = (e: RPointerEvent<HTMLCanvasElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    return Math.round(90 - clamp((e.clientY - b.top - 8) / (b.height - 16), 0, 1) * 130);
  };
  const elevShow = (el: number) => {
    elevDrag.current = el;
    const r = setPlace(resting(p.project, t.id), t.id, { el });
    if (r.ok) c.show(r.project);
  };
  const elevKey = (e: KeyboardEvent<HTMLCanvasElement>) => {
    const s = e.shiftKey ? 10 : e.altKey ? 1 : 2;
    const el0 = placeOf(t).el;
    const el = e.key === "ArrowUp" ? clamp(el0 + s, -40, 90) : e.key === "ArrowDown" ? clamp(el0 - s, -40, 90) : e.key === "Home" ? 0 : null;
    if (el === null) return;
    e.preventDefault();
    e.stopPropagation();
    if (el !== el0) p.onEdit(`Height · Pan+ · ${t.name}`, (x) => setPlace(x, t.id, { el }));
  };

  // ---- the ear curves ----
  const meta = view?.meta ?? null;
  const curve = useCanvas((g, w, h, v) => {
    if (meta) paintCurve(g, w, h, v, { ild: meta.ild, col: meta.col, colour: v(c.hue) });
  }, [meta, c.hue]);
  const iacc = view?.iacc ?? null;

  // ---- the blend ----
  const bl = pp.blend;
  const bn = bl.m + bl.s + bl.b || 1;
  const blend = { m: bl.m / bn, s: bl.s / bn, b: bl.b / bn };
  const tri = useCanvas((g, w, h, v) => {
    if (stereo) paintTri(g, w, h, v, { ...blend, colour: v(c.hue) });
  }, [stereo, blend.m, blend.s, blend.b, c.hue]);
  const triDrag = useRef<{ m: number; s: number; b: number } | null>(null);
  const triAt = (e: RPointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const P = triCorners(r.width, r.height);
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const [ax, ay] = P.m;
    const [bx, by] = P.s;
    const [cx, cy] = P.b;
    const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    const m0 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d;
    const s0 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d;
    const m = Math.max(0, m0);
    const s = Math.max(0, s0);
    const b = Math.max(0, 1 - m0 - s0);
    const n = m + s + b || 1;
    return { m: round2(m / n), s: round2(s / n), b: round2(b / n) };
  };
  const triShow = (x: { m: number; s: number; b: number }) => {
    triDrag.current = x;
    const r = setPanPlus(p.project, t.id, { blend: x });
    if (r.ok) c.show(r.project);
  };
  const triKey = (e: KeyboardEvent<HTMLCanvasElement>) => {
    const k = 0.05;
    let dm = 0;
    let ds = 0;
    let db = 0;
    if (e.key === "ArrowRight") [db, ds] = [k, -k];
    else if (e.key === "ArrowLeft") [ds, db] = [k, -k];
    else if (e.key === "ArrowUp") [dm, ds, db] = [k, -k / 2, -k / 2];
    else if (e.key === "ArrowDown") [dm, ds, db] = [-k, k / 2, k / 2];
    else return;
    e.preventDefault();
    e.stopPropagation();
    const m = Math.max(0, blend.m + dm);
    const s = Math.max(0, blend.s + ds);
    const b = Math.max(0, blend.b + db);
    const n = m + s + b || 1;
    const x = { m: round2(m / n), s: round2(s / n), b: round2(b / n) };
    p.onEdit(`Blend · Pan+ · ${t.name}`, (y) => setPanPlus(y, t.id, { blend: x }));
  };
  const triWords = `Mono ${pct(blend.m)} · Stereo ${pct(blend.s)} · Binaural ${pct(blend.b)}`;
  // The amount in the head (a mono channel): heard at once, one step when the hand lets go or
  // 300 ms after the last key.
  const [liveT, setLiveT] = useState<number | null>(null);
  const tTimer = useRef<number | null>(null);
  const tDown = useRef(false);
  const tCommit = (v: number) => {
    if (tTimer.current !== null) window.clearTimeout(tTimer.current);
    tTimer.current = null;
    setLiveT(null);
    c.show(null);
    // Compared with the amount as committed: the preview already shows `v`.
    if (v !== t.panPlus?.t) p.onEdit(`Binaural amount · Pan+ · ${t.name}`, (x) => setPanPlus(x, t.id, { t: v }));
  };
  useEffect(() => () => {
    if (tTimer.current !== null) window.clearTimeout(tTimer.current);
  }, []);

  const state = view?.state ?? null;
  const dragging = drag.current !== null && !drag.current.recording;
  const set = (name: string, patch: (v: number) => Partial<PanPlus>) => c.dial(name, (x, v) => setPanPlus(x, tq.id, patch(v)));
  const anchor = Math.max(40, pp.anchor);
  const id = `pp-${t.id}`;
  return (
    <section className={`md-pp-card md-pp-bin${active ? "" : " md-pp-inactive"}`} data-f="bin" data-guide="pan-bin-card" aria-label={`Binaural, ${note}`}>
      <CardHead f="B" title="Binaural" note={note} />
      <p className="md-pp-sub">Places the channel around the head with a time difference, a level difference and the filtering of an ear. Use headphones.</p>
      <div className="md-pp-bwrap">
        <div className="md-pp-scenebox">
          <canvas
            ref={scene}
            className="md-pp-cv md-pp-scene"
            tabIndex={0}
            role="application"
            data-pp-ctl=""
            data-guide="pan-scene"
            data-testid="pan-scene"
            aria-label={`Binaural scene seen from above, ${t.name}: ${angFmt(here.az)}, ${here.dist.toFixed(1)} m${spread !== null ? `, spread ${spread}°` : ""}. Drag the puck to place the channel${spread !== null ? ", its L and R handles to spread it" : ""}. Left and right arrows turn it 3 degrees, with Shift 15 and Option 1; up nearer, down further; Home ahead.`}
            onPointerDown={sceneDown}
            onPointerMove={(e) => drag.current && sceneApply(e)}
            onPointerUp={sceneUp}
            onPointerCancel={sceneUp}
            onKeyDown={sceneKey}
          />
          <div className="md-pp-elevw">
            <canvas
              ref={elev}
              className="md-pp-cv"
              tabIndex={0}
              role="slider"
              data-pp-ctl=""
              data-guide="pan-elev"
              aria-label={`Height, ${t.name}`}
              aria-valuemin={-40}
              aria-valuemax={90}
              aria-valuenow={Math.round(here.el)}
              aria-valuetext={`${sgn(here.el, 0)}°`}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                e.currentTarget.focus({ preventScroll: true });
                elevShow(elevAt(e));
                e.preventDefault();
              }}
              onPointerMove={(e) => elevDrag.current !== null && elevShow(elevAt(e))}
              onPointerUp={() => {
                const el = elevDrag.current;
                elevDrag.current = null;
                if (el === null) return;
                c.show(null);
                if (el !== placeOf(t).el) p.onEdit(`Height · Pan+ · ${t.name}`, (x) => setPlace(x, t.id, { el }));
              }}
              onPointerCancel={() => {
                elevDrag.current = null;
                c.show(null);
              }}
              onKeyDown={elevKey}
            />
          </div>
        </div>
        <div className="md-pp-bside">
          <canvas ref={curve} className="md-pp-cv md-pp-h120" role="img" aria-label="Level difference between the ears and colour, by frequency" data-guide="pan-curve" />
          <p className="md-pp-ro">
            {meta && (
              <>
                <b>Time</b> {Math.abs(meta.itdUs) < 1 ? "0" : `${meta.itdUs > 0 ? "right" : "left"} ${Math.round(Math.abs(meta.itdUs))}`} µs · <b>Level</b> solid, left minus right dB · <b>Colour</b> dashed · <b>Front/back</b> {meta.fbc.toFixed(1)} dB
                {iacc !== null && <> · <b>Ear correlation</b> {iacc.toFixed(2)}</>}
              </>
            )}
          </p>
          <div className="md-pp-blend" data-guide="pan-blend">
            {!stereo ? (
              <div className="md-pp-blm">
                <label htmlFor={`${id}-t`} className="md-pp-cnote">In the head</label>
                <input
                  id={`${id}-t`}
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={liveT ?? pp.t}
                  aria-valuetext={`${pct(liveT ?? pp.t)} binaural`}
                  onPointerDown={() => (tDown.current = true)}
                  onPointerUp={(e) => {
                    tDown.current = false;
                    tCommit(Number(e.currentTarget.value));
                  }}
                  onChange={(e) => {
                    const v = Number(e.currentTarget.value);
                    setLiveT(v);
                    const r = setPanPlus(p.project, t.id, { t: v });
                    if (r.ok) c.show(r.project);
                    if (tDown.current) return;
                    if (tTimer.current !== null) window.clearTimeout(tTimer.current);
                    tTimer.current = window.setTimeout(() => tCommit(v), 300);
                  }}
                />
                <span className="md-pp-cnote">Binaural</span>
              </div>
            ) : (
              <div className="md-pp-bls">
                <canvas
                  ref={tri}
                  className="md-pp-cv md-pp-tri"
                  tabIndex={0}
                  role="application"
                  data-pp-ctl=""
                  aria-label={`Blend of mono, stereo and binaural elements: ${triWords}. Arrow keys move the puck.`}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    e.currentTarget.focus({ preventScroll: true });
                    triShow(triAt(e));
                    e.preventDefault();
                  }}
                  onPointerMove={(e) => triDrag.current && triShow(triAt(e))}
                  onPointerUp={() => {
                    const x = triDrag.current;
                    triDrag.current = null;
                    if (!x) return;
                    c.show(null);
                    p.onEdit(`Blend · Pan+ · ${t.name}`, (y) => setPanPlus(y, t.id, { blend: x }));
                  }}
                  onPointerCancel={() => {
                    triDrag.current = null;
                    c.show(null);
                  }}
                  onKeyDown={triKey}
                />
                <p className="md-pp-ro" aria-hidden="true">{triWords}</p>
              </div>
            )}
          </div>
        </div>
      </div>
      <div className="md-pp-knobs" data-guide="pan-bin-dials">
        <PanKnob label="Angle" tag="B" value={here.az} min={-180} max={180} step={1} bi def={0} fmt={angFmt} {...c.dial("Angle", (x, v, alone) => setPanPlusPosition(x, tq.id, "az", v, alone), true)} />
        <PanKnob label="Height" tag="B" value={here.el} min={-40} max={90} step={1} def={0} fmt={(v) => `${sgn(v, 0)}°`} {...c.dial("Height", (x, v) => setPlace(x, tq.id, { el: v }), true)} />
        <PanKnob label="Distance" tag="B" value={here.dist} min={DIST_MIN} max={DIST_MAX} log step={0.01} def={1.2} fmt={(v) => `${v.toFixed(1)} m`} {...c.dial("Distance", (x, v) => setPlace(x, tq.id, { dist: v }), true)} />
        {stereo && <PanKnob label="Spread" tag="B" value={pp.spread} min={0} max={120} step={1} def={60} fmt={(v) => `${v.toFixed(0)}°`} {...c.dial("Spread", (x, v, alone) => setPanPlusWidth(x, tq.id, "spread", v, alone))} />}
        <PanKnob label="Room" tag="B" value={pp.room} min={0} max={1} step={0.01} def={0.2} fmt={pct} {...set("Room", (v) => ({ room: v }))} />
      </div>
      <details className="md-pp-detail" data-guide="pan-detail">
        <summary>Detail</summary>
        <div className="md-pp-adv">
          <div className="md-pp-advg" role="group" aria-labelledby={`${id}-dup`}>
            <h4 id={`${id}-dup`}>Duplex cues</h4>
            <div className="md-pp-knobs">
              <PanKnob label="Time cue" tag="B" value={pp.itd} min={0} max={1.5} step={0.05} def={1} fmt={xFmt} {...set("Time cue", (v) => ({ itd: v }))} />
              <PanKnob label="Level cue" tag="B" value={pp.ild} min={0} max={1.5} step={0.05} def={1} fmt={xFmt} {...set("Level cue", (v) => ({ ild: v }))} />
              <PanKnob label="Head width" tag="B" value={pp.head} min={0.8} max={1.25} step={0.01} def={1} fmt={xFmt} {...set("Head width", (v) => ({ head: v }))} />
            </div>
          </div>
          <div className="md-pp-advg" role="group" aria-labelledby={`${id}-ear`}>
            <h4 id={`${id}-ear`}>Ears</h4>
            <div className="md-pp-knobs">
              <PanKnob label="Pinna size" tag="B" value={pp.pinna} min={0.8} max={1.25} step={0.01} def={1} fmt={xFmt} {...set("Pinna size", (v) => ({ pinna: v }))} />
              <PanKnob label="Front/back" tag="B" value={pp.fb} min={0} max={2} step={0.05} def={1} fmt={xFmt} {...set("Front/back", (v) => ({ fb: v }))} />
              <PanKnob label="Colour" tag="B" value={pp.colour} min={0} max={1} step={0.01} def={0.4} fmt={(v) => (v < 0.05 ? "Frontal" : v > 0.95 ? "Diffuse" : pct(v))} {...set("Colour", (v) => ({ colour: v }))} />
            </div>
            <div className="md-pp-crow">
              <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Head model">
                <button aria-pressed={!pp.sphere} onClick={() => pp.sphere && p.onEdit(`Measured head · Pan+ · ${tq.name}`, (x) => setPanPlus(x, tq.id, { sphere: false }))}>Measured head</button>
                <button aria-pressed={pp.sphere} onClick={() => !pp.sphere && p.onEdit(`Sphere head · Pan+ · ${tq.name}`, (x) => setPanPlus(x, tq.id, { sphere: true }))}>Sphere</button>
              </div>
            </div>
          </div>
          <div className="md-pp-advg" role="group" aria-labelledby={`${id}-spc`}>
            <h4 id={`${id}-spc`}>Space and tone</h4>
            <div className="md-pp-knobs">
              <PanKnob label="Room size" tag="B" value={pp.roomSize} min={0} max={1} step={0.01} def={0.4} fmt={(v) => `${(4 + 10 * v).toFixed(0)} m`} {...set("Room size", (v) => ({ roomSize: v }))} />
              <PanKnob label="Bass anchor" tag="B" value={anchor} min={40} max={400} log step={1} def={40} fmt={(v) => (v <= 41 ? "Off" : `${v.toFixed(0)} Hz`)} {...set("Bass anchor", (v) => ({ anchor: v <= 41 ? 0 : v }))} />
            </div>
            <div className="md-pp-crow">
              <button className="md-pp-btn md-pp-sm" aria-pressed={pp.cues} title="Quieter and duller with distance, louder and wider ears when close" onClick={() => p.onEdit(`Distance cues ${pp.cues ? "off" : "on"} · Pan+ · ${tq.name}`, (x) => setPanPlus(x, tq.id, { cues: !pp.cues }))}>Distance cues</button>
            </div>
          </div>
        </div>
      </details>
      <div className="md-pp-crow" data-guide="pan-motion">
        <button className="md-pp-btn md-pp-sm" aria-pressed={motion} aria-label="Motion" data-testid="pan-motion" title="Motion: while playing, the puck follows your hand and writes a path" onClick={() => setMotion(!motion)}>
          {motion ? <><span aria-hidden="true">● </span>Motion armed</> : "Motion"}
        </button>
        <label className="md-pp-cnote" htmlFor={`${id}-pass`}>Pass</label>
        <select
          id={`${id}-pass`}
          className="md-pp-select"
          value={pos.active}
          aria-label={`Recorded pass playing, ${t.name}`}
          onChange={(e) => {
            const n = Number(e.target.value);
            p.onEdit(`Pass · Pan+ · ${t.name}`, (x) => setMotionPass(x, t.id, n));
          }}
        >
          <option value={-1}>None: rests in place</option>
          {pos.passes.map((x, i) => <option key={i} value={i}>Pass {i + 1} ({x.length} points)</option>)}
        </select>
      </div>
      {motion && !view?.playing && <p className="md-pp-cnote">Play, then drag the puck to record. Letting go glides back to the path over half a second.</p>}
      {state && (dragging || rec) ? (
        <p className="md-pp-cnote" role="status" data-testid="pan-state" data-state="hatched">While you move the puck the stand-in plays, a preview of the time and level differences between the ears; the binaural render follows when you let go.</p>
      ) : state ? (
        <p className="md-pp-cnote" role="status" data-testid="pan-state" data-state={state}>{STATE_TEXT[state]}</p>
      ) : (
        <p className="md-pp-cnote">The binaural render is made in the {FORMAT_NAME.binaural} format.</p>
      )}
    </section>
  );
}
