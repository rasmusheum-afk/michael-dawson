// The EQ window's Sweep after the Graph EQ artifact (reference/demos/graph-eq.html): a narrow cut
// that is only imagined, moved along the frequencies on a strip that shows how far each frequency
// stands out from its surroundings, before and after the EQ, with the resonances marked. While it
// is on, playback is the difference (what the cut would take out) or the sound with the cut.
// Nothing is added to the EQ until a button makes it a static or a dynamic cut, as heard.
import { useEffect, useMemo, useRef, useState } from "react";
import { SWEEP_DEPTH, SWEEP_WIDTH, type EqBand, type EqSweep } from "@md/project";
import type { EqSpectrum } from "./Desk.tsx";
import { paintSetup } from "./windows.tsx";
import {
  MINUS, PAD, fLabel, fOfX, fTicks, fmtHz, noteOf, parseHz, persistence, planes, regionGradient, resonances, rowCurves, rowFreq, rowOfFreq, standOut, suggest, swLabel, viewPow,
  withAlpha, xOfF, type AxisMap, type Resonance,
} from "./geq.ts";

const SW_F: readonly [number, number] = [20, 20_000];
const swWof = (v: number) => SWEEP_WIDTH[0] * (SWEEP_WIDTH[1] / SWEEP_WIDTH[0]) ** (v / 1000);
const swVofW = (w: number) => (1000 * Math.log(w / SWEEP_WIDTH[0])) / Math.log(SWEEP_WIDTH[1] / SWEEP_WIDTH[0]);
const clampF = (f: number) => Math.min(SW_F[1], Math.max(SW_F[0], f));

/** What the strip knows: how far each row stands out before and after the EQ, and the resonances. */
export interface SweepFacts {
  readonly exc0: Float64Array;
  readonly exc1: Float64Array;
  readonly list: readonly Resonance[];
}
export function useSweepFacts(s: EqSpectrum | null, bands: readonly EqBand[], rate: number): SweepFacts | null {
  const base = useMemo(() => {
    if (!s) return null;
    const { pm, ps } = planes(s);
    const tot = new Float64Array(pm.length);
    for (let r = 0; r < tot.length; r++) tot[r] = pm[r]! + ps[r]!;
    const exc0 = standOut(tot, s);
    return { pm, ps, exc0, list: resonances(exc0, s) };
  }, [s]);
  return useMemo(() => {
    if (!s || !base) return null;
    // The same measure after the EQ, its points at rest (a dynamic point does nothing until the
    // sound asks for it).
    const exc1 = standOut(viewPow("stereo", base.pm, base.ps, rowCurves(s, bands, rate)), s);
    return { exc0: base.exc0, exc1, list: base.list };
  }, [s, base, bands, rate]);
}

/** ‹ Peak and Peak ›: the next resonance above (or below) a little way off, wrapping round, with the
 *  width it stands out over (the artifact's swJump). */
export function jumpTo(list: readonly Resonance[], f: number, dir: 1 | -1): Resonance | null {
  if (!list.length) return null;
  if (dir > 0) return list.find((r) => r.freq > f * 1.03) ?? list[0]!;
  for (let i = list.length - 1; i >= 0; i--) if (list[i]!.freq < f / 1.03) return list[i]!;
  return list[list.length - 1]!;
}

export interface SweepCardProps {
  readonly spectrum: EqSpectrum | null;
  readonly facts: SweepFacts | null;
  readonly rate: number;
  readonly ax: AxisMap;
  /** The sweep's settings: the one heard, or the ones kept while it is off. */
  readonly sw: EqSweep;
  readonly on: boolean;
  set(patch: Partial<EqSweep>): void;
  turn(on: boolean, patch?: Partial<EqSweep>): void;
  commit(kind: "static" | "dynamic"): void;
}

export function EqSweepCard(p: SweepCardProps) {
  const cv = useRef<HTMLCanvasElement>(null);
  // The strip is drawn again when its size changes, and only then or when what it shows changes.
  const [size, setSize] = useState("");
  useEffect(() => {
    const c = cv.current;
    if (!c || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setSize(`${c.clientWidth}x${c.clientHeight}`));
    ro.observe(c);
    return () => ro.disconnect();
  }, []);
  const s = p.spectrum;
  const facts = p.facts;
  const f = p.sw.freq;
  const row = s ? Math.round(rowOfFreq(s, f)) : -1;
  const info = useMemo(() => {
    if (!s || !facts) return null;
    let e0 = -99;
    let e1 = -99;
    for (let i = Math.max(0, row - 1); i <= Math.min(s.db.length - 1, row + 1); i++) {
      e0 = Math.max(e0, facts.exc0[i]!);
      e1 = Math.max(e1, facts.exc1[i]!);
    }
    return { exc: e0, after: e1, pers: persistence(s, row, Math.max(e0, 2)) };
  }, [s, facts, row]);
  const sg = info ? suggest(info.exc, info.pers) : null;

  useEffect(() => {
    const c = cv.current;
    const ps = c && paintSetup(c);
    if (!ps) return;
    const { g, w, h, v } = ps;
    const x0 = PAD.l;
    const pw = w - PAD.l - PAD.r;
    const y0 = 10;
    const y1 = h - 24;
    const ph = y1 - y0;
    const X = (fr: number) => xOfF(p.ax, fr, x0, pw);
    const ink = v("--md-text");
    const line = v("--md-line");
    const focus = v("--md-blue");
    g.font = `11px ${v("--md-mono")}`;
    g.textBaseline = "middle";
    const e0 = facts?.exc0 ?? null;
    let ymax = 12;
    if (e0 && s) for (let r = 0; r < e0.length; r++) if (rowFreq(s, r) > 35 && rowFreq(s, r) < 18_000) ymax = Math.max(ymax, e0[r]! + 2);
    ymax = Math.ceil(ymax / 3) * 3;
    const yOfE = (e: number) => y1 - (Math.min(ymax, Math.max(-1, e)) / ymax) * ph;
    // Lines and labels every 3 dB, or every 6, 9… when the strip is short, so none crowd.
    const every = Math.max(1, Math.ceil(12 / (ph / (ymax / 3))));
    g.lineWidth = 1;
    g.strokeStyle = withAlpha(line, 0.55);
    g.beginPath();
    for (let d = 3 * every; d <= ymax; d += 3 * every) {
      const y = Math.round(yOfE(d)) + 0.5;
      g.moveTo(x0, y);
      g.lineTo(x0 + pw, y);
    }
    const ft = fTicks(p.ax, x0, pw);
    for (const [, x] of ft) {
      g.moveTo(Math.round(x) + 0.5, y0);
      g.lineTo(Math.round(x) + 0.5, y1);
    }
    g.stroke();
    g.strokeStyle = line;
    g.strokeRect(x0 + 0.5, y0 + 0.5, pw - 1, ph - 1);
    g.fillStyle = v("--md-text-2");
    g.textAlign = "right";
    for (let d = 3 * every; d <= ymax; d += 3 * every) g.fillText(`+${d}`, x0 - 7, yOfE(d));
    g.textAlign = "center";
    for (const [fr, x] of ft) if (x >= x0 + 8 && x <= x0 + pw - 8) g.fillText(fLabel(fr), x, y1 + 11);
    g.save();
    g.beginPath();
    g.rect(x0, y0, pw, ph);
    g.clip();
    // The sweep's band, under the curves.
    const sx = X(f);
    const bw = Math.max(X(f * 2 ** (p.sw.widthOct / 2)) - X(f * 2 ** (-p.sw.widthOct / 2)), 6);
    g.fillStyle = withAlpha(focus, p.on ? 0.16 : 0.09);
    g.fillRect(sx - bw / 2, y0, bw, ph);
    if (e0 && s && facts) {
      const path = (arr: Float64Array, close: boolean) => {
        g.beginPath();
        for (let r = 0; r < arr.length; r++) {
          const x = X(rowFreq(s, r));
          const y = yOfE(arr[r]!);
          if (r === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        if (close) {
          g.lineTo(X(rowFreq(s, arr.length - 1)), yOfE(0));
          g.lineTo(X(rowFreq(s, 0)), yOfE(0));
          g.closePath();
        }
      };
      path(e0, true);
      g.fillStyle = withAlpha(ink, 0.12);
      g.fill();
      g.strokeStyle = withAlpha(ink, 0.4);
      g.lineWidth = 1;
      g.stroke();
      path(facts.exc1, false);
      g.strokeStyle = regionGradient(g, p.ax, x0, pw, v);
      g.lineWidth = 2.4;
      g.lineJoin = "round";
      g.stroke();
    }
    g.strokeStyle = focus;
    g.lineWidth = 1.5;
    g.setLineDash([5, 4]);
    g.beginPath();
    g.moveTo(Math.round(sx) + 0.5, y0);
    g.lineTo(Math.round(sx) + 0.5, y1);
    g.stroke();
    g.setLineDash([]);
    g.restore();
    // Where the resonances are: small marks on the top edge.
    g.fillStyle = withAlpha(ink, 0.5);
    for (const r of facts?.list ?? []) {
      const x = X(r.freq);
      if (x < x0 + 3 || x > x0 + pw - 3) continue;
      g.beginPath();
      g.moveTo(x - 4, y0 + 1);
      g.lineTo(x + 4, y0 + 1);
      g.lineTo(x, y0 + 8);
      g.closePath();
      g.fill();
    }
    // The tab.
    g.font = `600 10.5px ${v("--md-sans")}`;
    const t = swLabel(f);
    const tw = g.measureText(t).width + 16;
    const xx = Math.min(x0 + pw - tw / 2, Math.max(x0 + tw / 2, sx));
    const y = y1 - 12;
    g.globalAlpha = p.on ? 1 : 0.75;
    g.fillStyle = focus;
    g.beginPath();
    g.roundRect(xx - tw / 2, y - 10, tw, 20, 10);
    g.fill();
    g.fillStyle = v("--md-bg");
    g.fillText(t, xx, y + 0.5);
    g.globalAlpha = 1;
    if (!s) {
      g.fillStyle = v("--md-text-2");
      g.font = `11px ${v("--md-mono")}`;
      g.fillText("No audio on this strip to analyse.", x0 + pw / 2, y0 + ph / 2);
    }
  }, [p.ax, p.sw, p.on, facts, s, f, size]);

  // Moving along the strip turns the sweep on (the artifact's).
  const drag = useRef(false);
  const fAt = (clientX: number) => {
    const c = cv.current!;
    const r = c.getBoundingClientRect();
    return fOfX(p.ax, Math.min(r.width - PAD.r, Math.max(PAD.l, clientX - r.left)), PAD.l, r.width - PAD.l - PAD.r);
  };
  const moveTo = (fr: number) => {
    const freq = Math.round(clampF(fr));
    if (p.on) p.set({ freq });
    else p.turn(true, { freq });
  };
  const jump = (dir: 1 | -1) => {
    const t = jumpTo(facts?.list ?? [], f, dir);
    if (!t) return;
    const patch = { freq: Math.round(t.freq), widthOct: Math.min(0.5, Math.max(SWEEP_WIDTH[0], t.widthOct * 0.9)) };
    if (p.on) p.set(patch);
    else p.turn(true, patch);
  };
  const [ftext, setFtext] = useState<string | null>(null);
  const nt = noteOf(f);
  const pct = info ? Math.round(info.pers * 100) : 0;
  return (
    <section className="md-geq-sweep" aria-label="Sweep" data-guide="eq-sweep">
      <div className="md-geq-swh">
        <h2>Sweep</h2>
        <span className="md-geq-sub">Find a resonance without adding a point.</span>
        <span style={{ flex: 1 }} />
        <button type="button" className="md-pp-btn md-pp-sm" data-testid="eq-sweep" aria-pressed={p.on} onClick={() => p.turn(!p.on)}>{p.on ? "Sweep is on · press to stop" : "Listen to the sweep"}</button>
      </div>
      <canvas ref={cv} className="md-geq-strip" role="slider" tabIndex={0} data-testid="eq-sweep-strip" aria-label="Sweep frequency: how far each frequency stands out from its surroundings"
        aria-valuemin={SW_F[0]} aria-valuemax={SW_F[1]} aria-valuenow={Math.round(f)} aria-valuetext={`${fmtHz(f)}${nt ? `, ${nt}` : ""}`}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = true;
          e.currentTarget.focus();
          moveTo(fAt(e.clientX));
        }}
        onPointerMove={(e) => drag.current && moveTo(fAt(e.clientX))}
        onPointerUp={() => { drag.current = false; }}
        onPointerCancel={() => { drag.current = false; }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            e.stopPropagation();
            // ⌥ is finer, the house's fine-tune (the artifact's ⇧).
            const fr = Math.round(clampF(f * 2 ** ((e.key === "ArrowRight" ? 1 : -1) * (e.altKey ? 1 / 48 : 1 / 12))));
            p.set({ freq: fr });
          } else if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            e.stopPropagation();
            p.turn(!p.on);
          } else if (e.key === "Escape" && p.on) {
            e.stopPropagation();
            p.turn(false);
          }
        }} />
      <p className="md-geq-read" data-testid="eq-sweep-reading" aria-live="polite">
        <b>{fmtHz(f)}</b>{nt ? <span className="md-geq-rm"> {nt}</span> : null}
        {info && (
          <>
            {" · "}
            {info.exc >= 3 ? <>stands out by <b>+{info.exc.toFixed(1)} dB</b> from its surroundings</> : `does not stand out (+${Math.max(0, info.exc).toFixed(1)} dB)`}
            {info.exc >= 3 ? ` · ${info.pers >= 0.6 ? "steady" : "comes and goes"}, present ${pct} % of the time` : ""}
            {info.exc >= 3 && Math.abs(info.after - info.exc) > 0.4 ? ` · after your EQ +${Math.max(0, info.after).toFixed(1)} dB` : ""}
          </>
        )}
      </p>
      <div className="md-geq-swc">
        <div className="md-geq-fld">
          <label htmlFor="md-geq-swf"><span className="md-geq-lt">Frequency</span></label>
          <div className="md-geq-fr">
            <input id="md-geq-swf" className="md-geq-num" type="text" inputMode="decimal" autoComplete="off" data-testid="eq-sweep-freq" aria-label="Sweep frequency value"
              value={ftext ?? fmtHz(f)}
              onFocus={(e) => { setFtext(e.currentTarget.value); e.currentTarget.select(); }}
              onChange={(e) => setFtext(e.currentTarget.value)}
              onBlur={() => {
                if (ftext !== null) {
                  const v = parseHz(ftext);
                  if (Number.isFinite(v) && ftext !== fmtHz(f)) p.set({ freq: Math.round(clampF(v)) });
                }
                setFtext(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                  e.preventDefault();
                  e.stopPropagation();
                  setFtext(null);
                  p.set({ freq: Math.round(clampF(f * 2 ** ((e.key === "ArrowUp" ? 1 : -1) * (e.altKey ? 1 / 48 : 1 / 12)))) });
                }
              }} />
            <button type="button" className="md-pp-btn md-pp-sm" data-testid="eq-peak-prev" disabled={!facts?.list.length} title="The resonance below" onClick={() => jump(-1)}>‹ Peak</button>
            <button type="button" className="md-pp-btn md-pp-sm" data-testid="eq-peak-next" disabled={!facts?.list.length} title="The resonance above" onClick={() => jump(1)}>Peak ›</button>
          </div>
        </div>
        <div className="md-geq-fld">
          <label htmlFor="md-geq-sww"><span className="md-geq-lt">Width</span><output className="md-geq-lo">{+p.sw.widthOct.toFixed(2)} oct</output></label>
          <input id="md-geq-sww" type="range" min={0} max={1000} step={1} data-testid="eq-sweep-width" aria-valuetext={`${+p.sw.widthOct.toFixed(2)} octaves`}
            value={Math.round(swVofW(p.sw.widthOct))} onChange={(e) => p.set({ widthOct: Math.round(swWof(Number(e.currentTarget.value)) * 1000) / 1000 })} />
        </div>
        <div className="md-geq-fld">
          <label htmlFor="md-geq-swd"><span className="md-geq-lt">Depth of the cut</span><output className="md-geq-lo">{MINUS}{+p.sw.depthDb.toFixed(1)} dB</output></label>
          <input id="md-geq-swd" type="range" min={0} max={1000} step={1} data-testid="eq-sweep-depth" aria-valuetext={`${MINUS}${+p.sw.depthDb.toFixed(1)} dB`}
            value={Math.round((1000 * (p.sw.depthDb - SWEEP_DEPTH[0])) / (SWEEP_DEPTH[1] - SWEEP_DEPTH[0]))}
            onChange={(e) => p.set({ depthDb: Math.round((SWEEP_DEPTH[0] + (Number(e.currentTarget.value) / 1000) * (SWEEP_DEPTH[1] - SWEEP_DEPTH[0])) * 2) / 2 })} />
        </div>
        <div className="md-geq-fld">
          <div className="md-geq-lab">You hear</div>
          <div className="md-pp-seg md-pp-segmini" role="group" aria-label="What the sweep plays">
            <button type="button" data-testid="eq-sweep-difference" aria-pressed={p.sw.mode === "difference"} onClick={() => p.set({ mode: "difference" })}>The difference</button>
            <button type="button" data-testid="eq-sweep-cut" aria-pressed={p.sw.mode === "cut"} onClick={() => p.set({ mode: "cut" })}>With the cut</button>
          </div>
        </div>
      </div>
      <div className="md-geq-swb">
        <button type="button" className={`md-pp-btn md-pp-sm${sg === "static" ? " md-pp-primary" : ""}`} data-testid="eq-sweep-static" onClick={() => p.commit("static")}>Make it a static cut{sg === "static" ? " · suggested" : ""}</button>
        <button type="button" className={`md-pp-btn md-pp-sm${sg === "dynamic" ? " md-pp-primary" : ""}`} data-testid="eq-sweep-dynamic" onClick={() => p.commit("dynamic")}>Make it a dynamic cut{sg === "dynamic" ? " · suggested" : ""}</button>
        <span className="md-geq-small">The point gets exactly the width and depth you heard. A dynamic cut works only when the sound asks for it.</span>
      </div>
      <p className="md-geq-small md-geq-resnote">
        Drag along the strip, or drag the tab on the graph, to move through the frequencies. With the sweep on, playback is replaced by the <b>difference</b>: only what a
        narrow cut there would take out. A resonance shows itself as a thin, ringing tone that the rest of the sound does not explain. Your EQ stays as it is until you press
        a button above. Bypass sweeps the original instead of the result.
      </p>
    </section>
  );
}
