// Saturation's window (docs/spec/modules/saturation.md; pp. 50–52), laid out as the owner's
// Saturator demo (reference/demos/saturator-demo.html): the views Wave, Curve and Harmonics with
// Bypass and Hold for Delta beside them; the display, a mirror and not an editor (p. 50), with the
// Even/Odd meter; the dials Amount and Color, the Odd ◂ ▸ Even Balance slider with its centre
// detent, Mix and Output; Match loudness and Quality; the four starting points; the loudness line
// (short-term and integrated, in and out) and the status line (distortion, peak, what is heard).
// Exact values, Hardness and the Calibration level sit under Detail. Every change is one named
// step; no Apply. Bypass and Delta are view state: B held, X latched, D held.
import { useEffect, useRef, useState } from "react";
import { SAT_DEFAULTS, SAT_QUALITIES, setSat, type SatModule } from "@md/project";
import type { SatLoud, SatView } from "./Desk.tsx";
import { rove } from "./BloomBody.tsx";
import { NumberField, type WinProps } from "./windows.tsx";

type Settings = Omit<SatModule, "id" | "kind" | "bypass">;
type View = "wave" | "curve" | "harmonics";
const VIEWS: readonly { id: View; name: string }[] = [
  { id: "wave", name: "Wave" },
  { id: "curve", name: "Curve" },
  { id: "harmonics", name: "Harmonics" },
];

/** Amount in words (p. 51): "35% = about +9 dB drive, 1.8% distortion". */
export function amountCaption(amount: number, thd: number | null): string {
  const db = 0.32 * amount - 2;
  const pct = thd === null ? "" : `, ${(thd * 100).toFixed(thd < 0.1 ? 1 : 0)}% distortion`;
  return `${Math.round(amount)}% = about ${db >= 0 ? "+" : "−"}${Math.abs(db).toFixed(0)} dB drive${pct}`;
}

/** Color in words (the demo's): Dark, Neutral within 8 of the centre, or Bright. */
export function colorWords(c: number): string {
  return c < -8 ? `Dark ${Math.round(-c)}` : c > 8 ? `Bright ${Math.round(c)}` : "Neutral";
}

/** Balance in words (the demo's): balanced, more odd or more even, out of 100. */
export function balanceWords(b: number): string {
  const v = Math.round(b * 100);
  return v === 0 ? "balanced" : v > 0 ? `more even ${v}` : `more odd ${-v}`;
}

const CAPTION: Record<View, string> = {
  wave: "Oscilloscope: the channel at the playhead going in (grey) and coming out (line); the shading is what saturation added. Without audio, a sine at the calibration level.",
  curve: "Input across, output up, full scale at the edges. The dashed line is no change; a lopsided curve makes even harmonics.",
  harmonics: "Harmonics of a −12 dBFS, 110 Hz sine at these settings, 0 to −80 dB under the fundamental. Amber solid = even, blue outlined = odd.",
};

/** The demo's four starting points: Amount %, Color, Balance (−100 odd to 100 even), Mix %. */
const PRESETS: readonly (readonly [string, number, number, number, number])[] = [["Subtle", 15, 0, 0, 100], ["Warm", 35, -40, 50, 100], ["Edgy", 55, 50, -60, 100], ["Crunchy", 80, 30, -20, 100]];

/** A dial (the demo's): drag up or down (⇧ fine), scroll, arrows, double-click for its default.
 *  A drag or a run of keys is one step, kept on release or 300 ms after the last key. */
export function Knob(p: { label: string; value: number; min: number; max: number; def: number; text: string; onCommit(v: number): void }) {
  const [live, setLive] = useState<number | null>(null);
  const drag = useRef<{ y: number; v0: number } | null>(null);
  const timer = useRef<number | null>(null);
  const v = live ?? p.value;
  const R = p.max - p.min;
  const clamp = (x: number) => Math.max(p.min, Math.min(p.max, x));
  const done = (x: number) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    setLive(null);
    if (x !== p.value) p.onCommit(x);
  };
  const soon = (x: number) => {
    setLive(x);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => done(x), 300);
  };
  const angle = -135 + (270 * (v - p.min)) / R;
  // The wheel turns the dial and never scrolls the window under it: a listener that is not
  // passive, so it can say so (React's own wheel handler is passive).
  const svg = useRef<SVGSVGElement>(null);
  const wheel = useRef<(e: WheelEvent) => void>(() => undefined);
  wheel.current = (e) => {
    e.preventDefault();
    if (e.deltaY !== 0) soon(clamp(v - (Math.sign(e.deltaY) * R) / (e.shiftKey ? 500 : 100)));
  };
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const on = (e: WheelEvent) => wheel.current(e);
    el.addEventListener("wheel", on, { passive: false });
    return () => el.removeEventListener("wheel", on);
  }, []);
  return (
    <div className="md-knob" data-testid={`sat-knob-${p.label.toLowerCase()}`}>
      <svg ref={svg} width={56} height={56} viewBox="0 0 48 48" role="slider" tabIndex={0} aria-label={`${p.label} dial`} aria-valuemin={p.min} aria-valuemax={p.max} aria-valuenow={Math.round(v * 10) / 10} aria-valuetext={p.text}
        style={{ cursor: "ns-resize", touchAction: "none" }}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { y: e.clientY, v0: v }; }}
        onPointerMove={(e) => { const d = drag.current; if (d) setLive(clamp(d.v0 + ((d.y - e.clientY) * R) / (e.shiftKey ? 1000 : 200))); }}
        onPointerUp={() => { if (drag.current) { drag.current = null; done(v); } }}
        onDoubleClick={() => done(p.def)}
        onKeyDown={(e) => {
          const d = ({ ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 } as Record<string, number>)[e.key];
          if (!d) return;
          e.preventDefault();
          e.stopPropagation();
          soon(clamp(v + (d * R) / (e.shiftKey ? 200 : 50)));
        }}>
        <circle cx={24} cy={24} r={21} fill="var(--md-surface-2)" stroke="var(--md-line)" strokeWidth={1.5} />
        <path d={arc(p.min < 0 ? 0 : -135, angle)} fill="none" stroke="var(--md-amber)" strokeWidth={3} strokeLinecap="round" />
        <line x1={24} y1={24} x2={24 + 15 * Math.sin((angle * Math.PI) / 180)} y2={24 - 15 * Math.cos((angle * Math.PI) / 180)} stroke="var(--md-text)" strokeWidth={2.5} strokeLinecap="round" />
      </svg>
      <b>{p.label}</b>
      <small className="md-dim">{p.text}</small>
    </div>
  );
}

/** An arc on the dial's rim between two angles (0 at the top, clockwise). */
function arc(a: number, b: number): string {
  const [s, e] = a <= b ? [a, b] : [b, a];
  if (e - s < 0.5) return "";
  const pt = (d: number) => `${(24 + 21 * Math.sin((d * Math.PI) / 180)).toFixed(2)} ${(24 - 21 * Math.cos((d * Math.PI) / 180)).toFixed(2)}`;
  return `M ${pt(s)} A 21 21 0 ${e - s > 180 ? 1 : 0} 1 ${pt(e)}`;
}

const fmt = (db: number) => `${db >= 0 ? "+" : "−"}${Math.abs(db).toFixed(1)} dB`;
/** The Output dial's words, as the demo's: a plus only above 0. */
const trim = (db: number) => `${db > 0 ? "+" : db < 0 ? "−" : ""}${Math.abs(db).toFixed(1)} dB`;

export function SatBody(p: WinProps & { m: SatModule }) {
  const t = p.track;
  const m = p.m;
  const [view, setView] = useState<View>("wave");
  // The slider's own position while it moves; Balance is that position with the centre detent.
  const [raw, setRaw] = useState<{ at: number; free: boolean } | null>(null);
  const timer = useRef<number | null>(null);
  const bal = raw === null ? null : !raw.free && Math.abs(raw.at) < 6 ? 0 : raw.at / 100;
  const s: Settings = { ...m, ...(bal === null ? {} : { balance: bal }) };
  const v: SatView | null = p.satView?.(s) ?? null;
  const set = (label: string, patch: Partial<Settings>) => p.onEdit(`${label} · ${t.name}`, (q) => setSat(q, t.id, m.id, patch));
  const P = useRef(p);
  P.current = p;

  const commitBal = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    if (bal !== null && bal !== m.balance) set("Saturation balance", { balance: bal });
    setRaw(null);
  };
  // A run of arrow presses is one step, kept 300 ms after the last.
  const later = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => commitRef.current(), 300);
  };
  const commitRef = useRef(commitBal);
  commitRef.current = commitBal;

  // ---- Bypass and Delta (view state, the demo's): B held or X latched plays the original; D
  // held, or the Hold for Delta button held, plays only what saturation adds ----
  const host = p.host;
  const heardMode: "original" | "removed" | null = host
    ? p.noiseAudition && p.noiseAudition.host === t.id && p.noiseAudition.module === m.id && (p.noiseAudition.mode === "original" || p.noiseAudition.mode === "removed") ? p.noiseAudition.mode : null
    : p.compAudition && p.compAudition.strip === t.id && p.compAudition.module === m.id ? p.compAudition.mode : null;
  const latched = useRef<"original" | "removed" | null>(heardMode === "original" ? "original" : null);
  const held = useRef<string | null>(null);
  const [holding, setHolding] = useState<string | null>(null);
  const hear = (mode: "original" | "removed" | null) => {
    const pp = P.current;
    if (pp.host) pp.onNoiseAudition?.(pp.track.id, pp.m.id, mode ?? "processed");
    else pp.onCompAudition?.(pp.track.id, pp.m.id, mode);
  };
  const choose = (mode: "original" | null) => {
    latched.current = mode;
    if (!held.current) hear(mode);
  };
  const hold = (code: string, mode: "original" | "removed") => {
    if (held.current) return;
    held.current = code;
    setHolding(code);
    hear(mode);
  };
  const release = (code?: string) => {
    if (!held.current || (code && code !== held.current)) return;
    held.current = null;
    setHolding(null);
    hear(latched.current);
  };
  const hearing: "original" | "removed" | null = holding === "KeyD" || holding === "ptr" ? "removed" : holding === "KeyB" ? "original" : heardMode;

  // The display fills the width the window gives it, as the demo's canvas does.
  const cvw = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = cvw.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      // Inside the display's 1 px border.
      const w = el.clientWidth - 2;
      if (w > 0) setW(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = 230;
  // The oscilloscope (the demo's Wave view): the strip at the playhead into and out of this
  // Saturation, run through the engine; read again while playing and whenever a setting moves.
  const [scope, setScope] = useState<{ input: Float32Array; output: Float32Array } | null>(null);
  const zoom = useRef(1);
  const key = JSON.stringify(s);
  const readScope = useRef(() => undefined as void);
  readScope.current = () => setScope(p.host ? null : p.satScope?.(t.id, m.id, s) ?? null);
  useEffect(() => {
    readScope.current();
    if (!p.playing) return;
    const id = window.setInterval(() => readScope.current(), 90);
    return () => window.clearInterval(id);
  }, [p.playing, key, p.host ? 0 : p.playhead]); // eslint-disable-line react-hooks/exhaustive-deps
  const pad = 10;
  // 1/2/3 switch the view anywhere in this window (p. 52), except while typing in a field, and
  // never reach the Deck or the Desk behind it. Delete or Backspace on Balance resets it (p. 52).
  // B and D are held, X latches the original.
  const body = useRef<HTMLDivElement>(null);
  const keyRef = useRef<(e: globalThis.KeyboardEvent) => void>(() => undefined);
  keyRef.current = (e) => {
    const el = e.target as HTMLElement;
    // A select is not typing here: no choice in it starts with these keys, so they reach the
    // window as they do from any other control (the demo takes the digits anywhere).
    const typing = (el instanceof HTMLInputElement && el.type !== "range" && el.type !== "checkbox") || el instanceof HTMLTextAreaElement;
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    const i = Math.max(["Digit1", "Digit2", "Digit3"].indexOf(e.code), ["Numpad1", "Numpad2", "Numpad3"].indexOf(e.code));
    if (i >= 0) {
      e.preventDefault();
      e.stopPropagation();
      setView(VIEWS[i]!.id);
      return;
    }
    if (e.code === "KeyX" && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) choose(latched.current === "original" ? null : "original");
      return;
    }
    if (e.code === "KeyB" || e.code === "KeyD") {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) hold(e.code, e.code === "KeyB" ? "original" : "removed");
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && el.dataset.testid === "sat-balance") {
      e.preventDefault();
      setRaw(null);
      if (m.balance !== 0) set("Saturation balance", { balance: 0 });
    }
  };
  useEffect(() => {
    const dlg = body.current?.closest<HTMLElement>('[role="dialog"]');
    if (!dlg) return;
    const on = (e: globalThis.KeyboardEvent) => keyRef.current(e);
    const up = (e: globalThis.KeyboardEvent) => {
      if (e.code !== held.current) return;
      e.stopPropagation();
      release(e.code);
    };
    const lost = () => release();
    const hidden = () => document.hidden && lost();
    dlg.addEventListener("keydown", on);
    window.addEventListener("keyup", up, true);
    window.addEventListener("pointerup", lost);
    window.addEventListener("pointercancel", lost);
    window.addEventListener("blur", lost);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      dlg.removeEventListener("keydown", on);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("pointerup", lost);
      window.removeEventListener("pointercancel", lost);
      window.removeEventListener("blur", lost);
      document.removeEventListener("visibilitychange", hidden);
      // Closing the window ends what it was playing.
      const pp = P.current;
      if (held.current || latched.current) {
        if (pp.host) pp.onNoiseAudition?.(pp.track.id, pp.m.id, "processed");
        else pp.onCompAudition?.(pp.track.id, pp.m.id, null);
      }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The curve as a lookup over inputs from −1 to 1.
  const curveAt = (x: number) => {
    if (!v) return x;
    const n = v.curve.length - 1;
    const f = ((Math.max(-1, Math.min(1, x)) + 1) / 2) * n;
    const i = Math.min(n - 1, Math.floor(f));
    return v.curve[i]! + (v.curve[i + 1]! - v.curve[i]!) * (f - i);
  };
  // What is heard, as the demo's curve: the original, only what is added, or the processed sound.
  const heardAt = (x: number) => (hearing === "original" ? x : hearing === "removed" ? curveAt(x) - x : curveAt(x));
  // The channel at the playhead, unless it is silent there (below −80 dBFS in and out) and
  // nothing plays: then the views show the preview, as they do without audio.
  const silent = (() => {
    if (!scope) return true;
    for (const a of [scope.input, scope.output]) for (let k = 0; k < a.length; k++) if (a[k]! > 1e-4 || a[k]! < -1e-4) return false;
    return true;
  })();
  const live = scope && (!silent || p.playing) ? scope : null;

  const display = () => {
    if (!v) return <text x={W / 2} y={H / 2} textAnchor="middle" fontSize={11} fill="var(--md-text-3)">Working the curve out…</text>;
    if (view === "curve") {
      // The demo's square: input across, output up, full scale at its edges.
      const z = H - 30;
      const x0 = (W - z) / 2;
      const y0 = 15;
      const X = (x: number) => x0 + ((x + 1) / 2) * z;
      const Y = (y: number) => y0 + (1 - Math.max(-1.2, Math.min(1.2, y)) / 2 - 0.5) * z;
      const pts = Array.from({ length: 201 }, (_, k) => {
        const x = k / 100 - 1;
        return `${X(x).toFixed(1)},${Y(heardAt(x)).toFixed(1)}`;
      }).join(" ");
      return (
        <g data-testid="sat-curve">
          <defs>
            <clipPath id="md-sat-square"><rect x={x0} y={y0} width={z} height={z} /></clipPath>
          </defs>
          <rect x={x0} y={y0} width={z} height={z} fill="none" stroke="var(--md-text-3)" strokeWidth={1} />
          <line x1={X(-1)} y1={Y(-1)} x2={X(1)} y2={Y(1)} stroke="var(--md-text-3)" strokeDasharray="4 4" />
          <g clipPath="url(#md-sat-square)">
            <polyline points={pts} fill="none" stroke="var(--md-amber)" strokeWidth={2.5} />
            {live && (() => {
              const xi = Math.max(-1, Math.min(1, live.input[live.input.length - 1] ?? 0));
              return <circle data-testid="sat-curve-dot" cx={X(xi)} cy={Y(heardAt(xi))} r={5} fill="var(--md-text)" />;
            })()}
          </g>
          <text x={x0 + z - 34} y={y0 + z + 12} fontSize={11} fill="var(--md-text-3)">in →</text>
          <text x={x0 + 4} y={y0 + 12} fontSize={11} fill="var(--md-text-3)">out ↑   dashed = no change</text>
        </g>
      );
    }
    if (view === "harmonics") {
      const h1 = v.harmonics[0]! || 1e-9;
      // The dB labels sit in a gutter of their own at the left, never under a bar or the caption.
      const G = 52;
      const bw = (W - G - 10) / 15;
      const base = H - 28;
      const top = W >= 600 ? 32 : 45;
      return (
        <g data-testid="sat-harmonics">
          <defs>
            <pattern id="md-sat-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="5" stroke="var(--md-blue)" strokeWidth="1.4" opacity="0.6" />
            </pattern>
          </defs>
          {[0, -20, -40, -60].map((d) => {
            const y = top + (1 - (d + 80) / 80) * (base - top);
            return (
              <g key={d}>
                <line x1={G} x2={W - 10} y1={y} y2={y} stroke="var(--md-text-3)" strokeOpacity={0.33} />
                <text x={G - 6} y={y + 4} fontSize={11} textAnchor="end" fill="var(--md-text-3)">{d === 0 ? "0" : `−${-d}`} dB</text>
              </g>
            );
          })}
          {v.harmonics.slice(1).map((a, k) => {
            const j = k + 2;
            const db = 20 * Math.log10(Math.max(a, 1e-12) / h1);
            const hh = Math.max(0, (db + 80) / 80) * (base - top);
            const x = G + k * bw + bw * 0.15;
            const even = j % 2 === 0;
            return (
              <g key={j} data-testid={`sat-h${j}`} data-db={db.toFixed(1)}>
                <rect x={x} y={base - hh} width={bw * 0.7} height={hh} fill={even ? "var(--md-amber)" : "url(#md-sat-hatch)"} stroke={even ? "none" : "var(--md-blue)"} />
                <text x={x + bw * 0.35} y={base + 14} textAnchor="middle" fontSize={11} fill={even ? "var(--md-amber)" : "var(--md-blue)"}>{j}</text>
                <title>{`Harmonic ${j} (${even ? "even" : "odd"}): ${db < -120 ? "none" : `${db.toFixed(1)} dB under the fundamental`}`}</title>
              </g>
            );
          })}
          {(W >= 600 ? ["Harmonics of a −12 dBFS, 110 Hz sine at the current settings. Solid amber = even, outlined blue = odd."] : ["Harmonics of a −12 dBFS, 110 Hz sine at the current settings.", "Solid amber = even, outlined blue = odd."]).map((line, k) => (
            <text key={k} x={10} y={14 + k * 13} fontSize={11} fill="var(--md-text-3)">{line}</text>
          ))}
        </g>
      );
    }
    // Wave. Playing audio: the oscilloscope, triggered on a rising zero crossing, zoomed so the
    // louder of in and out fills the height (up to ×6). Otherwise two cycles of a sine at the
    // calibration level through the curve, said to be a preview.
    let xs: number[];
    let ys: number[];
    if (live) {
      const N = 600;
      let st = 0;
      for (let k = 1; k < Math.min(1024, live.input.length - N); k++) if (live.input[k - 1]! < 0 && live.input[k]! >= 0) { st = k; break; }
      xs = Array.from(live.input.subarray(st, st + N));
      ys = Array.from(live.output.subarray(st, st + N));
      if (hearing === "original") ys = xs.slice();
      else if (hearing === "removed") ys = ys.map((y, k) => y - xs[k]!);
    } else {
      const amp = 10 ** (s.calibrationDb / 20);
      const N = 160;
      xs = Array.from({ length: N + 1 }, (_, k) => amp * Math.sin((4 * Math.PI * k) / N));
      ys = xs.map(heardAt);
    }
    let pk = 0;
    for (let k = 0; k < xs.length; k++) pk = Math.max(pk, Math.abs(xs[k]!), Math.abs(ys[k] ?? 0));
    // Silence is never zoomed into: below −60 dBFS the scale stays at full scale.
    const want = pk < 1e-3 ? 1 : Math.min(6, 0.92 / pk);
    zoom.current = live ? zoom.current + (want - zoom.current) * 0.35 : Math.min(1, want);
    const sc = zoom.current;
    const n = xs.length - 1;
    const X = (k: number) => (k / n) * W;
    const Y = (y: number) => H / 2 - y * sc * (H / 2) * 0.92;
    const line = (a: readonly number[]) => a.map((y, k) => `${X(k).toFixed(1)},${Y(y).toFixed(1)}`).join(" ");
    const fill = `${line(ys)} ${[...xs].map((y, k) => [X(k), Y(y)] as const).reverse().map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")}`;
    return (
      <g data-testid="sat-wave" data-live={live ? "true" : "false"} data-zoom={sc.toFixed(1)}>
        {sc < 1.05 && <><line x1={0} x2={W} y1={Y(1)} y2={Y(1)} stroke="var(--md-text-3)" strokeDasharray="4 4" /><line x1={0} x2={W} y1={Y(-1)} y2={Y(-1)} stroke="var(--md-text-3)" strokeDasharray="4 4" /></>}
        <polygon points={fill} fill="var(--md-amber)" opacity={0.33} />
        <polyline points={line(xs)} fill="none" stroke="var(--md-text-3)" strokeWidth={1} />
        <polyline points={line(ys)} fill="none" stroke="var(--md-text)" strokeWidth={2} />
        <text x={10} y={16} fontSize={12} fill="var(--md-text-3)">grey: in · line: out · shaded: added{sc > 1.05 ? `   (zoom ×${sc.toFixed(1)})` : ""}</text>
        {!live && <text x={10} y={H - 8} fontSize={12} fill="var(--md-text-3)">{p.host ? "Preview with a sine at the calibration level." : scope ? "Preview with a sine: the channel is silent at the playhead." : "Preview with a sine. Press Play to see the channel at the playhead."}</text>}
      </g>
    );
  };

  // ---- the loudness line (the demo's), for a channel's Saturation, at the playhead ----
  const loud: SatLoud | null = host ? null : p.satLoud?.(t.id, m.id, s) ?? null;
  const L = loud?.loud ?? null;
  // A true minus, as every reading in the windows has; a dash for silence.
  const fm = (x: number | undefined) => (x !== undefined && Number.isFinite(x) && x > -199 ? x.toFixed(1).replace("-", "−") : "–");
  let loudLine: string;
  if (host) loudLine = "On a clip or a set the render is matched to the clip's own loudness.";
  else if (L) {
    // Outside the measured stretch (before the channel's audio or after it) there is no reading.
    const k = Math.floor((p.playhead - L.from) / L.block);
    const at = (a: ArrayLike<number>) => (k >= 0 && k < a.length ? a[k] : undefined);
    loudLine = `Short-term (3 s) in ${fm(at(L.stIn))}, out ${fm(at(L.stOut))} LUFS · integrated in ${fm(L.intIn)}, out ${fm(L.intOut)} LUFS`;
  } else if (loud?.state === "measuring") loudLine = "Measuring loudness…";
  else if (loud?.message) loudLine = `The loudness could not be measured: ${loud.message}`;
  else loudLine = "The loudness is measured once the channel has audio.";
  const measuring = loud?.state === "measuring" && L !== null;

  const latency = v?.latency ?? 0;
  const ms = v ? (latency / v.rate) * 1000 : 0;
  const peak = L && L.peakDb > -199 ? L.peakDb : null;
  const status = v
    ? [
        measuring ? "Measuring…" : "",
        `Distortion ${(v.thd * 100).toFixed(1)}%`,
        peak !== null ? `peak ${peak.toFixed(1).replace("-", "−")} dBFS${peak > 0 ? " (over 0: lower Output or Amount)" : ""}` : "",
        `Auto-gain ${m.autoGain ? fmt(20 * Math.log10(v.comp)) : "off"}`,
        `Latency ${latency} samples (${ms.toFixed(2)} ms), compensated`,
        hearing === "removed" ? "hearing only what is added" : "",
        hearing === "original" ? "hearing the original" : "",
      ].filter(Boolean).join(" · ")
    : "";
  const q = SAT_QUALITIES.find((x) => x.id === m.quality) ?? SAT_QUALITIES[0];

  return (
    <div className="md-sat" ref={body}>
      <div className="md-sat-row">
        <span role="radiogroup" aria-label="Display" data-guide="sat-views" style={{ display: "inline-flex", gap: 6 }}>
          {VIEWS.map((x, i) => (
            <button key={x.id} role="radio" aria-checked={view === x.id} tabIndex={view === x.id ? 0 : -1} className="md-wb" data-testid={`sat-view-${x.id}`} title={`${x.name} (${i + 1})`} onKeyDown={(e) => rove(e, VIEWS, i, (y) => setView(y.id))} onClick={() => setView(x.id)}>{x.name}</button>
          ))}
        </span>
        <span style={{ flex: 1 }} />
        <button className="md-wb" data-testid="sat-bypass" data-guide="sat-bypass" aria-pressed={hearing === "original"} title="Hear the original (hold B; X latches it)" onClick={() => choose(latched.current === "original" ? null : "original")}>Bypass</button>
        <button className="md-wb" data-testid="sat-delta" data-guide="sat-delta" aria-pressed={hearing === "removed"} title="Hold to hear only what saturation adds (D)"
          onPointerDown={(e) => { e.preventDefault(); hold("ptr", "removed"); }}
          onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); e.stopPropagation(); hold("ptr", "removed"); } }}
          onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); release("ptr"); } }}
          onBlur={() => release("ptr")}>Hold for Delta</button>
      </div>
      <div className="md-sat-disp">
        <div className="md-sat-cvw" ref={cvw}>
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" data-guide="sat-display" aria-label={`Saturation display, ${view}`} aria-description={CAPTION[view]} className="md-sat-cv">
            {display()}
          </svg>
        </div>
        <div className="md-sat-meter" data-guide="sat-meter" role="group" aria-label="Even and odd harmonics">
          {(["even", "odd"] as const).map((k) => {
            const share = v ? (k === "even" ? v.even : 1 - v.even) : 0;
            return (
              <div key={k}>
                {k === "even" ? "Even" : "Odd"}
                <div className="md-sat-bar" aria-hidden="true"><i className={k === "even" ? "md-sat-ev" : "md-sat-od"} style={{ width: `${share * 100}%` }} /></div>
                <span data-testid={`sat-${k}`}>{Math.round(share * 100)}%</span>
              </div>
            );
          })}
        </div>
      </div>
      <div className="md-sat-ctl" data-guide="sat-dials">
        <Knob label="Amount" value={m.amount} min={0} max={100} def={SAT_DEFAULTS.amount} text={`${Math.round(m.amount)} %`} onCommit={(x) => set("Saturation amount", { amount: Math.round(x) })} />
        <Knob label="Color" value={m.color} min={-100} max={100} def={0} text={colorWords(m.color)} onCommit={(x) => set("Saturation color", { color: Math.round(x) })} />
        <div className="md-sat-sl" data-guide="sat-balance">
          <b>Balance</b>
          <input
            type="range"
            min={-100}
            max={100}
            step={1}
            data-testid="sat-balance"
            value={raw?.at ?? Math.round(m.balance * 100)}
            aria-label="Odd to even balance"
            aria-valuetext={balanceWords(s.balance)}
            title="Balance: shifts the distortion between odd (edgier, hollow) and even (fuller, rounder) harmonics; the amount stays the same. Double-click resets to balanced, ⌥ turns the centre detent off."
            onChange={(e) => setRaw({ at: Number(e.currentTarget.value), free: raw?.free ?? false })}
            onPointerDown={(e) => setRaw({ at: Math.round(m.balance * 100), free: e.altKey })}
            onPointerUp={later}
            onKeyDown={(e) => { if (e.altKey) setRaw({ at: raw?.at ?? Math.round(m.balance * 100), free: true }); }}
            onKeyUp={later}
            onBlur={commitBal}
            onDoubleClick={() => {
              // The first click's jump is not kept: the double-click is one step, to balanced.
              if (timer.current !== null) window.clearTimeout(timer.current);
              timer.current = null;
              setRaw(null);
              if (m.balance !== 0) set("Saturation balance", { balance: 0 });
            }}
          />
          <small className="md-dim" data-testid="sat-balance-words">Odd ◂ {balanceWords(s.balance)} ▸ Even</small>
        </div>
        <Knob label="Mix" value={m.mix * 100} min={0} max={100} def={100} text={`${Math.round(m.mix * 100)} %`} onCommit={(x) => set("Saturation mix", { mix: Math.round(x) / 100 })} />
        <Knob label="Output" value={m.outDb} min={-12} max={12} def={0} text={trim(m.outDb)} onCommit={(x) => set("Saturation output", { outDb: Math.round(x * 10) / 10 })} />
      </div>
      <div className="md-sat-row md-sat-mid">
        <label data-guide="sat-autogain" title={host ? "Measures loudness (LUFS) before and after, and sets the gain so the render is as loud as the original." : "Sets the gain so a sine at the calibration level comes out as loud as it went in; the loudness line shows how close the channel comes."}>
          <input type="checkbox" data-testid="sat-autogain" checked={m.autoGain} onChange={() => set(m.autoGain ? "Saturation auto-gain off" : "Saturation auto-gain on", { autoGain: !m.autoGain })} /> Match loudness
        </label>
        {host && (
          <label data-guide="sat-match" style={m.autoGain ? undefined : { opacity: 0.6 }}>
            <select aria-label="Match loudness over" aria-describedby={m.autoGain ? undefined : "sat-match-why"} data-testid="sat-match" style={{ width: "auto" }} disabled={!m.autoGain} title={m.autoGain ? undefined : "Turn Match loudness on to match over the clip"} value={m.match ?? ""}
              onChange={(e) => set("Saturation loudness match", { match: e.target.value === "" ? undefined : (e.target.value as "short-term" | "whole") })}>
              <option value="short-term">Short-term (3 s)</option>
              <option value="whole">Whole clip</option>
              <option value="">Reference tone only</option>
            </select>
            {!m.autoGain && <small className="md-dim" id="sat-match-why" data-testid="sat-match-why"> Turn Match loudness on to match over the clip.</small>}
          </label>
        )}
        <label data-guide="sat-quality">
          Quality{" "}
          <select aria-label="Quality (oversampling)" data-testid="sat-quality" style={{ width: "auto" }} value={q.id} title={`${q.name}: ${q.factor}× oversampling`}
            onChange={(e) => e.target.value !== m.quality && set("Saturation quality", { quality: e.target.value as SatModule["quality"] })}>
            {SAT_QUALITIES.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.factor}×)</option>)}
          </select>
        </label>
      </div>
      <div className="md-sat-row md-sat-mid" role="group" aria-label="Starting points" data-guide="sat-presets">
        {PRESETS.map(([name, a, c, b, mx]) => (
          <button key={name} className="md-wb" data-testid={`sat-preset-${name.toLowerCase()}`} title={`Amount ${a} %, Color ${colorWords(c)}, Balance ${balanceWords(b / 100)}, Mix ${mx} %`}
            onClick={() => set(`Saturation ${name}`, { amount: a, color: c, balance: b / 100, mix: mx / 100 })}>{name}</button>
        ))}
      </div>
      <div className="md-sat-ls" data-testid="sat-loudness" data-guide="sat-loudness" aria-live="off">{loudLine}</div>
      <div className="md-dim md-sat-st" role="status" data-guide="sat-status" data-testid="sat-status">{status}</div>
      <details className="md-panel" data-guide="sat-detail" style={{ marginTop: 6, display: "block" }}>
        <summary>Detail</summary>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-start", marginTop: 6 }}>
          <span style={{ display: "inline-flex", flexDirection: "column" }}>
            <NumberField label="Amount" unit="%" value={m.amount} min={0} max={100} refuse onCommit={(x) => set("Saturation amount", { amount: x })} />
            <small className="md-dim" data-testid="sat-amount-caption">{amountCaption(m.amount, v?.thd ?? null)}</small>
          </span>
          <NumberField label="Color" unit="" name="Color, from Dark −100 to Bright 100" value={m.color} min={-100} max={100} refuse onCommit={(x) => set("Saturation color", { color: x })} />
          <NumberField label="Mix" unit="%" value={m.mix * 100} min={0} max={100} refuse onCommit={(x) => set("Saturation mix", { mix: x / 100 })} />
          <NumberField label="Output" unit="dB" value={m.outDb} min={-12} max={12} refuse onCommit={(x) => set("Saturation output", { outDb: x })} />
          <NumberField label="Hardness" unit="%" value={m.hardness * 100} min={0} max={100} refuse onCommit={(x) => set("Saturation hardness", { hardness: x / 100 })} />
          <NumberField label="Calibration level" unit="dBFS" value={m.calibrationDb} min={-24} max={0} refuse onCommit={(x) => set("Saturation calibration level", { calibrationDb: x })} />
          <button className="md-wb" data-testid="sat-reset" onClick={() => set("Reset Saturation", { ...SAT_DEFAULTS })}>Reset all</button>
        </div>
      </details>
    </div>
  );
}
