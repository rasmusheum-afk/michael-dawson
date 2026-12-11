// The Spectral Attenuator's window, after the owner's High-End Tamer artifact
// (docs/spec/modules/spectral-attenuator.md; pp. 47–48; reference/demos/high-end-tamer.html).
// Its three cards: the transport and what you hear (Original, Processed with its freshness dot,
// Delta), Match level, the time, the status and the progress bar; the spectrum and the cut on one
// log axis from 1 to 20 kHz with the range's two edges, the Range sliders, the legend, the
// pointer's readout and the resonances found; and the settings and results (Depth, Sensitivity and
// Speed with what each does, the four result tiles, Mode, and Detail with Sharpness, Stereo and
// Output trim). Every change is one named step; the clip renders again (Updating…) and the old
// render is drawn faint until it has. A Spectral Attenuator from before the artifact keeps version
// one's render until "Use the High-End Tamer" is chosen.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { SPECTRAL_RANGE, SPECTRAL_SENSITIVITY, SPECTRAL_SHARPNESS, setSpectral, spectralThresholdDb, type SpectralModule } from "@md/project";
import type { SpectralView } from "./Desk.tsx";
import { PanKnob } from "./PanKnob.tsx";
import { usePaint, useSize } from "./ChorusQuadBody.tsx";
import { TYPING } from "./LoomCompBody.tsx";
import { NumberField, type WinProps } from "./windows.tsx";
import { cutCurve, fitDb, fmtT, paintTamer, rowHz, spF, spLayout, spX, specCurve, type SpLayout } from "./spectralPaint.ts";

type Settings = Omit<SpectralModule, "id" | "kind" | "bypass">;
type Edge = "lo" | "hi";
type Hear = "original" | "processed" | "removed";
const MINUS = "−";
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** A number to `d` places with a true minus sign (the artifact's `fmt`). */
export function fmtDb(v: number | null | undefined, d = 1): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  const f = 10 ** d;
  const r = Math.round(v * f) / f;
  return `${r < 0 ? MINUS : ""}${Math.abs(r).toFixed(d)}`;
}

/** A frequency in words (the artifact's `hz`): 3.16 kHz, 16 kHz, 800 Hz. */
export function hzWords(f: number): string {
  if (f < 1_000) return `${Math.round(f)} Hz`;
  const d = f >= 10_000 ? 1 : 2;
  const r = Math.round((f / 1_000) * 10 ** d) / 10 ** d;
  return `${r.toString().replace(/(\.\d)0$/, "$1")} kHz`;
}

/** Speed's name at 0 to 100 (the artifact's `spdN`). */
export const speedName = (v: number) => (v < 34 ? "Smooth" : v < 67 ? "Medium" : "Quick");

/** The artifact's `setEdge`: to 10 Hz, the low edge 1 to 12 kHz, the high edge 2 to 20 kHz, the
 *  high one at least half as high again as the low one. */
export function edgeAt(edge: Edge, f: number, s: { lo: number; hi: number }): number {
  const R = SPECTRAL_RANGE;
  const x = Math.round(f / 10) * 10;
  return edge === "lo" ? clamp(x, R.loMin, Math.min(R.loMax, s.hi / R.ratio)) : clamp(x, Math.max(R.hiMin, s.lo * R.ratio), R.hiMax);
}

// The Range sliders' log mapping over 0 to 1000 (the artifact's `sl2f` and `f2sl`).
const sl2f = (v: number, a: number, b: number) => a * Math.pow(b / a, v / 1000);
const f2sl = (f: number, a: number, b: number) => (1000 * Math.log(f / a)) / Math.log(b / a);

/** The window and its length at the rate (crates/modules/src/spectral.rs, `frames`). */
function windowAt(rate: number, mode: "print" | "live" | null): number {
  let n = 256;
  while (n * Math.SQRT2 < (4096 * rate) / 48_000 && n < 1 << 15) n *= 2;
  return mode === "live" ? n / 2 : n;
}

const SENS_NAMES = ["Low", "Medium", "High"] as const;
const EDGE_STEP: Record<Edge, string> = { lo: "Spectral range low edge", hi: "Spectral range high edge" };
const HEARD: Record<Exclude<Hear, "removed">, string> = {
  original: "Original: the clip as it is, with its effects off.",
  processed: "Processed: the resonances turned down.",
};

export function SpectralBody(p: WinProps & { m: SpectralModule }) {
  const t = p.track;
  const m = p.m;
  const v: SpectralView | null = p.spectralView?.(t.id, m.id) ?? null;
  const st = v?.stats ?? null;
  const rate = v?.rate ?? 48_000;
  const dur = v && v.length > 0 ? v.length / rate : 0;
  const P = useRef(p);
  P.current = p;
  const set = (label: string, patch: Partial<Settings>) => P.current.onEdit(`${label} · ${t.name}`, (q) => setSpectral(q, t.id, m.id, patch));
  const tamer = m.tamer?.mode ?? null;

  // ---- the range: dragged on the display, or slid; shown at once, one step when it is let go ----
  const [drag, setDrag] = useState<{ edge: Edge; f: number } | null>(null);
  const [slide, setSlide] = useState<{ edge: Edge; f: number } | null>(null);
  const shown = (e: Edge) => (drag?.edge === e ? drag.f : slide?.edge === e ? slide.f : m[e]);
  const lo = shown("lo");
  const hi = shown("hi");
  const slideTimer = useRef<number | null>(null);
  const slideKeep = useRef<{ edge: Edge; f: number } | null>(null);
  const flushSlide = () => {
    if (slideTimer.current !== null) window.clearTimeout(slideTimer.current);
    slideTimer.current = null;
    const k = slideKeep.current;
    slideKeep.current = null;
    setSlide(null);
    if (k && k.f !== P.current.m[k.edge]) set(EDGE_STEP[k.edge], { [k.edge]: k.f });
  };
  // The arrows move an edge by one place of its slider, and by at least the 10 Hz an edge is
  // kept to, so a place narrower than that never rounds back to where it was.
  const slideKey = (edge: Edge, e: RKeyboardEvent<HTMLInputElement>) => {
    const up = e.key === "ArrowRight" || e.key === "ArrowUp";
    if (!up && e.key !== "ArrowLeft" && e.key !== "ArrowDown") return;
    if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    const [a, b] = edge === "lo" ? [SPECTRAL_RANGE.loMin, SPECTRAL_RANGE.loMax] : [SPECTRAL_RANGE.hiMin, SPECTRAL_RANGE.hiMax];
    const cur = slideKeep.current?.edge === edge ? slideKeep.current.f : P.current.m[edge];
    const at = Math.round(f2sl(cur, a, b));
    const f = up ? Math.max(sl2f(Math.min(1000, at + 1), a, b), cur + 10) : Math.min(sl2f(Math.max(0, at - 1), a, b), cur - 10);
    slideTo(edge, f);
  };
  const slideTo = (edge: Edge, f: number) => {
    if (slideKeep.current && slideKeep.current.edge !== edge) flushSlide();
    const x = edgeAt(edge, f, { lo: P.current.m.lo, hi: P.current.m.hi });
    slideKeep.current = { edge, f: x };
    setSlide({ edge, f: x });
    if (slideTimer.current !== null) window.clearTimeout(slideTimer.current);
    slideTimer.current = window.setTimeout(flushSlide, 300);
  };

  // ---- Output trim: shown at once, one step 300 ms after the last change ----
  const [trimDraft, setTrimDraft] = useState<number | null>(null);
  const trimTimer = useRef<number | null>(null);
  const trimKeep = useRef<number | null>(null);
  const flushTrim = () => {
    if (trimTimer.current !== null) window.clearTimeout(trimTimer.current);
    trimTimer.current = null;
    const k = trimKeep.current;
    trimKeep.current = null;
    setTrimDraft(null);
    if (k !== null && k !== P.current.m.trimDb) set("Spectral output trim", { trimDb: k });
  };
  const flushes = useRef(() => undefined as void);
  flushes.current = () => {
    flushSlide();
    flushTrim();
  };
  useEffect(() => () => flushes.current(), []);
  const trim = trimDraft ?? m.trimDb;

  // ---- what you hear (the artifact's 1 to 3): Original, Processed, Delta; X compares the first
  // two, B held is Original and D held the Delta ----
  const audition: Hear = p.noiseAudition && p.noiseAudition.host === t.id && p.noiseAudition.module === m.id && (p.noiseAudition.mode === "original" || p.noiseAudition.mode === "removed") ? p.noiseAudition.mode : "processed";
  const auditionRef = useRef(audition);
  auditionRef.current = audition;
  const latched = useRef<Hear>(audition);
  const held = useRef<string | null>(null);
  const [holding, setHolding] = useState<string | null>(null);
  const hear = (mode: Hear) => P.current.onNoiseAudition?.(t.id, m.id, mode);
  const choose = (mode: Hear) => {
    latched.current = mode;
    if (!held.current) hear(mode);
  };
  const hold = (code: string) => {
    if (held.current) return;
    held.current = code;
    setHolding(code);
    hear(code === "KeyB" ? "original" : "removed");
  };
  const release = (code?: string) => {
    const h = held.current;
    if (!h || (code && code !== h)) return;
    held.current = null;
    setHolding(null);
    hear(latched.current);
  };
  const hearing: Hear = holding === "KeyD" ? "removed" : holding === "KeyB" ? "original" : audition;
  const seek = (secs: number) => {
    const pp = P.current;
    const vv = pp.spectralView?.(pp.track.id, pp.m.id) ?? null;
    if (!vv || vv.length <= 0) return;
    pp.onSeek?.(vv.at + Math.round(clamp(secs, 0, vv.length / vv.rate - 0.01) * vv.rate));
  };
  const root = useRef<HTMLDivElement>(null);
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyRef.current = (e) => {
    const el = e.target as HTMLElement;
    if (e.metaKey || e.ctrlKey || e.altKey || el.closest(TYPING)) return;
    const own = el.closest("select, [role=slider], input[type=range]") !== null;
    const digit = /^(Digit|Numpad)([1-3])$/.exec(e.code);
    if (digit && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) choose((["original", "processed", "removed"] as const)[Number(digit[2]) - 1]!);
    } else if (e.code === "KeyX" && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) choose(latched.current === "original" ? "processed" : "original");
    } else if (e.code === "KeyB" || e.code === "KeyD") {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) hold(e.code);
    } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !own) {
      const pp = P.current;
      const vv = pp.spectralView?.(pp.track.id, pp.m.id) ?? null;
      if (!vv || vv.length <= 0) return;
      e.preventDefault();
      e.stopPropagation();
      seek((pp.playhead - vv.at) / vv.rate + (e.shiftKey ? 5 : 1) * (e.key === "ArrowRight" ? 1 : -1));
    }
  };
  useEffect(() => {
    const dlg = root.current?.closest<HTMLElement>('[role="dialog"]');
    if (!dlg) return;
    const on = (e: KeyboardEvent) => keyRef.current(e);
    const up = (e: KeyboardEvent) => {
      if (e.code !== held.current) return;
      e.stopPropagation();
      release(e.code);
    };
    const lost = () => release();
    const hidden = () => document.hidden && lost();
    dlg.addEventListener("keydown", on);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", lost);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      dlg.removeEventListener("keydown", on);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", lost);
      document.removeEventListener("visibilitychange", hidden);
      // Closing the window ends what it was playing.
      const pp = P.current;
      if (held.current || latched.current !== "processed" || auditionRef.current !== "processed") pp.onNoiseAudition?.(pp.track.id, pp.m.id, "processed");
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- the display ----
  const pos = v ? clamp((p.playhead - v.at) / rate, 0, dur) : 0;
  const cols = st?.cols ?? 0;
  const rows = cols > 0 && st ? Math.floor(st.specIn.length / cols) : 0;
  // The columns the curves are taken over (the second either side of the playhead).
  const c0 = cols > 0 && dur > 0 ? clamp(Math.floor(((pos - 0.5) / dur) * cols), 0, cols - 1) : 0;
  const c1 = cols > 0 && dur > 0 ? clamp(Math.ceil(((pos + 0.5) / dur) * cols), c0, cols - 1) : 0;
  const curves = useMemo(() => {
    if (!st || rows === 0 || dur <= 0) return null;
    const at = ((c0 + c1 + 1) / 2 / cols) * dur;
    return { input: specCurve(st.specIn, cols, rows, at, dur), output: specCurve(st.specOut, cols, rows, at, dur), cut: cutCurve(st.cut, cols, rows, at, dur) };
  }, [st, c0, c1, rows, cols, dur]);
  const db = useMemo(() => (st && rows > 0 && dur > 0 ? fitDb(st.specIn, cols, rows, dur) : { hi: -20, lo: -80 }), [st, rows, cols, dur]);
  const cv = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const size = useSize(box);
  const [hov, setHov] = useState<{ x: number; inside: boolean; near: Edge | null } | null>(null);
  const lay = useRef<SpLayout | null>(null);
  // The old render is drawn faint from a change until the new one is in.
  const dim = v?.fresh === "stale" || (v?.fresh === "busy" && !!st);
  const marks = st?.marks ?? [];
  usePaint(
    cv,
    (ps) => {
      lay.current = paintTamer(ps, { input: curves?.input ?? null, output: curves?.output ?? null, cut: curves?.cut ?? null, rows, db, dim, lo, hi, marks, t: curves ? pos : null, drag: drag?.edge ?? null, near: hov?.near ?? null, hover: hov?.inside ? hov.x : null });
    },
    [size.w, size.h, curves, rows, db, dim, lo, hi, marks, curves ? pos.toFixed(1) : null, drag?.edge, hov],
  );
  const xOf = (e: { clientX: number; clientY: number }) => {
    const r = cv.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const layout = () => lay.current ?? spLayout(size.w, size.h);
  const nearEdge = (x: number): Edge | null => {
    const L = layout();
    const dl = Math.abs(x - spX(m.lo, L));
    const dh = Math.abs(x - spX(m.hi, L));
    if (Math.min(dl, dh) > 10) return null;
    return dl <= dh ? "lo" : "hi";
  };
  const onDown = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const { x } = xOf(e);
    const k = nearEdge(x);
    if (!k) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ edge: k, f: m[k] });
  };
  const onMove = (e: RPointerEvent<HTMLCanvasElement>) => {
    const { x, y } = xOf(e);
    const L = layout();
    if (drag) {
      setDrag({ edge: drag.edge, f: edgeAt(drag.edge, spF(x, L), m) });
      return;
    }
    const k = nearEdge(x);
    setHov({ x: clamp(x, L.x0, L.x0 + L.w), inside: x >= L.x0 && x <= L.x0 + L.w && y >= L.y0c && y <= L.y1s, near: k });
  };
  const onUp = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (!drag) return;
    // Where the pointer lets go, not the last move's value.
    const f = edgeAt(drag.edge, spF(xOf(e).x, layout()), m);
    setDrag(null);
    if (f !== m[drag.edge]) set(EDGE_STEP[drag.edge], { [drag.edge]: f });
  };

  // ---- words ----
  const fmtT0 = fmtT(pos);
  const readout = (() => {
    if (!hov?.inside || !curves) return null;
    const L = layout();
    const f = spF(hov.x, L);
    // The artifact's row under the pointer.
    const ri = clamp(Math.round((rows * Math.log(f / 1_000)) / Math.log(20) - 0.5), 0, rows - 1);
    return (
      <>
        <b>{hzWords(f)}</b> · input <b>{fmtDb(curves.input[ri], 0)} dB</b> · output <b>{fmtDb(curves.output[ri], 0)} dB</b> · cut <b>{fmtDb(-curves.cut[ri]!, 1)} dB</b>
        {f < lo || f > hi ? " · outside the range, untouched" : ""}
      </>
    );
  })();
  const found = !st ? "" : marks.length ? null : st.peakDb > 0.05 ? "No single resonance stands out; the cut is spread thin." : "No resonance stands out at this sensitivity, so nothing is cut.";
  const thr = spectralThresholdDb(m);
  const depth = Math.round(m.depth * 100);
  const speed = Math.round(m.speed * 100);
  const ms = 800 * Math.pow(0.025 / 0.8, m.speed);
  const sensIdx = SPECTRAL_SENSITIVITY.findIndex((x) => x.id === m.sensitivity);
  const sharp = SPECTRAL_SHARPNESS.find((x) => x.octaves === m.sharpness) ?? SPECTRAL_SHARPNESS[1];
  const win = windowAt(rate, tamer ?? "print");
  const winMs = Math.round((win / rate) * 1000);
  const matchOn = !!p.fx?.autoGain;
  const fresh = v?.fresh ?? "none";
  const freshWords = { none: "not rendered yet", busy: "rendering", stale: "out of date", final: "up to date" }[fresh];
  const delta = `Delta: what is being removed, played ${Math.round(v?.deltaDb ?? 6)} dB louder. You should hear narrow, ringing bands and little else.`;
  const heard = hearing === "removed" ? delta : HEARD[hearing];
  const canvasLabel = `Spectrum of the clip and the cut applied, from 1 to 20 kHz. ${st ? (marks.length ? `Resonances found near ${marks.map((x) => hzWords(x.hz)).join(", ")}.` : "No resonance found.") : ""} Processed range ${hzWords(lo)} to ${hzWords(hi)}.`;
  const tiles: [string, string, string, string][] = [
    ["Biggest cut", st ? `${fmtDb(-st.peakDb, 1)} dB` : "—", st ? "at the strongest moment" : "waiting for a render", "spectral-tile-peak"],
    ["Typical cut", st ? (st.meanDb > 0 ? `${fmtDb(-st.meanDb, 1)} dB` : "none") : "—", "where it is acting", "spectral-tile-mean"],
    ["Level change", st ? `${fmtDb(st.levelDb, 1)} dB` : "—", matchOn ? "evened out when you listen" : "not evened out", "spectral-tile-level"],
    ["Render time", st && st.ms !== undefined ? `${fmtDb(st.ms / 1000, 1)} s` : "—", `${tamer === "live" ? "Live" : tamer === "print" ? "Print" : "Version one"}, ${win}-sample window`, "spectral-tile-time"],
  ];
  const knobDesc = {
    depth: m.depth <= 0 ? "Off: the signal passes through unchanged." : `How much of each resonance is taken out: ${depth < 35 ? "a light touch" : depth < 70 ? "moderate" : "strong"}.`,
    sens: `A bump counts as a resonance when it stands ${fmtDb(thr, 1)} dB above the spectrum on either side of it.`,
    speed: `Follows changes over about ${ms >= 1000 ? `${fmtDb(ms / 1000, 1)} s` : `${Math.round(ms / 5) * 5} ms`}${speed < 34 ? ": steadier, leaves short bursts alone." : speed < 67 ? "." : ": catches short bursts, but works harder on the music."}`,
  };
  // A segment pressed with the pointer hands the focus to the window, as the artifact lets go of
  // it, so Space plays and the window's keys work at once; from the keyboard it stays put.
  const release0 = (e: { detail: number; currentTarget: HTMLElement }) => {
    if (e.detail > 0) e.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
  };
  const segKeys = (e: RKeyboardEvent<HTMLButtonElement>) => {
    // Space and Return press a button here; they never reach the transport.
    if (e.key === " " || e.key === "Enter") e.stopPropagation();
  };

  return (
    <div className="md-cq md-st" ref={root}>
      <p className="md-cq-tip" data-guide="spectral-about">Finds narrow, lingering bumps in the high-mids and highs of the clip and turns them down only where they stick out.</p>
      {!tamer && (
        <div className="md-st-old" data-guide="spectral-use-tamer">
          <span>This Spectral Attenuator is from before the High-End Tamer: it keeps version one's thresholds (10, 6.3 and 4 dB) and coarser hop, and renders its Output trim, so the project sounds as it did.</span>
          <button type="button" className="md-pp-btn md-pp-sm" data-testid="spectral-use-tamer" onKeyDown={segKeys} onClick={() => set("Use the High-End Tamer", { tamer: { mode: "print" } })}>Use the High-End Tamer</button>
        </div>
      )}

      <section className="md-pp-card md-st-bar" aria-label="Transport and audition" data-guide="spectral-transport">
        <button type="button" className="md-pp-btn md-pp-primary" data-testid="spectral-play" onKeyDown={segKeys} onClick={() => p.onTogglePlay?.()}>{p.playing ? "Stop" : "Play"}</button>
        <div className="md-pp-seg" role="group" aria-label="What you hear" data-guide="spectral-hear">
          <button type="button" aria-pressed={hearing === "original"} aria-keyshortcuts="1 X B" data-testid="spectral-hear-original" title="The clip with its effects off (1; X compares; hold B)" onKeyDown={segKeys} onClick={(e) => { choose("original"); release0(e); }}>Original</button>
          <button type="button" aria-pressed={hearing === "processed"} aria-keyshortcuts="2 X" aria-label={`Processed, ${freshWords}`} data-testid="spectral-hear-processed" title={`The clip with the resonances turned down (2; X compares): ${freshWords}`} onKeyDown={segKeys} onClick={(e) => { choose("processed"); release0(e); }}>
            <span className="md-st-fdot" data-s={fresh} aria-hidden="true" />Processed
          </button>
          <button type="button" aria-pressed={hearing === "removed"} aria-keyshortcuts="3 D" data-testid="spectral-hear-delta" title="Listen to what is being taken out (3; hold D)" onKeyDown={segKeys} onClick={(e) => { choose("removed"); release0(e); }}>Delta</button>
        </div>
        {p.fx && p.fx.autoGain !== null && (
          <label className="md-cq-chk" data-guide="spectral-match" title="Gives Processed the loudness of Original, so that you compare tone and not volume">
            <input type="checkbox" data-testid="spectral-match" checked={p.fx.autoGain} onKeyDown={(e) => e.key === " " && e.stopPropagation()} onChange={(e) => p.fx?.onAutoGain(e.currentTarget.checked)} />
            Match level <output className="md-st-mkv" data-testid="spectral-match-db">{matchOn && v?.matchDb !== null && v?.matchDb !== undefined ? `${v.matchDb >= 0 ? "+" : MINUS}${Math.abs(v.matchDb).toFixed(1)} dB` : ""}</output>
          </label>
        )}
        <span className="md-cq-time" data-testid="spectral-time">{fmtT0} / {fmtT(dur)}</span>
        <span className="md-cq-status md-st-status" role="status" data-s={v?.state ?? "busy"} data-testid="spectral-status" data-guide="spectral-status">{v?.status ?? "Rendering…"}</span>
        <div
          className="md-st-prog"
          data-testid="spectral-prog"
          title="Click to move the playhead"
          aria-hidden="true"
          onPointerDown={(e) => {
            if (e.button !== 0 || dur <= 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            const r = e.currentTarget.getBoundingClientRect();
            seek(((e.clientX - r.left) / r.width) * dur);
          }}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId) || dur <= 0) return;
            const r = e.currentTarget.getBoundingClientRect();
            seek(((e.clientX - r.left) / r.width) * dur);
          }}
        >
          <i style={{ width: `${dur > 0 ? (pos / dur) * 100 : 0}%` }} />
        </div>
      </section>

      <section className="md-pp-card md-st-ed" aria-label="Spectrum and cut">
        <div className="md-st-tb" data-guide="spectral-recording">
          <span className="md-st-lab">Recording</span>
          <span className="md-st-srcn" data-testid="spectral-recording">
            <b>{t.name}</b>
            {v && v.length > 0 ? ` · ${fmtT(dur)} · ${v.stereo ? "stereo" : "mono"}` : ""}
          </span>
        </div>
        <p className="md-st-look" data-testid="spectral-heard" data-guide="spectral-heard" aria-live="polite">{heard}</p>
        <div className="md-st-cvw" ref={box} data-guide="spectral-display">
          <canvas
            ref={cv}
            className="md-st-cv"
            role="img"
            data-testid="spectral-display"
            aria-label={canvasLabel}
            aria-describedby={`md-st-marks-${m.id} md-st-ro-${m.id}`}
            style={{ cursor: drag || hov?.near ? "ew-resize" : "crosshair" }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={() => setDrag(null)}
            onPointerLeave={() => !drag && setHov(null)}
          />
        </div>
        <div className="md-st-rng" data-guide="spectral-range">
          <span className="md-st-lab">Range</span>
          <input type="range" min={0} max={1000} step={1} aria-label="Lower edge of the range" aria-valuetext={hzWords(lo)} data-testid="spectral-range-lo" value={Math.round(f2sl(lo, SPECTRAL_RANGE.loMin, SPECTRAL_RANGE.loMax))} onKeyDown={(e) => slideKey("lo", e)} onChange={(e) => slideTo("lo", sl2f(+e.currentTarget.value, SPECTRAL_RANGE.loMin, SPECTRAL_RANGE.loMax))} onBlur={flushSlide} onPointerUp={flushSlide} />
          <output data-testid="spectral-range-lo-v">{hzWords(lo)}</output>
          <span className="md-st-lab">to</span>
          <input type="range" min={0} max={1000} step={1} aria-label="Upper edge of the range" aria-valuetext={hzWords(hi)} data-testid="spectral-range-hi" value={Math.round(f2sl(hi, SPECTRAL_RANGE.hiMin, SPECTRAL_RANGE.hiMax))} onKeyDown={(e) => slideKey("hi", e)} onChange={(e) => slideTo("hi", sl2f(+e.currentTarget.value, SPECTRAL_RANGE.hiMin, SPECTRAL_RANGE.hiMax))} onBlur={flushSlide} onPointerUp={flushSlide} />
          <output data-testid="spectral-range-hi-v">{hzWords(hi)}</output>
        </div>
        <div className="md-st-leg" data-guide="spectral-legend">
          <span><i className="md-st-li-in" />input</span>
          <span><i className="md-st-li-out" />output</span>
          <span><i className="md-st-li-cut" />cut</span>
          <span><i className="md-st-li-mk" />resonance found</span>
        </div>
        <p className="md-st-ro" id={`md-st-ro-${m.id}`} data-testid="spectral-readout" data-guide="spectral-readout">{readout ?? "Move over the display for the level and the cut at a frequency. Drag the two edges to set the range that is processed."}</p>
        <p className="md-st-ro" id={`md-st-marks-${m.id}`} data-testid="spectral-marks" data-guide="spectral-marks">
          {found ?? (
            <>
              Strongest resonances found:{" "}
              {marks.map((x, i) => (
                <span key={x.hz}>
                  {i ? ", " : ""}
                  <b>{hzWords(x.hz)}</b> ({fmtDb(-x.db, 1)} dB typical)
                </span>
              ))}
              .
            </>
          )}
        </p>
      </section>

      <section className="md-pp-card md-st-ctl" aria-label="Settings and results">
        <div className="md-st-cg2">
          <div className="md-st-pnl" data-guide="spectral-knobs">
            <h3>Tamer</h3>
            <div className="md-st-knobs">
              <div style={{ ["--c" as string]: "var(--md-orange)" }}>
                <PanKnob label="Depth" value={depth} min={0} max={100} step={1} def={50} fmt={(x) => `${Math.round(x)} %`} testId="spectral-depth" onPreview={() => undefined} onCommit={(x) => set("Spectral depth", { depth: x / 100 })} />
              </div>
              <div style={{ ["--c" as string]: "var(--md-teal)" }}>
                <PanKnob label="Sensitivity" value={sensIdx} min={0} max={2} step={1} notches def={1} fmt={(x) => SENS_NAMES[clamp(Math.round(x), 0, 2)]!} testId="spectral-sens" onPreview={() => undefined} onCommit={(x) => set("Spectral sensitivity", { sensitivity: SPECTRAL_SENSITIVITY[clamp(Math.round(x), 0, 2)]!.id })} />
              </div>
              <div style={{ ["--c" as string]: "var(--md-purple)" }}>
                <PanKnob label="Speed" value={speed} min={0} max={100} step={1} def={50} fmt={(x) => speedName(x)} testId="spectral-speed" onPreview={() => undefined} onCommit={(x) => set("Spectral speed", { speed: x / 100 })} />
              </div>
            </div>
            <ul className="md-st-kds">
              <li style={{ ["--kc" as string]: "var(--md-orange)" }}><span className="md-st-sw" aria-hidden="true" /><b>Depth</b> <span data-testid="spectral-kd-depth">{knobDesc.depth}</span></li>
              <li style={{ ["--kc" as string]: "var(--md-teal)" }}><span className="md-st-sw" aria-hidden="true" /><b>Sensitivity</b> <span data-testid="spectral-kd-sens">{knobDesc.sens}</span></li>
              <li style={{ ["--kc" as string]: "var(--md-purple)" }}><span className="md-st-sw" aria-hidden="true" /><b>Speed</b> <span data-testid="spectral-kd-speed">{knobDesc.speed}</span></li>
            </ul>
          </div>
          <div className="md-st-tiles" role="group" aria-label="Results" data-guide="spectral-tiles">
            {tiles.map(([label, value, sub, id]) => (
              <div className="md-st-tile" key={label} data-testid={id}>
                <span className="md-st-tl">{label}</span>
                <span className="md-st-tv">{value}</span>
                <span className="md-st-ts">{sub}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="md-st-mrow" data-guide="spectral-mode">
          <span className="md-st-lab">Mode</span>
          {tamer ? (
            <>
              <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Window">
                {(["live", "print"] as const).map((x) => (
                  <button key={x} type="button" aria-pressed={tamer === x} data-testid={`spectral-mode-${x}`} onKeyDown={segKeys} onClick={(e) => { if (tamer !== x) set(`Spectral mode ${x === "live" ? "Live" : "Print"}`, { tamer: { mode: x } }); release0(e); }}>{x === "live" ? "Live" : "Print"}</button>
                ))}
              </div>
              <span className="md-st-note" data-testid="spectral-mode-note">{tamer === "print" ? `${win}-sample window (${winMs} ms): the sharper setting, for printing and mixing. A plug-in would report about ${winMs} ms of delay.` : `${win}-sample window (${winMs} ms): lower delay, a little less precise on the narrowest resonances.`}</span>
            </>
          ) : (
            <span className="md-st-note">Version one: a {win}-sample window with a quarter hop.</span>
          )}
        </div>
        <details className="md-st-adv" data-guide="spectral-detail" onToggle={(e) => e.stopPropagation()}>
          <summary>Detail</summary>
          <div className="md-st-adg">
            <div className="md-st-f">
              <label className="md-st-lab" htmlFor={`md-st-sharp-${m.id}`}>Sharpness</label>
              <select id={`md-st-sharp-${m.id}`} data-testid="spectral-sharp" value={String(sharp.octaves)} onChange={(e) => set("Spectral sharpness", { sharpness: SPECTRAL_SHARPNESS.find((x) => String(x.octaves) === e.currentTarget.value)!.octaves })}>
                {SPECTRAL_SHARPNESS.map((x) => <option key={x.name} value={String(x.octaves)}>{x.name} ({x.words})</option>)}
              </select>
              <span className="md-st-d">How narrow a bump has to be to count as a resonance. Narrow finds only the sharpest rings and leaves broad tone alone.</span>
            </div>
            <div className="md-st-f">
              <span className="md-st-lab">Stereo</span>
              <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Stereo handling">
                {(["coupled", "independent"] as const).map((x) => (
                  <button key={x} type="button" aria-pressed={m.stereo === x} data-testid={`spectral-stereo-${x}`} onKeyDown={segKeys} onClick={(e) => { if (m.stereo !== x) set("Spectral stereo", { stereo: x }); release0(e); }}>{x === "coupled" ? "Coupled" : "Independent"}</button>
                ))}
              </div>
              <span className="md-st-d">Coupled cuts both channels by the same amount and keeps the image steady. Independent follows each side on its own.</span>
            </div>
            <div className="md-st-f">
              <label className="md-st-lab" htmlFor={`md-st-trim-${m.id}`}>Output trim <output className="md-st-trimv" data-testid="spectral-trim-v">{`${trim > 0 ? "+" : trim < 0 ? MINUS : ""}${Math.abs(trim).toFixed(1)} dB`}</output></label>
              <input
                id={`md-st-trim-${m.id}`}
                type="range"
                min={-6}
                max={3}
                step={0.5}
                value={trim}
                data-testid="spectral-trim"
                aria-valuetext={`${trim > 0 ? "+" : trim < 0 ? MINUS : ""}${Math.abs(trim).toFixed(1)} dB`}
                onChange={(e) => {
                  const x = +e.currentTarget.value;
                  trimKeep.current = x;
                  setTrimDraft(x);
                  if (trimTimer.current !== null) window.clearTimeout(trimTimer.current);
                  trimTimer.current = window.setTimeout(flushTrim, 300);
                }}
                onBlur={flushTrim}
                onPointerUp={flushTrim}
              />
              <span className="md-st-d">{tamer ? "Applied to Processed when you listen, on top of Match level." : "Rendered into the clip, as before the High-End Tamer."}</span>
            </div>
            {(!tamer || m.mix !== 1) && (
              <div className="md-st-f">
                <NumberField label="Mix" unit="%" value={m.mix * 100} min={0} max={100} refuse onCommit={(x) => set("Spectral mix", { mix: x / 100 })} />
                <span className="md-st-d">How much of the change is applied (version one's setting; the High-End Tamer applies all of it).</span>
              </div>
            )}
          </div>
          <p className="md-st-d" style={{ margin: "8px 0 0" }}>{sharp.name}: {sharp.words}. Like EQ, it runs where it sits in the chain: on this clip, before the channel.</p>
        </details>
      </section>

      <div className="md-st-help" data-guide="spectral-keys">
        <span><kbd>Space</kbd> play</span>
        <span><kbd>1</kbd>–<kbd>3</kbd> what you hear</span>
        <span><kbd>X</kbd> Original or Processed, hold <kbd>B</kbd> Original, hold <kbd>D</kbd> Delta</span>
        <span><kbd>←</kbd> <kbd>→</kbd> move the playhead (<kbd>⇧</kbd> 5 s)</span>
        <span>Double-click a knob to reset it. Arrow keys move a focused knob.</span>
        <span>The whole clip renders again after every change, and the old render is drawn faint until it has. Speed looks both ahead and back in time because the whole clip is processed at once.</span>
      </div>
    </div>
  );
}
