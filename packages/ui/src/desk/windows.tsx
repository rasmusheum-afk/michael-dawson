// Module windows on the Desk (docs/spec/rooms/desk.md; pp. 12–13, 40, 42–50). A floating,
// draggable glass window beside its strip. Header: logo, name, strip chip, bypass, remove, close.
// Esc closes it. Bodies: Utility (gain), Pan+ (format tabs, pan and the binaural scene), the EQ graph
// and the Compressor curve. Every change is one named step; drags preview and commit on release.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { auxNode, sendNode } from "@md/graph";
import {
  FADER_MAX_DB, FADER_MIN_DB, setReverb, setSend, type ReverbModule,
  lockSendComp, setSendComp, SEND_COMP_MODES, SEND_COMP_STRENGTH_MAX,
  MASTER_ID, PRESET_KINDS, type Module,
  removeModule, setCompTiming, setCurve, setEqBands, setModuleBypass, setPan, setUtility,
  CURVE_MAX, CURVE_MAX_NODES, CURVE_MIN, EQ_MAX_BANDS, EQ_MAX_DB, EQ_MAX_HZ, EQ_MIN_HZ, MODULE_NAMES, UTILITY_MAX_DB, UTILITY_MIN_DB,
  type BandKind, type CompModule, type CurveNode, type EqBand, type EqModule, type Project, type Track,
} from "@md/project";
import type { DeskProps, DeskWindow } from "./Desk.tsx";
import { Slider } from "./Slider.tsx";
import { NoiseBody } from "./NoiseBody.tsx";
import { RiderBody } from "./RiderBody.tsx";
import { PitchBody } from "./PitchBody.tsx";
import { BloomBody } from "./BloomBody.tsx";
import { SatBody } from "./SatBody.tsx";
import { ChorusBody } from "./ChorusBody.tsx";
import { SpectralBody } from "./SpectralBody.tsx";
import { DelayBody } from "./DelayBody.tsx";
import { DitherBody, TapeBody } from "./ToolBodies.tsx";
import { PanPlusBody } from "./PanBody.tsx";
import { automated } from "./automated.ts";
import { LinkButton } from "./LinkButton.tsx";
import { bandDb, dbAt, fmtDb, posOf } from "./taper.ts";

export interface WinProps extends DeskProps {
  readonly win: DeskWindow;
  readonly track: Track;
  readonly label: string;
  readonly aux: boolean;
  /** The window belongs to a clip or a set (the Effects chip), not a strip. */
  readonly host?: "clip" | "set";
}

export function ModuleWindow(p: WinProps) {
  const t = p.track;
  const m = t.modules.find((x) => x.id === p.win.key) ?? null;
  const name = p.win.key === "utility" ? "Utility" : p.win.key === "pan" ? "Pan+" : p.win.key === "send" ? "Send" : m ? MODULE_NAMES[m.kind] : null;
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [pos, setPos] = useState({ x: p.win.x, y: p.win.y });
  useEffect(() => box.current?.focus(), []);
  // A tall window opens high enough to fit the page, and moves up again when Detail opens; it can still be dragged anywhere.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => {
      const r = el.getBoundingClientRect();
      const over = r.bottom - (window.innerHeight - 8);
      if (over > 0) setPos((q) => ({ ...q, y: Math.max(48, q.y - over) }));
      const wide = r.right - (window.innerWidth - 8);
      if (wide > 0) setPos((q) => ({ ...q, x: Math.max(8, q.x - wide) }));
    };
    fit();
    // A <details> does not bubble its toggle: listen in the capture phase.
    const grew = () => requestAnimationFrame(fit);
    el.addEventListener("toggle", grew, true);
    return () => el.removeEventListener("toggle", grew, true);
  }, []);
  if (!name) return null;
  const off = p.win.key === "utility" ? t.utility.bypass : (m?.bypass ?? false);
  const close = () => {
    // A clip's or set's window hands focus back to the Effects card's entry, or to the Deck.
    if (p.host && box.current?.contains(document.activeElement)) {
      const back = (m && document.querySelector<HTMLElement>(`[data-testid="fx-open-${m.kind}"]`)) ?? document.querySelector<HTMLElement>('[data-testid="deck-canvas"]');
      if (back && back.tabIndex < 0 && !back.hasAttribute("tabindex")) back.tabIndex = -1;
      back?.focus();
    }
    p.onWindows(p.windows.filter((w) => w !== p.win));
  };
  const bypass = () => {
    if (p.win.key === "utility") p.onEdit(`${!off ? "Bypass" : "Unbypass"} · Utility · ${t.name}`, (q) => setUtility(q, t.id, { bypass: !off }));
    else if (m) p.onEdit(`${!off ? "Bypass" : "Unbypass"} · ${name} · ${t.name}`, (q) => setModuleBypass(q, t.id, m.id, !off));
  };
  const head = (e: RPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX - pos.x, y: e.clientY - pos.y };
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
      return;
    }
    // Keys pressed inside a window belong to it: Delete and the arrows never reach the Deck or the
    // Desk behind it (a bare Delete would remove the selected clip). Shortcuts
    // with ⌘ or Ctrl, such as ⌘Z, still go through.
    // Space plays as everywhere, except on a button or field, where it presses or types.
    const field = (e.target as HTMLElement).closest("button, input, select, textarea") !== null;
    // So do the zoom keys (+, − and 0), which would otherwise zoom the Deck behind the window.
    // Digits belong to the window too (views, solos): they never change the Deck's set tier.
    const typing = (e.target as HTMLElement).closest("input:not([type=range]), textarea, select") !== null;
    if (!e.metaKey && !e.ctrlKey && !e.altKey && /^(Digit|Numpad)[0-9]$/.test(e.code) && !typing) {
      e.stopPropagation();
      return;
    }
    // Bare letters belong to the window as well (Q would quantize the clip behind it), except the
    // keys that work everywhere: A arms, B holds, D the difference, X compares, Y History, H the Guide.
    if (!e.metaKey && !e.ctrlKey && !e.altKey && /^Key[A-Z]$/.test(e.code) && !"ABDXYH".includes(e.code.slice(3))) {
      e.stopPropagation();
      return;
    }
    if (!e.metaKey && !e.ctrlKey && (["Delete", "Backspace", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key) || ["Equal", "Minus", "Digit0", "NumpadAdd", "NumpadSubtract", "Numpad0"].includes(e.code) || (field && (e.key === " " || e.key === "Enter")))) e.stopPropagation();
  };
  const livery = p.win.key === "utility" ? [215, 12] : p.win.key === "pan" ? [200, 14] : p.win.key === "send" ? [36, 12] : m?.kind === "eq" ? [214, 68] : m?.kind === "reverb" ? [172, 64] : m?.kind === "noise" ? [188, 40] : m?.kind === "rider" ? [148, 56] : m?.kind === "pitch" || m?.kind === "bloom" ? [328, 80] : m?.kind === "sat" ? [356, 68] : m?.kind === "chorus" ? [236, 56] : m?.kind === "spectral" ? [46, 70] : m?.kind === "delay" ? [262, 50] : [24, 78];
  return (
    <div
      ref={box}
      className={`md-win md-lv md-glass${off ? " md-off" : ""}`}
      style={{ left: pos.x, top: pos.y, ["--h" as string]: livery[0], ["--s" as string]: livery[1] }}
      role="dialog"
      aria-label={p.host ? `${name}, ${p.host} ${t.name}` : `${name}, ${p.aux ? "aux" : "channel"} ${p.label} ${t.name}`}
      tabIndex={-1}
      onKeyDown={key}
      onPointerDown={() => p.selected !== t.id && p.onSelect(t.id)}
    >
      <header
        onPointerDown={head}
        onPointerMove={(e) => drag.current && setPos({ x: Math.max(8 - 380, e.clientX - drag.current.x), y: Math.min(window.innerHeight - 40, Math.max(48, e.clientY - drag.current.y)) })}
        onPointerUp={() => (drag.current = null)}
      >
        <b>{name}</b>
        <span className="md-chip">{p.label} · {t.name}</span>
        <span style={{ flex: 1 }} />
        {m && t.id === "master" && <LinkButton project={p.project} id={m.id} name={name} onEdit={p.onEdit} />}
        {p.win.key !== "pan" && p.win.key !== "send" && (
          <button className="md-wb" aria-pressed={off} aria-label={off ? `Switch ${name} back on` : `Bypass ${name}`} title="Bypass (⌥-click the tile)" onClick={bypass}>{off ? "Bypassed" : "On"}</button>
        )}
        {m && (
          <button className="md-wb" aria-label={`Remove ${name}`} title="Remove (Delete on the tile)" onClick={() => {
            p.onEdit(`Remove · ${name} · ${t.name}`, (q) => removeModule(q, t.id, m.id));
            close();
          }}>Remove</button>
        )}
        <button className="md-wb" aria-label={`Close ${name}`} title="Close (Esc)" onClick={close}>×</button>
      </header>
      <div className="md-wbody">
        {p.win.key === "utility" && <UtilityBody {...p} />}
        {p.win.key === "pan" && <PanPlusBody {...p} />}
        {m?.kind === "eq" && <EqBody {...p} m={m} />}
        {m?.kind === "comp" && <CompBody {...p} m={m} index={t.modules.indexOf(m)} />}
        {m?.kind === "reverb" && <ReverbBody {...p} m={m} />}
        {m?.kind === "noise" && <NoiseBody {...p} m={m} />}
        {m?.kind === "rider" && <RiderBody {...p} m={m} />}
        {m?.kind === "pitch" && <PitchBody {...p} m={m} />}
        {m?.kind === "bloom" && <BloomBody {...p} m={m} />}
        {m?.kind === "sat" && <SatBody {...p} m={m} />}
        {m?.kind === "chorus" && <ChorusBody {...p} m={m} />}
        {m?.kind === "spectral" && <SpectralBody {...p} m={m} />}
        {m?.kind === "delay" && <DelayBody {...p} m={m} />}
        {m?.kind === "tape" && <TapeBody {...p} m={m} />}
        {m?.kind === "dither" && <DitherBody {...p} m={m} />}
        {p.win.key === "send" && <SendBody {...p} />}
        {m && p.presets && t.id !== MASTER_ID && PRESET_KINDS.includes(m.kind) && <PresetRow presets={p.presets} hostId={t.id} moduleId={m.id} kind={m.kind} name={name} />}
      </div>
    </div>
  );
}

/** Presets from the Library's Presets/<Module> folder: pick one and Load (one step), or save
 *  the settings as a new one under a name. */
function PresetRow(p: { presets: NonNullable<WinProps["presets"]>; hostId: string; moduleId: string; kind: Module["kind"]; name: string }) {
  const names = p.presets.names(p.kind);
  const [pick, setPick] = useState("");
  const [naming, setNaming] = useState<string | null>(null);
  // Leaving the name field hands focus back to Save as preset…, so the keyboard stays in the window.
  const saveBtn = useRef<HTMLButtonElement>(null);
  const wasNaming = useRef(false);
  useEffect(() => {
    if (naming === null && wasNaming.current) saveBtn.current?.focus();
    wasNaming.current = naming !== null;
  }, [naming]);
  const chosen = names?.includes(pick) ? pick : "";
  const save = async () => {
    if (naming === null) return;
    if (await p.presets.save(p.hostId, p.moduleId, naming)) {
      setPick(naming.trim());
      setNaming(null);
    }
  };
  return (
    <div className="md-row" data-guide="presets" style={{ marginTop: 6, paddingTop: 6, borderTop: "1px solid var(--md-line)", flexWrap: "wrap" }}>
      <span className="md-lbl">Preset</span>
      {naming === null ? (
        <>
          <select aria-label={`${p.name} presets`} data-testid="preset-pick" value={chosen} disabled={!names?.length} onChange={(e) => setPick(e.target.value)}>
            <option value="">{names === null ? "Reading…" : names.length ? "Choose a preset" : "None saved yet"}</option>
            {names?.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
          <button className="md-btn" data-testid="preset-load" disabled={!chosen} onClick={() => void p.presets.load(p.hostId, p.moduleId, chosen)}>Load</button>
          <button ref={saveBtn} className="md-btn" data-testid="preset-save" onClick={() => setNaming("")}>Save as preset…</button>
        </>
      ) : (
        <>
          <input
            autoFocus
            aria-label={`Name of the new ${p.name} preset`}
            data-testid="preset-name"
            value={naming}
            maxLength={60}
            placeholder="Preset name"
            onChange={(e) => setNaming(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void save();
              if (e.key === "Escape") {
                e.stopPropagation();
                setNaming(null);
              }
            }}
          />
          <button className="md-btn" onClick={() => void save()}>Save</button>
          <button className="md-btn" onClick={() => setNaming(null)}>Cancel</button>
        </>
      )}
    </div>
  );
}

function preview(p: WinProps, r: ReturnType<typeof setPan>): void {
  if (r.ok) p.onPreview(r.project);
}

function UtilityBody(p: WinProps) {
  const t = p.track;
  const [live, setLive] = useState<number | null>(null);
  const v = live ?? t.utility.db;
  return (
    <div className="md-row">
      <span className="md-lbl">Gain</span>
      <Slider
        className="md-hbar"
        label={`Utility gain, ${t.name}`}
        value={v}
        min={UTILITY_MIN_DB}
        max={UTILITY_MAX_DB}
        step={0.5}
        fine={0.1}
        neutral={0}
        text={(x) => `${fmtDb(x)} dB`}
        onPreview={(x) => { setLive(x); if (x === null) p.onPreview(null); else preview(p, setUtility(p.project, t.id, { db: x })); }}
        onCommit={(x) => p.onEdit(`Utility · ${t.name}`, (q) => setUtility(q, t.id, { db: x }))}
      ><i /></Slider>
      <output className="md-val">{fmtDb(v)} dB</output>
    </div>
  );
}

/** Read colours from CSS variables on every redraw (CLAUDE.md, interface rules). */
export function paintSetup(c: HTMLCanvasElement): { g: CanvasRenderingContext2D; w: number; h: number; v: (n: string) => string } | null {
  const dpr = window.devicePixelRatio || 1;
  const w = c.clientWidth;
  const h = c.clientHeight;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  const g = c.getContext("2d");
  if (!g) return null;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const css = getComputedStyle(c);
  return { g, w, h, v: (n) => css.getPropertyValue(n).trim() };
}

// ---- EQ (pp. 42–47): add a point, drag it; everything else only for the selected point. ----

const KINDS: readonly [BandKind, string][] = [["peaking", "Bell"], ["lowshelf", "Low shelf"], ["highshelf", "High shelf"], ["highpass", "High-pass"], ["lowpass", "Low-pass"]];

function EqBody(p: WinProps & { m: EqModule }) {
  const t = p.track;
  const rate = p.project.rate;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [draft, setDraft] = useState<readonly EqBand[] | null>(null);
  const drag = useRef<{ i: number; fx: number; gy: number; x0: number; y0: number; moved: boolean } | null>(null);
  const wheelTimer = useRef(0);
  const bands = draft ?? p.m.bands;
  const W = 420;
  const H = 210;
  const lx = (f: number) => (Math.log(f / EQ_MIN_HZ) / Math.log(EQ_MAX_HZ / EQ_MIN_HZ)) * W;
  const fx = (x: number) => EQ_MIN_HZ * (EQ_MAX_HZ / EQ_MIN_HZ) ** (x / W);
  const gy = (db: number) => H / 2 - (db / EQ_MAX_DB) * (H / 2 - 8);
  const yg = (y: number) => ((H / 2 - y) / (H / 2 - 8)) * EQ_MAX_DB;
  const total = (f: number) => bands.reduce((s, b) => (b.on ? s + bandDb(b, f, rate) : s), 0);
  const label = (b: EqBand) => `${KINDS.find((k) => k[0] === b.kind)?.[1]} at ${b.freq < 1000 ? `${Math.round(b.freq)} Hz` : `${(b.freq / 1000).toFixed(2)} kHz`}${b.kind === "peaking" || b.kind.endsWith("shelf") ? `, ${fmtDb(b.gainDb)} dB` : ""}, Q ${b.q.toFixed(2)}`;

  useEffect(() => {
    const c = canvas.current;
    const s = c && paintSetup(c);
    if (!s) return;
    const { g, v } = s;
    g.strokeStyle = v("--md-line");
    g.lineWidth = 1;
    for (const f of [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
      g.beginPath();
      g.moveTo(lx(f) + 0.5, 0);
      g.lineTo(lx(f) + 0.5, H);
      g.stroke();
    }
    for (const d of [-12, -6, 0, 6, 12]) {
      g.beginPath();
      g.moveTo(0, gy(d) + 0.5);
      g.lineTo(W, gy(d) + 0.5);
      g.stroke();
    }
    g.fillStyle = v("--md-text-3");
    g.font = `10px ${v("--md-mono")}`;
    for (const [f, l] of [[100, "100"], [1000, "1k"], [10000, "10k"]] as const) g.fillText(l, lx(f) + 3, H - 4);
    if (sel !== null && bands[sel]) {
      const b = bands[sel]!;
      g.fillStyle = v("--md-blue");
      g.globalAlpha = 0.18;
      g.beginPath();
      g.moveTo(0, gy(0));
      for (let x = 0; x <= W; x += 2) g.lineTo(x, gy(Math.max(-EQ_MAX_DB, Math.min(EQ_MAX_DB, bandDb(b, fx(x), rate)))));
      g.lineTo(W, gy(0));
      g.fill();
      g.globalAlpha = 1;
    }
    g.strokeStyle = p.m.bypass ? v("--md-text-3") : v("--md-orange");
    g.lineWidth = 2;
    g.setLineDash(p.m.bypass ? [4, 4] : []);
    g.beginPath();
    for (let x = 0; x <= W; x += 2) {
      const y = gy(Math.max(-EQ_MAX_DB - 2, Math.min(EQ_MAX_DB + 2, total(fx(x)))));
      if (x === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
    g.setLineDash([]);
    bands.forEach((b, i) => {
      const y = b.kind === "peaking" || b.kind.endsWith("shelf") ? gy(b.gainDb) : gy(0);
      g.beginPath();
      g.arc(lx(b.freq), y, i === sel ? 7 : 5.5, 0, Math.PI * 2);
      g.fillStyle = b.on ? v("--md-text") : v("--md-surface-3");
      g.fill();
      g.strokeStyle = i === sel ? v("--md-blue") : v("--md-bg");
      g.lineWidth = 2;
      g.stroke();
      g.fillStyle = v("--md-bg");
      g.font = `600 8px ${v("--md-mono")}`;
      g.fillText(String(i + 1), lx(b.freq) - 2.5, y + 3);
    });
  });

  const commit = (next: readonly EqBand[], what: string) => p.onEdit(`EQ ${what} · ${t.name}`, (q) => setEqBands(q, t.id, p.m.id, next));
  const hit = (x: number, y: number) => bands.findIndex((b) => Math.hypot(lx(b.freq) - x, (b.kind === "peaking" || b.kind.endsWith("shelf") ? gy(b.gainDb) : gy(0)) - y) < 9);
  const at = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H] as const;
  };
  const clampBand = (b: EqBand): EqBand => ({ ...b, freq: Math.min(EQ_MAX_HZ, Math.max(EQ_MIN_HZ, b.freq)), gainDb: Math.round(Math.min(EQ_MAX_DB, Math.max(-EQ_MAX_DB, b.gainDb)) * 10) / 10 });

  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    const [x, y] = at(e);
    const i = hit(x, y);
    e.currentTarget.focus();
    if (i < 0) return setSel(null);
    setSel(i);
    if (e.altKey) {
      commit(bands.filter((_, k) => k !== i), "remove point");
      setSel(null);
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { i, fx: lx(bands[i]!.freq), gy: gy(bands[i]!.gainDb), x0: x, y0: y, moved: false };
  };
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d) return;
    const [x, y] = at(e);
    const k = e.altKey ? 0.2 : 1;
    const b = bands[d.i]!;
    const next = bands.slice();
    next[d.i] = clampBand({ ...b, freq: Math.round(fx(d.fx + (x - d.x0) * k)), gainDb: yg(d.gy + (y - d.y0) * k) });
    d.moved = true;
    setDraft(next);
    const r = setEqBands(p.project, t.id, p.m.id, next);
    if (r.ok) p.onPreview(r.project);
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    p.onPreview(null);
    if (d?.moved && draft) commit(draft, "point");
    setDraft(null);
  };
  const dbl = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const [x, y] = at(e);
    if (hit(x, y) >= 0) return;
    if (bands.length >= EQ_MAX_BANDS) return p.onEdit("EQ add point", () => ({ ok: false, reason: `An EQ holds at most ${EQ_MAX_BANDS} points.` }));
    commit([...bands, clampBand({ kind: "peaking", freq: Math.round(fx(x)), q: 1, gainDb: yg(y), on: true })], "add point");
    setSel(bands.length);
  };
  const wheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const [x, y] = at(e);
    const i = hit(x, y);
    if (i < 0) return;
    const next = bands.slice();
    const b = next[i]!;
    next[i] = { ...b, q: Math.round(Math.min(18, Math.max(0.1, b.q * (e.deltaY > 0 ? 0.92 : 1.087) ** (e.shiftKey ? 0.25 : 1))) * 100) / 100 };
    setSel(i);
    setDraft(next);
    const r = setEqBands(p.project, t.id, p.m.id, next);
    if (r.ok) p.onPreview(r.project);
    window.clearTimeout(wheelTimer.current);
    wheelTimer.current = window.setTimeout(() => {
      p.onPreview(null);
      commit(next, "width");
      setDraft(null);
    }, 400);
  };
  const keys = (e: KeyboardEvent<HTMLCanvasElement>) => {
    if (sel === null || !bands[sel]) return;
    const b = bands[sel]!;
    let nb: EqBand | null = null;
    const fine = e.altKey ? 0.2 : 1;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      e.stopPropagation();
      commit(bands.filter((_, k) => k !== sel), "remove point");
      setSel(null);
      return;
    }
    if (e.key === "ArrowUp") nb = { ...b, gainDb: b.gainDb + 0.5 * fine };
    if (e.key === "ArrowDown") nb = { ...b, gainDb: b.gainDb - 0.5 * fine };
    if (e.key === "ArrowRight") nb = { ...b, freq: Math.round(b.freq * 2 ** (fine / 12)) };
    if (e.key === "ArrowLeft") nb = { ...b, freq: Math.round(b.freq / 2 ** (fine / 12)) };
    if (!nb) return;
    e.preventDefault();
    e.stopPropagation();
    const next = bands.slice();
    next[sel] = clampBand(nb);
    commit(next, "point");
  };

  const b = sel !== null ? bands[sel] : undefined;
  const set = (patch: Partial<EqBand>) => {
    if (sel === null || !b) return;
    const next = bands.slice();
    next[sel] = { ...b, ...patch };
    commit(next, "point");
  };
  return (
    <div>
      <canvas
        ref={canvas}
        className="md-graph"
        style={{ width: W, height: H }}
        tabIndex={0}
        role="img"
        aria-label={`EQ graph. ${bands.length === 0 ? "No points." : bands.map((x, i) => `Point ${i + 1}: ${label(x)}${x.on ? "" : " (off)"}`).join(". ")}`}
        data-guide="eq-graph"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onDoubleClick={dbl}
        onWheel={wheel}
        onKeyDown={keys}
      />
      <div className="md-panel" aria-live="polite">
        {!b ? (
          <span className="md-hint">{bands.length === 0 ? "Double-click the graph to add a point." : "Drag a point to move it, scroll over it to change its width."}</span>
        ) : (
          <>
            <label>Shape <select value={b.kind} onChange={(e) => set({ kind: e.target.value as BandKind })}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <NumberField label="Frequency" unit="Hz" value={b.freq} min={EQ_MIN_HZ} max={EQ_MAX_HZ} onCommit={(v) => set({ freq: Math.round(v) })} />
            <NumberField label="Gain" unit="dB" value={b.gainDb} min={-EQ_MAX_DB} max={EQ_MAX_DB} onCommit={(v) => set({ gainDb: v })} />
            <NumberField label="Q" unit="" value={b.q} min={0.1} max={18} onCommit={(v) => set({ q: v })} />
            <button className="md-wb" aria-pressed={b.on} onClick={() => set({ on: !b.on })}>{b.on ? "Point on" : "Point off"}</button>
          </>
        )}
      </div>
    </div>
  );
}

export function NumberField({ label, unit, value, min, max, onCommit, name, refuse }: { label: string; unit: string; value: number; min: number; max: number; onCommit(v: number): void; /** The screen-reader name when the visible label is elsewhere, such as a column head. */ name?: string; /** Pass a value outside min and max on, so the edit refuses it in words instead of clamping. */ refuse?: boolean }) {
  return (
    <label>
      {label}{" "}
      <input
        key={value}
        type="number"
        defaultValue={Number(value.toFixed(2))}
        min={min}
        max={max}
        step="any"
        aria-label={`${name ?? label}${unit ? ` in ${unit}` : ""}`}
        onBlur={(e) => {
          // An emptied field is not 0: it shows what the project holds again.
          const v = e.currentTarget.value.trim() === "" ? NaN : Number(e.currentTarget.value);
          if (Number.isFinite(v) && v !== value) {
            onCommit(refuse ? v : Math.min(max, Math.max(min, v)));
            // A refused value does not stay in the field: it shows what the project holds. A kept
            // value changes `value`, and the field is drawn again with it.
            if (refuse) e.currentTarget.value = String(Number(value.toFixed(2)));
          }
          else if (!Number.isFinite(v)) e.currentTarget.value = String(Number(value.toFixed(2)));
        }}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
      />{unit && ` ${unit}`}
    </label>
  );
}

// ---- Compressor (pp. 48–50): one curve, labelled in plain words by what each stretch does. ----

/** What a stretch of the curve does, from its slope and where it sits (p. 48). */
export function zoneOf(a: CurveNode, b: CurveNode): { name: string; colour: string } {
  const slope = (b.out - a.out) / (b.in - a.in);
  const mid = (a.out + b.out) / 2 - (a.in + b.in) / 2;
  if (Math.abs(slope - 1) < 0.02 && Math.abs(mid) < 0.25) return { name: "No change", colour: "--md-text-3" };
  if (mid > 0.25 && slope <= 1.02) return { name: "Lift", colour: "--md-blue" };
  if (slope < 0.12) return { name: "Limiter", colour: "--md-red" };
  if (slope < 1) return { name: "Compressor", colour: "--md-amber" };
  if (slope > 3) return { name: "Gate", colour: "--md-purple" };
  return { name: "Expander", colour: "--md-teal" };
}

function ratio(a: CurveNode, b: CurveNode): string {
  const s = (b.out - a.out) / (b.in - a.in);
  if (s <= 0.001) return "∞:1";
  return s < 1 ? `${(1 / s).toFixed(1)}:1` : `1:${s.toFixed(1)}`;
}

function CompBody(p: WinProps & { m: CompModule; index: number }) {
  const t = p.track;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [draft, setDraft] = useState<readonly CurveNode[] | null>(null);
  const drag = useRef<{ i: number; moved: boolean } | null>(null);
  const nodes = draft ?? p.m.nodes;
  const S = 260;
  const PAD = 8;
  const span = CURVE_MAX - CURVE_MIN;
  const px = (db: number) => PAD + ((db - CURVE_MIN) / span) * (S - 2 * PAD);
  const py = (db: number) => S - PAD - ((db - CURVE_MIN) / span) * (S - 2 * PAD);
  const dx = (x: number) => CURVE_MIN + ((x - PAD) / (S - 2 * PAD)) * span;
  const dy = (y: number) => CURVE_MIN + ((S - PAD - y) / (S - 2 * PAD)) * span;
  const gain = p.compGain(t.id, p.index);

  useEffect(() => {
    const c = canvas.current;
    const s = c && paintSetup(c);
    if (!s) return;
    const { g, v } = s;
    g.strokeStyle = v("--md-line");
    g.lineWidth = 1;
    for (let d = CURVE_MIN; d <= CURVE_MAX; d += 10) {
      g.beginPath();
      g.moveTo(px(d) + 0.5, PAD);
      g.lineTo(px(d) + 0.5, S - PAD);
      g.moveTo(PAD, py(d) + 0.5);
      g.lineTo(S - PAD, py(d) + 0.5);
      g.stroke();
    }
    // The diagonal: no change. Dotted target lines at −23 and −14 LUFS (p. 49).
    g.setLineDash([4, 4]);
    g.strokeStyle = v("--md-text-3");
    g.beginPath();
    g.moveTo(px(CURVE_MIN), py(CURVE_MIN));
    g.lineTo(px(CURVE_MAX), py(CURVE_MAX));
    g.stroke();
    g.setLineDash([1, 4]);
    for (const d of [-23, -14]) {
      g.beginPath();
      g.moveTo(px(d), PAD);
      g.lineTo(px(d), S - PAD);
      g.stroke();
    }
    g.setLineDash([]);
    g.font = `10px ${v("--md-mono")}`;
    for (let i = 1; i < nodes.length; i++) {
      const a = nodes[i - 1]!;
      const b = nodes[i]!;
      const z = zoneOf(a, b);
      // The shaded area between the curve and the diagonal; lift is dotted, not hatched.
      g.fillStyle = v(z.colour);
      g.globalAlpha = 0.16;
      g.beginPath();
      g.moveTo(px(a.in), py(a.in));
      g.lineTo(px(a.in), py(a.out));
      g.lineTo(px(b.in), py(b.out));
      g.lineTo(px(b.in), py(b.in));
      g.fill();
      g.globalAlpha = 1;
      g.strokeStyle = v(z.colour);
      g.lineWidth = 2.5;
      g.setLineDash(z.name === "Lift" ? [2, 3] : z.name === "No change" ? [6, 3] : []);
      g.beginPath();
      g.moveTo(px(a.in), py(a.out));
      g.lineTo(px(b.in), py(b.out));
      g.stroke();
      g.setLineDash([]);
      if (px(b.in) - px(a.in) > 50 && z.name !== "No change") {
        g.fillStyle = v(z.colour);
        g.fillText(z.name, (px(a.in) + px(b.in)) / 2 - 24, (py(a.out) + py(b.out)) / 2 - 8);
      }
    }
    nodes.forEach((n, i) => {
      g.beginPath();
      if (i === 0 || i === nodes.length - 1) g.rect(px(n.in) - 5, py(n.out) - 5, 10, 10);
      else g.arc(px(n.in), py(n.out), i === sel ? 7 : 5.5, 0, Math.PI * 2);
      g.fillStyle = v("--md-text");
      g.fill();
      g.strokeStyle = i === sel ? v("--md-blue") : v("--md-bg");
      g.lineWidth = 2;
      g.stroke();
    });
  });

  const commit = (next: readonly CurveNode[], what: string) => p.onEdit(`Compressor ${what} · ${t.name}`, (q) => setCurve(q, t.id, p.m.id, next));
  const at = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * S, ((e.clientY - r.top) / r.height) * S] as const;
  };
  const hit = (x: number, y: number) => nodes.findIndex((n) => Math.hypot(px(n.in) - x, py(n.out) - y) < 9);
  const round = (v: number) => Math.round(v * 10) / 10;
  /** A node stays between its neighbours and keeps the curve rising; anchors move only up and down. */
  const place = (list: readonly CurveNode[], i: number, inDb: number, outDb: number): CurveNode[] => {
    const next = list.slice();
    const prev = list[i - 1];
    const after = list[i + 1];
    const end = i === 0 || i === list.length - 1;
    const ni = end ? list[i]!.in : round(Math.min((after?.in ?? CURVE_MAX) - 0.5, Math.max((prev?.in ?? CURVE_MIN) + 0.5, inDb)));
    const no = round(Math.min(after?.out ?? CURVE_MAX + 30, Math.max(prev?.out ?? CURVE_MIN - 30, outDb)));
    next[i] = { in: ni, out: no };
    return next;
  };

  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    const [x, y] = at(e);
    const i = hit(x, y);
    e.currentTarget.focus();
    if (i < 0) return setSel(null);
    setSel(i);
    if (e.altKey && i > 0 && i < nodes.length - 1) {
      commit(nodes.filter((_, k) => k !== i), "remove point");
      setSel(null);
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { i, moved: false };
  };
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d) return;
    const [x, y] = at(e);
    const next = place(nodes, d.i, dx(x), dy(y));
    d.moved = true;
    setDraft(next);
    const r = setCurve(p.project, t.id, p.m.id, next);
    if (r.ok) p.onPreview(r.project);
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    p.onPreview(null);
    if (d?.moved && draft) commit(draft, "point");
    setDraft(null);
  };
  const dbl = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const [x, y] = at(e);
    const i = hit(x, y);
    if (i > 0 && i < nodes.length - 1) {
      // Double-click a point to snap it back onto the diagonal (p. 49).
      const n = nodes[i]!;
      return commit(place(nodes, i, n.in, n.in), "point to diagonal");
    }
    if (i >= 0) return;
    if (nodes.length >= CURVE_MAX_NODES) return p.onEdit("Compressor add point", () => ({ ok: false, reason: `The curve holds at most ${CURVE_MAX_NODES} points.` }));
    const inDb = round(dx(x));
    const k = nodes.findIndex((n) => n.in > inDb);
    if (k <= 0 || inDb - nodes[k - 1]!.in < 0.5 || nodes[k]!.in - inDb < 0.5) return;
    const withNode = [...nodes.slice(0, k), { in: inDb, out: nodes[k - 1]!.out }, ...nodes.slice(k)];
    commit(place(withNode, k, inDb, dy(y)), "add point");
    setSel(k);
  };
  const keys = (e: KeyboardEvent<HTMLCanvasElement>) => {
    if (sel === null || !nodes[sel]) return;
    const n = nodes[sel]!;
    const s = e.altKey ? 0.1 : 1;
    let next: CurveNode[] | null = null;
    if ((e.key === "Delete" || e.key === "Backspace") && sel > 0 && sel < nodes.length - 1) {
      e.preventDefault();
      e.stopPropagation();
      commit(nodes.filter((_, k) => k !== sel), "remove point");
      setSel(null);
      return;
    }
    if (e.key === "ArrowUp") next = place(nodes, sel, n.in, n.out + s);
    if (e.key === "ArrowDown") next = place(nodes, sel, n.in, n.out - s);
    if (e.key === "ArrowRight") next = place(nodes, sel, n.in + s, n.out);
    if (e.key === "ArrowLeft") next = place(nodes, sel, n.in - s, n.out);
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    commit(next, "point");
  };

  const describe = nodes.slice(1).map((b, i) => `${zoneOf(nodes[i]!, b).name} from ${nodes[i]!.in} to ${b.in} LUFS, ${ratio(nodes[i]!, b)}`).join("; ");
  const n = sel !== null ? nodes[sel] : undefined;
  return (
    <div className="md-comp">
      <div>
        <label className="md-axis">Input:{" "}
          <select value={p.m.measure} aria-label="What the input axis measures" onChange={(e) => p.onEdit(`Compressor measure · ${t.name}`, (q) => setCompTiming(q, t.id, p.m.id, { measure: e.target.value as CompModule["measure"] }))}>
            <option value="momentary">Loudness (momentary)</option>
            <option value="short-term">Loudness (short-term)</option>
          </select>
        </label>
        <canvas
          ref={canvas}
          className="md-graph"
          style={{ width: S, height: S }}
          tabIndex={0}
          role="img"
          aria-label={`Compressor curve, input against output in LUFS. ${describe}.`}
          data-guide="comp-curve"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onDoubleClick={dbl}
          onKeyDown={keys}
        />
      </div>
      <div className="md-side">
        <div className="md-gr" data-testid="gain-change" aria-label={`Gain change ${fmtDb(gain)} dB`}>
          <span className="md-lbl">Gain change</span>
          <b>{fmtDb(gain)} dB</b>
        </div>
        <div className="md-panel md-col" aria-live="polite">
          {n ? (
            <span>{sel === 0 || sel === nodes.length - 1 ? "End point" : "Point"}: {n.in} in, {n.out} out, {fmtDb(n.out - n.in)} dB{sel! > 0 ? `, ${ratio(nodes[sel! - 1]!, n)}, ${zoneOf(nodes[sel! - 1]!, n).name}` : ""}</span>
          ) : (
            <span className="md-hint">Double-click to add a point.</span>
          )}
        </div>
        <NumberField label="Attack" unit="ms" value={p.m.attackMs} min={0} max={500} onCommit={(v) => p.onEdit(`Compressor attack · ${t.name}`, (q) => setCompTiming(q, t.id, p.m.id, { attackMs: v }))} />
        <NumberField label="Release" unit="ms" value={p.m.releaseMs} min={1} max={5000} onCommit={(v) => p.onEdit(`Compressor release · ${t.name}`, (q) => setCompTiming(q, t.id, p.m.id, { releaseMs: v }))} />
        <NumberField label="Output" unit="dB" value={p.m.outDb} min={-24} max={24} onCommit={(v) => p.onEdit(`Compressor output · ${t.name}`, (q) => setCompTiming(q, t.id, p.m.id, { outDb: v }))} />
      </div>
    </div>
  );
}


export const STATE_TEXT = { hatched: "Out of date: renders 250 ms after the last change.", progress: "Rendering…", outlined: "Draft render.", solid: "Rendered and up to date." } as const;

/** The Send tile's window: one level per aux, tapped after the inserts and before the fader (p. 69). */
function SendBody(p: WinProps) {
  const t = p.track;
  const [live, setLive] = useState<{ aux: string; db: number } | null>(null);
  if (p.project.auxes.length === 0) return <p className="md-hint">No aux yet. Add one with the green + on the right of the Desk, then set the send here.</p>;
  return (
    <div className="md-sends">
      {p.project.auxes.map((a, i) => {
        const sends = t.sends.some((s) => s.aux === a.id);
        const au = automated(p, t, { target: "send", aux: a.id }, live?.aux === a.id ? live.db : null);
        const db = au.value;
        const st = sends ? p.renderState(sendNode(t.id, a.id)) : null;
        return (
          <div className="md-row" key={a.id} onPointerDownCapture={sends ? au.capture : undefined}>
            <span className="md-lbl" style={{ minWidth: 92 }}>A{i + 1} {a.name}</span>
            <Slider
              className={`md-hbar${au.className}`}
              label={`Send to ${a.name}, ${t.name}${au.words}`}
              value={db}
              min={FADER_MIN_DB}
              max={FADER_MAX_DB}
              toPos={posOf}
              fromPos={dbAt}
              step={0.5}
              fine={0.1}
              neutral={0}
              text={(x) => `${fmtDb(x)} dB`}
              onPreview={(x) => {
                setLive(x === null ? null : { aux: a.id, db: x });
                // Armed and playing, the move rides the send lane (heard once the aux renders).
                if (au.riding) p.onRide(au.key, x);
              }}
              onCommit={(x) => { if (!au.riding) p.onEdit(`Send · ${t.name} to ${a.name}`, (q) => setSend(q, t.id, a.id, x)); }}
            >
              {au.ghost !== null && <b className="md-ghost-h" style={{ ["--g" as string]: String(posOf(au.ghost)) }} aria-hidden="true" />}
              <i />
            </Slider>
            <output className="md-val">{fmtDb(db)} dB</output>
            {st && st !== "solid" && <span className={`md-state md-${st}`}>{st === "hatched" ? "out of date" : "rendering"}</span>}
          </div>
        );
      })}
      {t.sends.length > 0 && <CompCard {...p} />}
    </div>
  );
}

const COMP_STATE = { hatched: "Out of date: the last solve stays applied until it solves again.", progress: "Solving…", outlined: "Solving…", solid: "Solved." } as const;

/** The compensation card (p. 70): Off, Tone, Tone + Level; Strength; the readout; Lock. */
function CompCard(p: WinProps) {
  const t = p.track;
  const v = p.sendCompView?.(t.id) ?? null;
  if (!v) return null;
  const s = v.solve;
  const sign = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(1)}`;
  const hz = (f: number) => (f >= 1000 ? `${(f / 1000).toFixed(f >= 10_000 ? 0 : 1)} kHz` : `${Math.round(f)} Hz`);
  return (
    <div className="md-panel md-comp" data-testid="send-comp" data-guide="send-comp">
      <div className="md-row">
        <b>Compensation</b>
        <div className="md-tabs" role="radiogroup" aria-label={`Send compensation, ${t.name}`}>
          {(Object.keys(SEND_COMP_MODES) as (keyof typeof SEND_COMP_MODES)[]).map((m) => (
            <button key={m} role="radio" aria-checked={v.mode === m} className="md-tab" disabled={v.locked} onClick={() => v.mode !== m && p.onEdit(`Compensation · ${SEND_COMP_MODES[m]} · ${t.name}`, (q) => setSendComp(q, t.id, { mode: m }))}>{SEND_COMP_MODES[m]}</button>
          ))}
        </div>
      </div>
      {v.mode !== "off" && (
        <>
          <div className="md-row">
            <NumberField refuse label="Strength" unit="%" value={Math.round(v.strength * 100)} min={0} max={SEND_COMP_STRENGTH_MAX * 100} onCommit={(x) => p.onEdit(`Compensation strength · ${t.name}`, (q) => setSendComp(q, t.id, { strength: x / 100 }))} />
            <button className="md-wb" aria-pressed={v.locked} data-testid="send-comp-lock" title="Lock keeps this solve and stops it solving again" disabled={!v.locked && (!s || v.state !== "solid")} onClick={() => p.onEdit(`${v.locked ? "Unlock" : "Lock"} compensation · ${t.name}`, (q) => lockSendComp(q, t.id, v.locked ? null : s))}>
              {v.locked ? "Locked" : "Lock"}
            </button>
          </div>
          <p className="md-note" data-testid="send-comp-readout">
            {s ? `${sign(s.offsetDb)} dB${v.peak && Math.abs(v.peak.db) >= 0.05 ? `, ${sign(v.peak.db)} dB @ ${hz(v.peak.hz)}` : ""} · residual ${sign(s.residualLu)} LU${s.limited ? " · Limited" : " · Restored"}` : "Not solved yet."}
          </p>
          {s?.limited && <p className="md-note">Limited: the return is as loud as the dry in some band, or a cap was reached. Lower the send or put the fix on the aux.</p>}
          {v.state && <p className={`md-note md-${v.state}`} role="status" data-testid="send-comp-state" data-state={v.state}>{v.locked ? "Locked: it does not solve again." : COMP_STATE[v.state]}</p>}
        </>
      )}
    </div>
  );
}

/** Reverb, the Hall engine (pp. 63–67): Decay, Density, Pre-delay and Mix, rendered. */
function ReverbBody(p: WinProps & { m: ReverbModule }) {
  const t = p.track;
  const st = p.renderState(auxNode(t.id));
  const field = (label: string, key: "decayS" | "density" | "predelayMs" | "mix", unit: string, min: number, max: number, scale = 1) => (
    <NumberField label={label} unit={unit} value={p.m[key] * scale} min={min * scale} max={max * scale} onCommit={(v) => p.onEdit(`Reverb ${label.toLowerCase()} · ${t.name}`, (q) => setReverb(q, t.id, p.m.id, { [key]: v / scale }))} />
  );
  return (
    <div className="md-reverb">
      <div className="md-panel">
        {field("Decay", "decayS", "s", 0.3, 20)}
        {field("Density", "density", "%", 0, 1, 100)}
        {field("Pre-delay", "predelayMs", "ms", 0, 500)}
        {field("Mix", "mix", "%", 0, 1, 100)}
      </div>
      <p className={`md-state-line md-${st}`} role="status" data-testid="reverb-state">{STATE_TEXT[st]}</p>
      <p className="md-hint">Hall engine. Room, Plate and Space follow in a later phase.</p>
    </div>
  );
}
