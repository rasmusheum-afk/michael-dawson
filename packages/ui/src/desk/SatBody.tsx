// Saturation's window (docs/spec/modules/saturation.md; pp. 50–52). Top: Amount, Color and the
// Odd ◂ ▸ Even Balance slider with its centre detent, then Mix and Output. The display is a mirror,
// not an editor (p. 50): Wave shows the demo signal (a sine at the calibration level) going in as a
// grey ghost and coming out solid, with what saturation added shaded between; Curve shows the
// input-to-output curve; Harmonics shows exact bars for harmonics 2 to 16 of the reference sine,
// even amber and solid, odd blue and outlined, each with its number. Beside it the Even/Odd meter.
// The status line gives distortion, auto-gain and latency. Hardness, Quality, Auto-gain and the
// Calibration level sit under Detail. Every change is one named step; no Apply.
import { useEffect, useRef, useState } from "react";
import { SAT_DEFAULTS, SAT_QUALITIES, setSat, type SatModule } from "@md/project";
import type { SatView } from "./Desk.tsx";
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
  return (
    <div className="md-knob" data-testid={`sat-knob-${p.label.toLowerCase()}`}>
      <svg width={48} height={48} role="slider" tabIndex={0} aria-label={`${p.label} dial`} aria-valuemin={p.min} aria-valuemax={p.max} aria-valuenow={Math.round(v * 10) / 10} aria-valuetext={p.text}
        style={{ cursor: "ns-resize", touchAction: "none" }}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { y: e.clientY, v0: v }; }}
        onPointerMove={(e) => { const d = drag.current; if (d) setLive(clamp(d.v0 + ((d.y - e.clientY) * R) / (e.shiftKey ? 1000 : 200))); }}
        onPointerUp={() => { if (drag.current) { drag.current = null; done(v); } }}
        onDoubleClick={() => done(p.def)}
        onWheel={(e) => soon(clamp(v - (Math.sign(e.deltaY) * R) / (e.shiftKey ? 500 : 100)))}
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

  const W = 640;
  const H = 220;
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
  const body = useRef<HTMLDivElement>(null);
  const keyRef = useRef<(e: globalThis.KeyboardEvent) => void>(() => undefined);
  keyRef.current = (e) => {
    const el = e.target as HTMLElement;
    const typing = el instanceof HTMLInputElement && el.type !== "range";
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    const i = ["Digit1", "Digit2", "Digit3"].indexOf(e.code);
    if (i >= 0) {
      e.preventDefault();
      e.stopPropagation();
      setView(VIEWS[i]!.id);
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
    dlg.addEventListener("keydown", on);
    return () => dlg.removeEventListener("keydown", on);
  }, []);

  // The curve as a lookup over inputs from −1 to 1.
  const curveAt = (x: number) => {
    if (!v) return x;
    const n = v.curve.length - 1;
    const f = ((Math.max(-1, Math.min(1, x)) + 1) / 2) * n;
    const i = Math.min(n - 1, Math.floor(f));
    return v.curve[i]! + (v.curve[i + 1]! - v.curve[i]!) * (f - i);
  };

  const display = () => {
    if (!v) return <text x={W / 2} y={H / 2} textAnchor="middle" fontSize={11} fill="var(--md-text-3)">Working the curve out…</text>;
    if (view === "curve") {
      const X = (x: number) => pad + ((x + 1) / 2) * (W - 2 * pad);
      const Y = (y: number) => H / 2 - (y / 1.05) * (H / 2 - pad);
      const pts = v.curve.map((y, k) => `${X(-1 + (2 * k) / (v.curve.length - 1)).toFixed(1)},${Y(y).toFixed(1)}`).join(" ");
      return (
        <g data-testid="sat-curve">
          <line x1={X(-1)} y1={Y(-1)} x2={X(1)} y2={Y(1)} stroke="var(--md-text-3)" strokeDasharray="3 3" />
          <line x1={X(-1)} y1={Y(0)} x2={X(1)} y2={Y(0)} stroke="var(--md-line)" />
          <line x1={X(0)} y1={Y(-1.05)} x2={X(0)} y2={Y(1.05)} stroke="var(--md-line)" />
          <polyline points={pts} fill="none" stroke="var(--a)" strokeWidth={2} />
          {scope && (() => {
            const xi = Math.max(-1, Math.min(1, scope.input[scope.input.length - 1] ?? 0));
            return <circle data-testid="sat-curve-dot" cx={X(xi)} cy={Y(curveAt(xi))} r={5} fill="var(--md-text)" />;
          })()}
        </g>
      );
    }
    if (view === "harmonics") {
      const h1 = v.harmonics[0]! || 1e-9;
      const bw = (W - 2 * pad) / 15;
      const base = H - 22;
      const top = 22;
      return (
        <g data-testid="sat-harmonics">
          <defs>
            <pattern id="md-sat-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="5" stroke="var(--md-blue)" strokeWidth="1.4" opacity="0.6" />
            </pattern>
          </defs>
          {v.harmonics.slice(1).map((a, k) => {
            const j = k + 2;
            const db = 20 * Math.log10(Math.max(a, 1e-12) / h1);
            const hh = Math.max(0, (db + 80) / 80) * (base - top);
            const x = pad + k * bw + bw * 0.15;
            const even = j % 2 === 0;
            return (
              <g key={j} data-testid={`sat-h${j}`} data-db={db.toFixed(1)}>
                <rect x={x} y={base - hh} width={bw * 0.7} height={hh} fill={even ? "var(--md-amber)" : "url(#md-sat-hatch)"} stroke={even ? "none" : "var(--md-blue)"} />
                <text x={x + bw * 0.35} y={base + 12} textAnchor="middle" fontSize={9.5} fill={even ? "var(--md-amber)" : "var(--md-blue)"}>{j}</text>
                <title>{`Harmonic ${j} (${even ? "even" : "odd"}): ${db < -120 ? "none" : `${db.toFixed(1)} dB under the fundamental`}`}</title>
              </g>
            );
          })}
        </g>
      );
    }
    // Wave. Playing audio: the oscilloscope, triggered on a rising zero crossing, zoomed so the
    // louder of in and out fills the height (up to ×6). Otherwise two cycles of a sine at the
    // calibration level through the curve, said to be a preview.
    let xs: number[];
    let ys: number[];
    if (scope) {
      const N = 600;
      let st = 0;
      for (let k = 1; k < Math.min(1024, scope.input.length - N); k++) if (scope.input[k - 1]! < 0 && scope.input[k]! >= 0) { st = k; break; }
      xs = Array.from(scope.input.subarray(st, st + N));
      ys = Array.from(scope.output.subarray(st, st + N));
    } else {
      const amp = 10 ** (s.calibrationDb / 20);
      const N = 160;
      xs = Array.from({ length: N + 1 }, (_, k) => amp * Math.sin((4 * Math.PI * k) / N));
      ys = xs.map(curveAt);
    }
    let pk = 0.02;
    for (let k = 0; k < xs.length; k++) pk = Math.max(pk, Math.abs(xs[k]!), Math.abs(ys[k] ?? 0));
    const want = Math.min(6, 0.92 / pk);
    zoom.current = scope ? zoom.current + (want - zoom.current) * 0.35 : Math.min(1, want);
    const sc = zoom.current;
    const n = xs.length - 1;
    const X = (k: number) => pad + (k / n) * (W - 2 * pad);
    const Y = (y: number) => H / 2 + 6 - Math.max(-1.2, Math.min(1.2, y * sc)) * (H / 2 - pad - 10);
    const line = (a: readonly number[]) => a.map((y, k) => `${X(k).toFixed(1)},${Y(y).toFixed(1)}`).join(" ");
    const fill = `${line(ys)} ${[...xs].map((y, k) => [X(k), Y(y)] as const).reverse().map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")}`;
    return (
      <g data-testid="sat-wave" data-live={scope ? "true" : "false"} data-zoom={sc.toFixed(1)}>
        {sc < 1.05 && <><line x1={pad} x2={W - pad} y1={Y(1)} y2={Y(1)} stroke="var(--md-red)" strokeDasharray="4 3" opacity={0.7} /><line x1={pad} x2={W - pad} y1={Y(-1)} y2={Y(-1)} stroke="var(--md-red)" strokeDasharray="4 3" opacity={0.7} /></>}
        <polygon points={fill} fill="var(--md-amber)" opacity={0.3} />
        <polyline points={line(xs)} fill="none" stroke="var(--md-text-3)" strokeWidth={1.2} />
        <polyline points={line(ys)} fill="none" stroke="var(--md-text)" strokeWidth={2} />
        <text x={pad} y={14} fontSize={11} fill="var(--md-text-3)">grey: in · line: out · shaded: added{sc > 1.05 ? `   (zoom ×${sc.toFixed(1)})` : ""}</text>
        {!scope && <text x={pad} y={H - 8} fontSize={11} fill="var(--md-text-3)">{p.host ? "Preview with a sine at the calibration level." : "Preview with a sine. Press Play to see the channel at the playhead."}</text>}
      </g>
    );
  };

  const latency = v?.latency ?? 0;
  const ms = v ? (latency / v.rate) * 1000 : 0;
  return (
    <div className="md-sat" ref={body}>
      <div className="md-panel" data-guide="sat-dials" style={{ alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
        <Knob label="Amount" value={m.amount} min={0} max={100} def={SAT_DEFAULTS.amount} text={`${Math.round(m.amount)} %`} onCommit={(x) => set("Saturation amount", { amount: Math.round(x) })} />
        <Knob label="Color" value={m.color} min={-100} max={100} def={0} text={colorWords(m.color)} onCommit={(x) => set("Saturation color", { color: Math.round(x) })} />
        <Knob label="Mix" value={m.mix * 100} min={0} max={100} def={100} text={`${Math.round(m.mix * 100)} %`} onCommit={(x) => set("Saturation mix", { mix: Math.round(x) / 100 })} />
        <Knob label="Output" value={m.outDb} min={-12} max={12} def={0} text={fmt(m.outDb)} onCommit={(x) => set("Saturation output", { outDb: Math.round(x * 10) / 10 })} />
        <span role="group" aria-label="Starting points" style={{ display: "inline-flex", gap: 4, alignSelf: "center", flexWrap: "wrap" }}>
          {PRESETS.map(([name, a, c, b, mx]) => (
            <button key={name} className="md-wb" data-testid={`sat-preset-${name.toLowerCase()}`} title={`Amount ${a} %, Color ${colorWords(c)}, Balance ${balanceWords(b / 100)}, Mix ${mx} %`}
              onClick={() => set(`Saturation ${name}`, { amount: a, color: c, balance: b / 100, mix: mx / 100 })}>{name}</button>
          ))}
        </span>
      </div>
      <div className="md-panel" style={{ alignItems: "flex-start", flexWrap: "wrap", gap: 12, marginTop: 6 }}>
        <span style={{ display: "inline-flex", flexDirection: "column" }}>
          <NumberField label="Amount" unit="%" value={m.amount} min={0} max={100} refuse onCommit={(x) => set("Saturation amount", { amount: x })} />
          <small className="md-dim" data-testid="sat-amount-caption">{amountCaption(m.amount, v?.thd ?? null)}</small>
        </span>
        <span style={{ display: "inline-flex", flexDirection: "column" }}>
          <NumberField label="Color" unit="" name="Color, from Dark −100 to Bright 100" value={m.color} min={-100} max={100} refuse onCommit={(x) => set("Saturation color", { color: x })} />
          <small className="md-dim">{colorWords(m.color)}: tilts only the added harmonics</small>
        </span>
        <span style={{ display: "inline-flex", flexDirection: "column" }}>
          <label>
            Balance{" "}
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
          </label>
          <small className="md-dim" data-testid="sat-balance-words">Odd ◂ {balanceWords(s.balance)} ▸ Even</small>
        </span>
        <NumberField label="Mix" unit="%" value={m.mix * 100} min={0} max={100} refuse onCommit={(x) => set("Saturation mix", { mix: x / 100 })} />
        <NumberField label="Output" unit="dB" value={m.outDb} min={-12} max={12} refuse onCommit={(x) => set("Saturation output", { outDb: x })} />
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "stretch", marginTop: 8 }}>
        <div>
          <span role="radiogroup" aria-label="View" style={{ display: "inline-flex", gap: 4, marginBottom: 4 }}>
            {VIEWS.map((x, i) => (
              <button key={x.id} role="radio" aria-checked={view === x.id} tabIndex={view === x.id ? 0 : -1} className="md-wb" data-testid={`sat-view-${x.id}`} title={`${x.name} (${i + 1})`} onKeyDown={(e) => rove(e, VIEWS, i, (y) => setView(y.id))} onClick={() => setView(x.id)}>{x.name}</button>
            ))}
          </span>
          <svg width={W} height={H} role="img" data-guide="sat-display" aria-label={`Saturation display, ${view}`} style={{ display: "block", background: "var(--md-bg)", borderRadius: 6 }}>
            {display()}
          </svg>
          <small className="md-dim" data-testid="sat-caption" style={{ display: "block", maxWidth: W, marginTop: 3, lineHeight: 1.35 }}>{CAPTION[view]}</small>
        </div>
        <div className="md-panel" data-guide="sat-meter" role="group" aria-label="Even and odd harmonics" style={{ flexDirection: "column", justifyContent: "flex-end", gap: 6, minWidth: 64 }}>
          {(["even", "odd"] as const).map((k) => {
            const share = v ? (k === "even" ? v.even : 1 - v.even) : 0;
            return (
              <div key={k} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2 }}>
                <div aria-hidden="true" style={{ width: 14, height: 60, background: "var(--md-surface-2)", borderRadius: 3, position: "relative", overflow: "hidden" }}>
                  <i style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: `${share * 100}%`, background: k === "even" ? "var(--md-amber)" : "repeating-linear-gradient(45deg, var(--md-blue) 0 2px, transparent 2px 4px)", border: k === "odd" ? "1px solid var(--md-blue)" : undefined }} />
                </div>
                <small data-testid={`sat-${k}`}>{k === "even" ? "Even" : "Odd"} {Math.round(share * 100)}%</small>
              </div>
            );
          })}
        </div>
      </div>
      <div className="md-dim" role="status" data-guide="sat-status" data-testid="sat-status" style={{ marginTop: 6, fontSize: 12 }}>
        {v ? `Distortion ${(v.thd * 100).toFixed(1)}% · Auto-gain ${m.autoGain ? fmt(20 * Math.log10(v.comp)) : "off"} · Latency ${latency} samples (${ms.toFixed(2)} ms), compensated` : ""}
      </div>
      <details className="md-panel" data-guide="sat-detail" style={{ marginTop: 6, display: "block" }}>
        <summary>Detail</summary>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", marginTop: 6 }}>
          <NumberField label="Hardness" unit="%" value={m.hardness * 100} min={0} max={100} refuse onCommit={(x) => set("Saturation hardness", { hardness: x / 100 })} />
          <span role="radiogroup" aria-label="Quality (oversampling)" style={{ display: "inline-flex", gap: 4 }}>
            {SAT_QUALITIES.map((q, i) => (
              <button key={q.id} role="radio" aria-checked={m.quality === q.id} tabIndex={m.quality === q.id ? 0 : -1} className="md-wb" data-testid={`sat-quality-${q.id}`} title={`${q.name}: ${q.factor}× oversampling`} onKeyDown={(e) => rove(e, SAT_QUALITIES, i, (x) => set("Saturation quality", { quality: x.id }))} onClick={() => m.quality !== q.id && set("Saturation quality", { quality: q.id })}>{q.name} {q.factor}×</button>
            ))}
          </span>
          <button className="md-wb" role="switch" aria-checked={m.autoGain} data-testid="sat-autogain" onClick={() => set(m.autoGain ? "Saturation auto-gain off" : "Saturation auto-gain on", { autoGain: !m.autoGain })}>Auto-gain {m.autoGain ? "on" : "off"}</button>
          {p.host && (
            <label data-guide="sat-match" style={m.autoGain ? undefined : { opacity: 0.6 }}>Match loudness over{" "}
              <select aria-label="Match loudness over" aria-describedby={m.autoGain ? undefined : "sat-match-why"} data-testid="sat-match" style={{ width: "auto" }} disabled={!m.autoGain} title={m.autoGain ? undefined : "Turn auto-gain on to match loudness"} value={m.match ?? ""}
                onChange={(e) => set("Saturation loudness match", { match: e.target.value === "" ? undefined : (e.target.value as "short-term" | "whole") })}>
                <option value="short-term">Each 3 s (short-term)</option>
                <option value="whole">The whole clip</option>
                <option value="">Reference tone only</option>
              </select>
              {!m.autoGain && <small className="md-dim" id="sat-match-why" data-testid="sat-match-why"> Turn auto-gain on to match loudness.</small>}
            </label>
          )}
          <NumberField label="Calibration level" unit="dBFS" value={m.calibrationDb} min={-24} max={0} refuse onCommit={(x) => set("Saturation calibration level", { calibrationDb: x })} />
          <button className="md-wb" data-testid="sat-reset" onClick={() => set("Reset Saturation", { ...SAT_DEFAULTS })}>Reset all</button>
        </div>
      </details>
    </div>
  );
}
