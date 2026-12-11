// The Master EQ's window (docs/spec/modules/master-eq.md; draft pp. 73–75): one set of bands on
// the master sum. The graph shows the curve (Middle solid, Sides dashed once a band acts on
// either); the Add buttons and the chip row of bands give the keyboard and touch route; the band
// panel holds Type, Acts on, Frequency, Gain, Q, Static or Dynamic with Louder or Quieter,
// Threshold and Range, and a dynamic band's "active x% of the song". Readouts come from the
// last master render. Every change is one named step.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import {
  MEQ_MAX_BANDS, MEQ_MAX_DB, EQ_MAX_HZ, EQ_MIN_HZ, MEQ_LINEAR_THRESHOLD, MEQ_RANGE_DB, MEQ_THRESHOLD, countText, newBandKind, setMasterBypass, removeMasterModule, setMasterEqBands, useLinearMasterEq,
  type BandKind, type BandPath, type Edit, type MasterEqBand, type MasterEqModule, type Project,
} from "@md/project";
import { bandDb, fmtDb, wheelFactor } from "./taper.ts";
import { NumberField } from "./windows.tsx";
import { LinkButton } from "./LinkButton.tsx";
import { frameFor, useFill, useMovable } from "./movable.ts";
import { meqAfter, meqSideToMid } from "./meq.ts";

/** What a Master EQ from before the artifact reports after a master render (p. 75, Readouts). */
export interface MasterEqV1Readout {
  readonly inLufs: number;
  readonly outLufs: number;
  readonly sideInDb: number;
  readonly sideOutDb: number;
  readonly outTp: number;
  readonly active: readonly number[];
}

/** What the Master EQ after the owner's artifact reports: its loudness before and after, the
 *  match, the render's peak and the analysis of its input (frames × 58 band levels, dB). */
export interface MeqReadout {
  readonly linear: true;
  readonly inLufs: number;
  readonly outLufs: number;
  readonly matchDb: number;
  readonly outPeak: number;
  readonly outTp: number;
  readonly analysis: { readonly frames: number; readonly hop: number; readonly c0: number; readonly m: Float32Array; readonly s: Float32Array | null };
  readonly active: readonly number[];
}

export type MasterEqReadout = MasterEqV1Readout | MeqReadout;

interface Props {
  readonly project: Project;
  readonly mod: MasterEqModule;
  readonly report: MasterEqReadout | null;
  readonly rendering: boolean;
  onEdit(label: string, edit: (p: Project) => Edit): unknown;
  /** Play a drag's project while it lasts (null ends it); the step is recorded on release. */
  onPreview(p: Project | null): void;
  onClose(): void;
  /** The window covers the master strip, so its header carries the format switch too. */
  readonly formats?: ReactNode;
}

/** The Add buttons (p. 74), in the draft's words, with where a new band starts. */
const ADD: readonly [BandKind, string, number][] = [["peaking", "Bell", 1_000], ["lowshelf", "Low shelf", 100], ["highshelf", "High shelf", 8_000], ["highpass", "Low cut", 30], ["lowpass", "High cut", 18_000]];
const KIND_NAME = Object.fromEntries(ADD.map(([k, l]) => [k, l])) as Record<BandKind, string>;
const PATHS: readonly [BandPath, string, string][] = [["both", "Both", "Both sides"], ["mid", "Middle", "Mid"], ["side", "Sides", "Side"]];
const hasGain = (k: BandKind) => k === "peaking" || k === "lowshelf" || k === "highshelf";
const hz = (f: number) => (f < 1000 ? `${Math.round(f)} Hz` : `${(f / 1000).toFixed(2)} kHz`);
const fmt = (v: number, d = 1) => (v <= -199 ? "—" : `${v >= 0 ? "" : "−"}${Math.abs(v).toFixed(d)}`);

export function MasterEqWindow(p: Props) {
  const mod = p.mod;
  const bands = mod.bands;
  const rate = p.project.rate;
  const box = useRef<HTMLDivElement>(null);
  // An EQ takes most of the screen (owner's notes, 2026-12-10); its graph fills what is left.
  const [frame] = useState(() => frameFor("big"));
  const mv = useMovable(() => ({ x: frame.x, y: frame.y }));
  const [fill, size] = useFill<HTMLDivElement>({ w: frame.w - 26, h: 300 }, { w: 440, h: 200 });
  const [sel, setSel] = useState<number | null>(null);
  const [draft, setDraft] = useState<readonly MasterEqBand[] | null>(null);
  const grab = useRef<{ i: number; x0: number; y0: number; fx0: number; gy0: number; moved: boolean } | null>(null);
  const wheelTimer = useRef(0);
  useEffect(() => box.current?.focus(), []);
  const shown = draft ?? bands;
  const b = sel !== null ? bands[sel] : undefined;

  const commit = (next: readonly MasterEqBand[], what: string) => p.onEdit(`Master EQ · ${what}`, (q) => setMasterEqBands(q, mod.id, next));
  const set = (patch: Partial<MasterEqBand>, what: string) => {
    if (sel === null || !b) return;
    const next = bands.slice();
    next[sel] = { ...b, ...patch };
    commit(next, what);
  };
  const add = (kind: BandKind, freq: number, gainDb = 0) => {
    if (bands.length >= MEQ_MAX_BANDS) return p.onEdit("Master EQ · add band", () => ({ ok: false, reason: `The Master EQ holds at most ${MEQ_MAX_BANDS} bands.` }));
    commit([...bands, { kind, freq, q: kind === "peaking" ? 1 : 0.71, gainDb, on: true, acts: "both", dynamic: null }], `add ${KIND_NAME[kind]}`);
    setSel(bands.length);
  };
  const remove = (i: number) => {
    commit(bands.filter((_, k) => k !== i), "remove band");
    setSel(null);
  };

  // The graph.
  const W = size.w;
  const H = size.h;
  const lx = (f: number) => (Math.log(f / 20) / Math.log(20_000 / 20)) * W;
  const fx = (x: number) => 20 * 1000 ** (x / W);
  const gy = (db: number) => H / 2 - (db / MEQ_MAX_DB) * (H / 2 - 10);
  const yg = (y: number) => ((H / 2 - y) / (H / 2 - 10)) * MEQ_MAX_DB;
  const ms = shown.some((x) => x.on && x.acts !== "both");
  const curve = (path: "mid" | "side" | null) => {
    const pts: string[] = [];
    for (let x = 0; x <= W; x += 3) {
      const f = fx(x);
      const db = shown.reduce((s, k) => (k.on && (path === null || k.acts === "both" || k.acts === path) ? s + bandDb(k, f, rate) : s), 0);
      pts.push(`${x},${gy(Math.max(-MEQ_MAX_DB - 2, Math.min(MEQ_MAX_DB + 2, db))).toFixed(1)}`);
    }
    return pts.join(" ");
  };
  const handleX = (k: MasterEqBand) => Math.max(4, Math.min(W - 4, lx(k.freq)));
  const handleY = (k: MasterEqBand) => gy(hasGain(k.kind) ? k.gainDb : 0);
  const at = (e: { clientX: number; clientY: number }, el: Element) => {
    const r = el.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H] as const;
  };
  const hit = (x: number, y: number) => bands.findIndex((k) => Math.hypot(handleX(k) - x, handleY(k) - y) < 9);
  const preview = (next: readonly MasterEqBand[]) => {
    setDraft(next);
    const r = setMasterEqBands(p.project, mod.id, next);
    if (r.ok) p.onPreview(r.project);
  };
  // Drag a handle to move it (p. 74): one step on release; ⌥ moves it finer.
  const down = (e: RPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const [x, y] = at(e, e.currentTarget);
    const i = hit(x, y);
    if (i < 0) return;
    // No text selection or native drag may start from the handle's number.
    e.preventDefault();
    setSel(i);
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = { i, x0: x, y0: y, fx0: lx(bands[i]!.freq), gy0: handleY(bands[i]!), moved: false };
  };
  const move = (e: RPointerEvent<SVGSVGElement>) => {
    const g = grab.current;
    if (!g) return;
    const [x, y] = at(e, e.currentTarget);
    if (!g.moved && Math.hypot(x - g.x0, y - g.y0) < 2) return;
    g.moved = true;
    const k = e.altKey ? 0.2 : 1;
    const cur = bands[g.i]!;
    const next = bands.slice();
    next[g.i] = {
      ...cur,
      freq: Math.round(Math.min(EQ_MAX_HZ, Math.max(EQ_MIN_HZ, Math.min(0.45 * rate, fx(g.fx0 + (x - g.x0) * k))))),
      gainDb: hasGain(cur.kind) ? Math.round(Math.max(-MEQ_MAX_DB, Math.min(MEQ_MAX_DB, yg(g.gy0 + (y - g.y0) * k))) * 10) / 10 : cur.gainDb,
    };
    preview(next);
  };
  const up = () => {
    const g = grab.current;
    grab.current = null;
    if (!g?.moved) return;
    p.onPreview(null);
    if (draft) commit(draft, "band");
    setDraft(null);
  };
  // Scroll over a handle to change its width (p. 74).
  // The wheel over a band changes its width and nothing else: the window never scrolls under it.
  // React's wheel listener is passive, so this one is the browser's own.
  const graph = useRef<SVGSVGElement>(null);
  const overBand = useRef<(e: WheelEvent) => boolean>(() => false);
  overBand.current = (e) => {
    const el = graph.current;
    if (!el) return false;
    const [x, y] = at(e, el);
    return hit(x, y) >= 0;
  };
  useEffect(() => {
    const el = graph.current;
    if (!el) return;
    const on = (e: WheelEvent) => {
      if (overBand.current(e)) e.preventDefault();
    };
    el.addEventListener("wheel", on, { passive: false });
    return () => el.removeEventListener("wheel", on);
  }, []);
  // The width a wheel gesture has reached, unrounded, so a trackpad's small steps add up.
  const wheelQ = useRef<{ i: number; q: number } | null>(null);
  const wheel = (e: React.WheelEvent<SVGSVGElement>) => {
    const [x, y] = at(e, e.currentTarget);
    const i = hit(x, y);
    if (i < 0) return;
    const base = draft ?? bands;
    const cur = base[i]!;
    const next = base.slice();
    const from = wheelQ.current?.i === i ? wheelQ.current.q : cur.q;
    const q = Math.min(18, Math.max(0.1, from * wheelFactor(e, e.altKey)));
    wheelQ.current = { i, q };
    next[i] = { ...cur, q: Math.round(q * 100) / 100 };
    setSel(i);
    preview(next);
    window.clearTimeout(wheelTimer.current);
    wheelTimer.current = window.setTimeout(() => {
      wheelQ.current = null;
      p.onPreview(null);
      commit(next, "width");
      setDraft(null);
    }, 400);
  };
  const dbl = (e: React.MouseEvent<SVGSVGElement>) => {
    const [x, y] = at(e, e.currentTarget);
    const i = hit(x, y);
    if (i >= 0) {
      // Double-click a band to reset it (p. 74): flat, at its shape's starting width.
      const cur = bands[i]!;
      const next = bands.slice();
      next[i] = { ...cur, gainDb: 0, q: cur.kind === "peaking" ? 1 : 0.71, dynamic: null };
      commit(next, "reset band");
      return;
    }
    // Below 100 Hz a new band is a low shelf, above 5 kHz a high shelf (owner's notes, 2026-12-10).
    const f = Math.round(Math.min(0.45 * rate, EQ_MAX_HZ, Math.max(EQ_MIN_HZ, fx(x))));
    add(newBandKind(f), f, Math.round(Math.max(-MEQ_MAX_DB, Math.min(MEQ_MAX_DB, yg(y))) * 10) / 10);
  };
  // While the window is open the number keys pick its bands (owner's notes, 2026-12-10), except
  // while typing in a field.
  const pick = useRef<(n: number) => void>(() => undefined);
  pick.current = (n) => {
    if (n > bands.length) {
      p.onEdit(`Master EQ band ${n}`, () => ({ ok: false, reason: bands.length ? `The Master EQ has ${countText(bands.length, "band", "bands")}: there is no band ${n}.` : "The Master EQ has no bands yet: double-click the graph or use + to add one." }));
      return;
    }
    setSel(n - 1);
    graph.current?.focus();
  };
  useEffect(() => {
    const on = (e: globalThis.KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const d = /^(?:Digit|Numpad)([0-9])$/.exec(e.code);
      if (!d) return;
      const el = e.target instanceof Element ? e.target : null;
      if (el?.closest("input:not([type=range]):not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable=true]")) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) pick.current(Number(d[1]) || 10);
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, []);
  const keys = (e: KeyboardEvent<SVGSVGElement>) => {
    if (sel === null || !b) return;
    const fine = e.altKey ? 0.2 : 1;
    let nb: MasterEqBand | null = null;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      e.stopPropagation();
      return remove(sel);
    }
    if (e.key === "ArrowUp" && hasGain(b.kind)) nb = { ...b, gainDb: Math.min(MEQ_MAX_DB, Math.round((b.gainDb + 0.5 * fine) * 10) / 10) };
    if (e.key === "ArrowDown" && hasGain(b.kind)) nb = { ...b, gainDb: Math.max(-MEQ_MAX_DB, Math.round((b.gainDb - 0.5 * fine) * 10) / 10) };
    if (e.key === "ArrowRight") nb = { ...b, freq: Math.min(EQ_MAX_HZ, Math.round(b.freq * 2 ** (fine / 12))) };
    if (e.key === "ArrowLeft") nb = { ...b, freq: Math.max(EQ_MIN_HZ, Math.round(b.freq / 2 ** (fine / 12))) };
    if (!nb) return;
    e.preventDefault();
    e.stopPropagation();
    const next = bands.slice();
    next[sel] = nb;
    commit(next, "band");
  };
  const label = (k: MasterEqBand, i: number) =>
    `Band ${i + 1}: ${KIND_NAME[k.kind]} at ${hz(k.freq)}${hasGain(k.kind) ? `, ${fmtDb(k.gainDb)} dB` : ""}, ${PATHS.find((x) => x[0] === k.acts)![1]}${k.dynamic ? `, dynamic ${k.dynamic.dir} than ${k.dynamic.thresholdDb} dB by ${fmtDb(k.dynamic.rangeDb)} dB` : ""}${k.on ? "" : " (off)"}`;
  const r = p.report && !("linear" in p.report) ? p.report : null;
  // The Master EQ after the artifact reports the share as 0 to 1, and its Side readout comes from
  // its analysis (the artifact's tile): before, and after the bands as they are now.
  const lin = p.report && "linear" in p.report ? p.report : null;
  const active = (i: number) => (r ? (r.active.length === bands.length ? r.active[i] : undefined) : lin && lin.active.length === bands.length ? lin.active[i]! * 100 : undefined);
  const sides = useMemo(() => {
    if (!lin || !mod.linear || !lin.analysis.s) return null;
    const before = meqSideToMid(lin.analysis, rate);
    const after = meqSideToMid(meqAfter(lin.analysis, bands, mod.linear, false), rate);
    return before === null || after === null ? null : ([before, after] as const);
  }, [lin, mod.linear, bands, rate]);
  const thrRange = mod.linear ? MEQ_LINEAR_THRESHOLD : MEQ_THRESHOLD;

  return (
    <div
      ref={box}
      className={`md-win md-lv md-glass md-mwin md-big md-meqwin${mod.bypass ? " md-off" : ""}`}
      style={{ left: mv.pos.x, top: mv.pos.y, ["--h" as string]: 32, ["--s" as string]: 74, width: frame.w, height: frame.h ?? undefined }}
      role="dialog"
      aria-label="Master EQ, Master"
      tabIndex={-1}
      onKeyDownCapture={mv.moveKey}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          p.onClose();
        }
        const field = (e.target as HTMLElement).closest("button, input, select, textarea, svg") !== null;
        if (!e.metaKey && !e.ctrlKey && (["Delete", "Backspace", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key) || ["Equal", "Minus", "Digit0"].includes(e.code) || (field && (e.key === " " || e.key === "Enter")))) e.stopPropagation();
      }}
    >
      <header {...mv.header} title="Drag to move the window (⌥⇧ and the arrows move it too)" data-guide="window">
        <b>Master EQ</b>
        <span className="md-chip">Master</span>
        <span style={{ flex: 1 }} />
        {p.formats}
        <LinkButton project={p.project} id={mod.id} name="Master EQ" onEdit={p.onEdit} />
        <button className="md-wb" aria-pressed={mod.bypass} aria-label={mod.bypass ? "Switch Master EQ back on" : "Bypass Master EQ"} onClick={() => p.onEdit(`Master EQ · ${mod.bypass ? "on" : "bypass"}`, (q) => setMasterBypass(q, mod.id, !mod.bypass))}>{mod.bypass ? "Bypassed" : "On"}</button>
        <button className="md-wb" aria-label="Remove Master EQ" onClick={() => { p.onEdit("Remove · Master EQ · Master", (q) => removeMasterModule(q, mod.id)); p.onClose(); }}>Remove</button>
        <button className="md-wb" aria-label="Close Master EQ" onClick={p.onClose}>×</button>
      </header>
      <div className="md-wbody">
        {!mod.linear && (
          <div className="md-st-old md-meq-old" data-guide="meq-use-linear">
            <span>This Master EQ is from before the Master EQ artifact: its bands are version one's (minimum phase, the EQ's dynamics), so the project sounds as it did.</span>
            <button type="button" className="md-pp-btn md-pp-sm" data-testid="meq-use-linear" onClick={() => p.onEdit("Master EQ · use the linear-phase EQ", (q) => useLinearMasterEq(q, mod.id))}>Use the linear-phase EQ</button>
          </div>
        )}
        <div ref={fill} className="md-fill">
        <svg
          ref={graph}
          className="md-meq-graph"
          viewBox={`0 0 ${W} ${H}`}
          width={W}
          height={H}
          tabIndex={0}
          role="img"
          data-testid="meq-graph"
          aria-label={`Master EQ graph. ${bands.length === 0 ? "No bands." : `${bands.map(label).join(". ")}.`}${ms ? " Middle is the solid line, Sides the dashed one." : ""}`}
          onDoubleClick={dbl}
          onKeyDown={keys}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onWheel={wheel}
        >
          {[50, 100, 200, 500, 1000, 2000, 5000, 10000].map((f) => <line key={f} x1={lx(f)} x2={lx(f)} y1={0} y2={H} stroke="var(--md-line)" />)}
          {[-12, -6, 0, 6, 12].map((d) => <line key={d} x1={0} x2={W} y1={gy(d)} y2={gy(d)} stroke="var(--md-line)" strokeWidth={d === 0 ? 1.6 : 1} />)}
          {[-12, -6, 0, 6, 12].map((d) => <text key={`g${d}`} x={3} y={gy(d) - 2} fill="var(--md-text-3)" fontSize={9}>{d > 0 ? `+${d}` : d === 0 ? "0 dB" : `−${-d}`}</text>)}
          {[[100, "100"], [1000, "1k"], [10000, "10k"]].map(([f, l]) => <text key={l} x={lx(f as number) + 3} y={H - 4} fill="var(--md-text-3)" fontSize={10}>{l}</text>)}
          <polyline points={curve(ms ? "mid" : null)} fill="none" stroke={mod.bypass ? "var(--md-text-3)" : "var(--md-amber)"} strokeWidth={2} />
          {ms && <polyline points={curve("side")} fill="none" stroke={mod.bypass ? "var(--md-text-3)" : "var(--md-amber)"} strokeWidth={1.6} strokeDasharray="5 4" />}
          {shown.map((k, i) => {
            const x = handleX(k);
            const y = handleY(k);
            const d = k.dynamic;
            return (
              <g key={i}>
                {d && hasGain(k.kind) && <line x1={x} x2={x} y1={y} y2={gy(Math.max(-MEQ_MAX_DB, Math.min(MEQ_MAX_DB, k.gainDb + d.rangeDb)))} stroke="var(--md-text-2)" strokeDasharray="3 3" />}
                <circle cx={x} cy={y} r={i === sel ? 8 : 6.5} fill={k.on ? (k.acts === "side" ? "var(--md-bg)" : "var(--md-text)") : "var(--md-surface-3)"} stroke={i === sel ? "var(--md-blue)" : "var(--md-text)"} strokeWidth={2} />
                <text x={x - 3} y={y + 3} fontSize={8} fontWeight={600} fill={k.acts === "side" ? "var(--md-text)" : "var(--md-bg)"}>{k.acts === "both" ? i + 1 : k.acts === "mid" ? "M" : "S"}</text>
              </g>
            );
          })}
        </svg>
        </div>
        <div className="md-meq-add" role="group" aria-label="Add a band">
          {ADD.map(([k, l, f]) => <button key={k} className="md-wb" onClick={() => add(k, f)}>+ {l}</button>)}
        </div>
        <div className="md-meq-chips" role="group" aria-label="Bands">
          {bands.length === 0 && <span className="md-hint">No bands. Double-click the graph or use + to add one.</span>}
          {bands.map((k, i) => (
            <button key={i} className="md-wb" aria-pressed={i === sel} aria-label={label(k, i)} onClick={() => setSel(i === sel ? null : i)}>
              {i + 1} {KIND_NAME[k.kind]} {hz(k.freq)}{k.acts !== "both" ? ` · ${k.acts === "mid" ? "M" : "S"}` : ""}{k.dynamic ? " · dyn" : ""}
            </button>
          ))}
        </div>
        <div className="md-panel" aria-live="polite">
          {!b || sel === null ? (
            <span className="md-hint">Select a band to change it. Arrows nudge it, ⌥ finer, Delete removes it.</span>
          ) : (
            <>
              <label>Type <select value={b.kind} onChange={(e) => {
                const kind = e.target.value as BandKind;
                set({ kind, dynamic: hasGain(kind) ? b.dynamic : null }, "type");
              }}>{ADD.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
              <span role="radiogroup" aria-label="Acts on" className="md-tabs">
                {PATHS.map(([k, l, tip]) => (
                  <label key={k} title={tip}><input type="radio" name={`meq-acts-${mod.id}`} checked={b.acts === k} onChange={() => set({ acts: k }, `acts on ${l}`)} /> {l}</label>
                ))}
              </span>
              <NumberField refuse label="Frequency" unit="Hz" value={b.freq} min={EQ_MIN_HZ} max={EQ_MAX_HZ} onCommit={(v) => set({ freq: v }, "frequency")} />
              {hasGain(b.kind) && <NumberField refuse label="Gain" unit="dB" value={b.gainDb} min={-MEQ_MAX_DB} max={MEQ_MAX_DB} onCommit={(v) => set({ gainDb: v }, "gain")} />}
              <NumberField refuse label="Q" unit="" value={b.q} min={0.1} max={18} onCommit={(v) => set({ q: v }, "Q")} />
              <button className="md-wb" aria-pressed={b.on} onClick={() => set({ on: !b.on }, b.on ? "band off" : "band on")}>{b.on ? "Band on" : "Band off"}</button>
              <button className="md-wb" onClick={() => remove(sel)}>Remove band</button>
              {hasGain(b.kind) && (
                <span role="radiogroup" aria-label="Static or dynamic" className="md-tabs">
                  <label><input type="radio" name={`meq-dyn-${mod.id}`} checked={!b.dynamic} onChange={() => set({ dynamic: null }, "static")} /> Static</label>
                  <label><input type="radio" name={`meq-dyn-${mod.id}`} checked={!!b.dynamic} onChange={() => set({ dynamic: { dir: "louder", thresholdDb: -30, rangeDb: b.gainDb > 0 ? -3 : -3 } }, "dynamic")} /> Dynamic</label>
                </span>
              )}
              {b.dynamic && (
                <>
                  <span role="radiogroup" aria-label="Active when" className="md-tabs">
                    {(["louder", "quieter"] as const).map((d) => (
                      <label key={d}><input type="radio" name={`meq-dir-${mod.id}`} checked={b.dynamic!.dir === d} onChange={() => set({ dynamic: { ...b.dynamic!, dir: d } }, d === "louder" ? "louder" : "quieter")} /> {d === "louder" ? "Louder" : "Quieter"}</label>
                    ))}
                  </span>
                  <NumberField refuse label="Threshold" unit="dB" value={b.dynamic.thresholdDb} min={thrRange[0]} max={thrRange[1]} onCommit={(v) => set({ dynamic: { ...b.dynamic!, thresholdDb: v } }, "threshold")} />
                  <NumberField refuse label="Range" unit="dB" value={b.dynamic.rangeDb} min={-MEQ_RANGE_DB} max={MEQ_RANGE_DB} onCommit={(v) => set({ dynamic: { ...b.dynamic!, rangeDb: v } }, "range")} />
                  <span data-testid="meq-active">{active(sel) === undefined ? (p.rendering ? "active …" : "active — (renders with the master)") : `active ${active(sel)!.toFixed(0)}% of the song`}</span>
                </>
              )}
            </>
          )}
        </div>
        <dl className="md-readout" data-testid="meq-readout" aria-label="Master EQ readouts">
          {r ? (
            <>
              <dt>Loudness</dt><dd>{fmt(r.inLufs)} → {fmt(r.outLufs)} LUFS</dd>
              <dt>Sides to Middle</dt><dd>{fmt(r.sideInDb)} → {fmt(r.sideOutDb)} dB</dd>
              <dt>Peak</dt><dd>{fmt(r.outTp)} dBTP after the EQ</dd>
            </>
          ) : lin ? (
            <>
              <dt>Loudness</dt><dd>{fmt(lin.inLufs)} → {fmt(lin.outLufs)} LUFS{mod.linear?.match ? `, matched by ${lin.matchDb >= 0 ? "+" : ""}${fmt(lin.matchDb)} dB` : ""}</dd>
              {sides && (<><dt>Sides to Middle</dt><dd>{fmt(sides[0])} → {fmt(sides[1])} dB</dd></>)}
              <dt>Peak</dt><dd>{fmt(lin.outTp)} dBTP after the EQ</dd>
            </>
          ) : (
            <dd>{p.rendering ? "Rendering the master…" : "The readouts appear when the master has rendered."}</dd>
          )}
        </dl>
      </div>
    </div>
  );
}
