// Module windows on the Desk (docs/spec/rooms/desk.md; pp. 12–13, 40, 42–50). A floating,
// draggable glass window beside its strip. Header: logo, name, strip chip, bypass, remove, close.
// Esc closes it. Bodies: Utility (gain), Pan+ (format tabs, pan and the binaural scene), the EQ graph
// and the Compressor curve. Every change is one named step; drags preview and commit on release.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { barBottom, besideStrip, frameFor, useMovable } from "./movable.ts";
import { LIVERY } from "./logos.tsx";
import { ShaperBody } from "./ShaperBody.tsx";
import { auxNode, sendNode } from "@md/graph";
import {
  FADER_MAX_DB, FADER_MIN_DB, setReverb, setSend, setSendShape, SEND_HP_RANGE, SEND_LP_RANGE, type Send, type ReverbModule,
  lockSendComp, setSendComp, SEND_COMP_MODES, SEND_COMP_STRENGTH_MAX,
  MASTER_ID, PRESET_KINDS, type Module,
  removeModule, compUnit, COMP_MEASURES, measureName, setCompTiming, setCurve, setEqBands, setModuleBypass, setModuleAutoGain, setPan, setUtility, isRendered,
  CURVE_MAX, CURVE_MAX_NODES, CURVE_MIN, EQ_MAX_BANDS, EQ_MAX_DB, EQ_MAX_HZ, EQ_MIN_HZ, MODULE_NAMES, UTILITY_MAX_DB, UTILITY_MIN_DB,
  type BandKind, type CompCurve, type CurveNode, type EqBand, type EqModule, type Project, type Track,
  refuse,
} from "@md/project";
import type { DeskProps, DeskWindow } from "./Desk.tsx";
import { Slider, type SliderProps } from "./Slider.tsx";
import { NoiseBody } from "./NoiseBody.tsx";
import { RiderBody } from "./RiderBody.tsx";
import { SmartBody } from "./SmartBody.tsx";
import { PitchBody } from "./PitchBody.tsx";
import { BloomBody } from "./BloomBody.tsx";
import { BloomLoomBody } from "./BloomLoomBody.tsx";
import { SatBody } from "./SatBody.tsx";
import { ChorusBody } from "./ChorusBody.tsx";
import { ChorusQuadBody } from "./ChorusQuadBody.tsx";
import { SpectralBody } from "./SpectralBody.tsx";
import { DelayBody } from "./DelayBody.tsx";
import { DitherBody, TapeBody } from "./ToolBodies.tsx";
import { FittedBody } from "./FittedBody.tsx";
import { PanPlusBody } from "./PanBody.tsx";
import { EqBody } from "./EqBody.tsx";
import { ReverbBody } from "./ReverbBody.tsx";
import { ReverbQuadBody } from "./ReverbQuadBody.tsx";
import { LoomCompBody } from "./LoomCompBody.tsx";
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
  /** A clip's or set's try: Render and Discard sit in the window's header, so the FX card can
   *  stay out of the way while the window is open (owner's notes, 2026-12-10). */
  readonly fx?: FxBar;
}

export interface FxBar {
  /** The preview's state in words, such as "preview ready" or "rendering", or null. */
  readonly state: string | null;
  readonly ready: boolean;
  /** The selection's auto-gain, or null when nothing tried here can change its loudness. */
  readonly autoGain: boolean | null;
  onRender(): void;
  onDiscard(): void;
  onAutoGain(on: boolean): void;
}

/** What H says at the window's name: what the module does. The window itself carries no
 *  introduction (owner's notes, 2026-12-23: the words belong in H, the room to the controls). */
function aboutKey(key: string, m: Module | null, panPlus: boolean): string {
  if (!m) return key === "utility" ? "tile:U" : key === "pan" && panPlus ? "pan-plus" : `tile:${key}`;
  if (m.kind === "noise" || m.kind === "spectral") return `${m.kind}-about`;
  if (m.kind === "comp" && m.design === "loom") return "comp-about";
  if (m.kind === "bloom" && m.loom) return "bloom-about";
  if (m.kind === "rider") return m.fit ? "fit-window" : m.smart ? "smart-window" : "rider-about";
  if (m.kind === "chorus" && m.quad) return "cq";
  if (m.kind === "reverb" && m.quadReverb) return "rq";
  return m.kind === "bloom" || m.kind === "pitch" ? m.kind : `tile:${m.kind}`;
}

export function ModuleWindow(p: WinProps) {
  const t = p.track;
  const m = t.modules.find((x) => x.id === p.win.key) ?? null;
  const name = p.win.key === "utility" ? "Utility" : p.win.key === "pan" ? "Pan+" : p.win.key === "send" ? "Send" : m ? MODULE_NAMES[m.kind] : null;
  const box = useRef<HTMLDivElement>(null);
  // One window at a time, large and centred (owner's notes, 2026-12-10): the EQ and the Noise
  // editor take most of the screen; the others open large. Every window moves by its header.
  // PAN+ after the owner's PAN+ artifact is a page of its own, as large.
  // So are Chorus after the owner's Quad Chorus artifact, Reverb after the Quad Reverb artifact
  // and the Spectral Attenuator after the High-End Tamer artifact.
  const centred = m?.kind === "eq" || m?.kind === "noise" || m?.kind === "pitch" || (p.win.key === "pan" && !!t.panPlus) || (m?.kind === "chorus" && !!m.quad) || (m?.kind === "reverb" && !!m.quadReverb) || m?.kind === "spectral";
  // The Compressor, Smart-rider and Bloom (laid out as the owner's LUFS compressor and gate,
  // loudness leveler and Loom B artifacts) are as large, but open beside their strip, as the
  // module windows do, so the strip stays in reach.
  const big = centred || (m?.kind === "comp" && m.design === "loom") || m?.kind === "rider" || (m?.kind === "bloom" && !!m.loom);
  // A window with one or two controls (Utility, Tape, Dither) opens smaller; the Send window has
  // one fixed size, whatever is in it.
  const small = p.win.key === "utility" || m?.kind === "tape" || m?.kind === "dither";
  const [frame] = useState(() => {
    const f = frameFor(centred ? "big" : big ? "large" : p.win.key === "send" ? "send" : small ? "small" : "module");
    return centred || p.host ? f : besideStrip(t.id, f);
  });
  const mv = useMovable(() => ({ x: frame.x, y: frame.y }));
  const pos = mv.pos;
  useEffect(() => box.current?.focus(), []);
  // A tall window opens high enough to fit the page, and moves up again when Detail opens; it can still be dragged anywhere.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || big) return;
    const fit = () => {
      const r = el.getBoundingClientRect();
      const over = r.bottom - (window.innerHeight - 8);
      if (over > 0) mv.setPos((q) => ({ ...q, y: Math.max(8, q.y - over) }));
      const wide = r.right - (window.innerWidth - 8);
      if (wide > 0) mv.setPos((q) => ({ ...q, x: Math.max(8, q.x - wide) }));
    };
    fit();
    // A <details> does not bubble its toggle: listen in the capture phase.
    const grew = () => requestAnimationFrame(fit);
    el.addEventListener("toggle", grew, true);
    return () => el.removeEventListener("toggle", grew, true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // A large window follows a smaller browser back into the page; the Compressor's stays below the
  // top bar, which can grow a row, so the status line (where a refusal is said) stays in view.
  useEffect(() => {
    if (!big) return;
    const follow = () => {
      const el = box.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const top = centred ? 8 : barBottom() + 6;
      mv.setPos((q) => {
        const x = Math.max(8, Math.min(q.x, window.innerWidth - 8 - r.width));
        const y = Math.max(top, Math.min(q.y, window.innerHeight - 8 - r.height));
        return x === q.x && y === q.y ? q : { x, y };
      });
    };
    window.addEventListener("resize", follow);
    return () => window.removeEventListener("resize", follow);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!name) return null;
  const off = p.win.key === "utility" ? t.utility.bypass : (m?.bypass ?? false);
  const close = () => {
    const inside = box.current?.contains(document.activeElement) ?? false;
    p.onWindows(p.windows.filter((w) => w !== p.win));
    if (!inside) return;
    // Focus goes back to what opened the window once it has gone: a strip's tile (or the strip,
    // when the module was removed), or the FX card's entry (the card comes back as the window
    // goes), or the Deck.
    const host = p.host;
    const kind = m?.kind;
    const strip = t.id;
    const key = p.win.key;
    requestAnimationFrame(() => {
      const back = host
        ? (kind && document.querySelector<HTMLElement>(`[data-testid="fx-open-${kind}"]`)) ?? document.querySelector<HTMLElement>('[data-testid="fx-card"]') ?? document.querySelector<HTMLElement>('[data-testid="deck-canvas"]')
        : document.querySelector<HTMLElement>(`[data-strip="${CSS.escape(strip)}"] [data-key="${CSS.escape(key)}"]`) ?? document.querySelector<HTMLElement>(`[data-strip="${CSS.escape(strip)}"] button`);
      if (!back) return;
      if (back.tabIndex < 0 && !back.hasAttribute("tabindex")) back.tabIndex = -1;
      back.focus();
    });
  };
  const bypass = () => {
    if (p.win.key === "utility") p.onEdit(`${!off ? "Bypass" : "Unbypass"} · Utility · ${t.name}`, (q) => setUtility(q, t.id, { bypass: !off }));
    else if (m) p.onEdit(`${!off ? "Bypass" : "Unbypass"} · ${name} · ${t.name}`, (q) => setModuleBypass(q, t.id, m.id, !off));
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
      return;
    }
    // U opens and closes the strip's Utility (the Desk artifact), so inside its window it closes it.
    if (p.win.key === "utility" && e.code === "KeyU" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && (e.target as HTMLElement).closest("input:not([type=range]), textarea") === null) {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    // Keys pressed inside a window belong to it: Delete and the arrows never reach the Deck or the
    // Desk behind it (a bare Delete would remove the selected clip). Shortcuts
    // with ⌘ or Ctrl, such as ⌘Z, still go through.
    // Space plays as everywhere, except on a button or field, where it presses or types, and on
    // Detail's summary, where it opens or closes Detail.
    const field = (e.target as HTMLElement).closest("button, input, select, textarea, summary") !== null;
    // So do the zoom keys (+, − and 0), which would otherwise zoom the Deck behind the window.
    // Digits belong to the window too (views, solos): they never change the Deck's set tier.
    // A select is not typing: its own type-ahead still works, and the digit stays in the window.
    const typing = (e.target as HTMLElement).closest("input:not([type=range]), textarea") !== null;
    // (⇧ and a digit is left alone: ⇧2 is @ on many keyboards, which switches rooms.)
    if (!e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && /^(Digit|Numpad)[0-9]$/.test(e.code) && !typing) {
      e.stopPropagation();
      return;
    }
    // Bare letters belong to the window as well (Q would quantize the clip behind it), except the
    // keys that work everywhere: A arms, B holds, D the difference, X compares, Y History, H the
    // Guide, I the Library.
    if (!e.metaKey && !e.ctrlKey && !e.altKey && /^Key[A-Z]$/.test(e.code) && !"ABDXYHI".includes(e.code.slice(3))) {
      e.stopPropagation();
      return;
    }
    if (!e.metaKey && !e.ctrlKey && (["Delete", "Backspace", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key) || ["Equal", "Minus", "Digit0", "NumpadAdd", "NumpadSubtract", "Numpad0"].includes(e.code) || (field && (e.key === " " || e.key === "Enter")))) e.stopPropagation();
  };
  // Version 8: the window takes its module's livery (logos.tsx), the new palette.
  const lk = (p.win.key === "utility" ? "U" : p.win.key === "pan" ? "pan" : p.win.key === "send" ? "send" : m && m.kind in LIVERY ? m.kind : "comp") as keyof typeof LIVERY;
  const livery = [LIVERY[lk].h, LIVERY[lk].s];
  return (
    <div
      ref={box}
      className={`md-win md-lv md-glass md-mwin${big ? " md-big" : ""}${off ? " md-off" : ""}`}
      style={{ left: pos.x, top: pos.y, ...(big ? { width: frame.w, height: frame.h ?? undefined, maxWidth: "calc(100vw - 16px)", maxHeight: centred ? "calc(100vh - 16px)" : `calc(100vh - ${Math.max(8, Math.round(pos.y) + 8)}px)` } : p.win.key === "send" ? { width: frame.w, height: frame.h ?? undefined, maxWidth: "calc(100vw - 16px)" } : { minWidth: frame.w, maxWidth: "calc(100vw - 16px)", maxHeight: `calc(100vh - ${Math.max(8, Math.round(pos.y) + 8)}px)` }), ["--h" as string]: livery[0], ["--s" as string]: livery[1] }}
      role="dialog"
      aria-label={p.host ? `${name}, ${p.host} ${t.name}` : t.id === MASTER_ID ? `${name}, the master` : (p.project.groups ?? []).some((g) => g.id === t.id) ? `${name}, group bus ${p.label} ${t.name}` : `${name}, ${p.aux ? "aux" : "channel"} ${p.label} ${t.name}`}
      tabIndex={-1}
      onKeyDownCapture={mv.moveKey}
      onKeyDown={key}
      onPointerDown={() => p.selected !== t.id && p.onSelect(t.id)}
      onPointerDownCapture={(e) => {
        // Hold A and click a control: arm its lane (owner's list for version 8: A for automation
        // everywhere). The control is found by its name, as a screen reader reads it.
        if (!p.aHeld || !m || !p.onArmParam || p.host) return;
        const el = e.target instanceof Element ? e.target : null;
        if (!el || el.closest("header")) return;
        const ctl = el.closest<HTMLElement>('[role="slider"], button, input, select, canvas, [role="switch"], [role="checkbox"], [aria-label]');
        if (!ctl) return;
        const dialog = e.currentTarget;
        const pointAttr = dialog.querySelector<HTMLElement>("[data-eq-point]")?.dataset.eqPoint;
        const named = (x: HTMLElement): string => {
          const by = x.getAttribute("aria-labelledby");
          const fromIds = by ? by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ") : "";
          const lab = x.id ? dialog.querySelector(`label[for="${CSS.escape(x.id)}"]`)?.textContent ?? "" : "";
          const wrap = x.closest("label")?.textContent ?? "";
          return (x.getAttribute("aria-label") || fromIds || lab || wrap || x.title || x.textContent || "").trim();
        };
        let label = named(ctl);
        const pm = /^Point (\d+)/.exec(label);
        let point = pm ? Number(pm[1]) - 1 : pointAttr !== undefined && pointAttr !== "" ? Number(pointAttr) : null;
        if (m.kind === "eq" && /^Equaliser graph/.test(label)) {
          // A point on the graph: its frequency and its gain both ride (they move together).
          if (point === null) return;
          e.stopPropagation();
          e.preventDefault();
          p.onArmParam(t.id, m.id, `Point ${point + 1} frequency`, point);
          p.onArmParam(t.id, m.id, `Point ${point + 1} gain`, point);
          return;
        }
        if (pm && /^Point \d+:/.test(label)) label = `Point ${pm[1]} gain`;
        e.stopPropagation();
        e.preventDefault();
        p.onArmParam(t.id, m.id, label, point);
        point = null;
      }}
    >
      <header {...mv.header} title="Drag to move the window (⌥⇧ and the arrows move it too)" data-guide="window">
        <b data-guide={aboutKey(p.win.key, m, !!t.panPlus)}>{name}</b>
        <span className="md-chip">{p.label} · {t.name}</span>
        {/* Remove sits by the name, away from × (Nielsen review of revision 4, H3: one slip removed
            the module instead of closing the window). */}
        {!p.fx && m && (
          <button className="md-wb" aria-label={`Remove ${name}`} title="Remove (Delete on the tile)" onClick={() => {
            p.onEdit(`Remove · ${name} · ${t.name}`, (q) => removeModule(q, t.id, m.id));
            close();
          }}>Remove</button>
        )}
        <span style={{ flex: 1 }} />
        {m && t.id === "master" && <LinkButton project={p.project} id={m.id} name={name} onEdit={p.onEdit} />}
        {p.win.key !== "pan" && p.win.key !== "send" && !(m?.kind === "rider" && m.smart) && (
          <button className="md-wb" aria-pressed={off} aria-label={off ? `Switch ${name} back on` : `Bypass ${name}`} title="Bypass (⌥-click the tile)" onClick={bypass}>{off ? "Bypassed" : "On"}</button>
        )}
        {p.fx ? (
          <>
            {p.fx.state && <span data-testid="fx-state" aria-live="polite" className={p.fx.ready ? "md-fx-state" : "md-fx-state md-busy"}>{p.fx.state}</span>}
            {p.fx.autoGain !== null && !(m?.kind === "chorus" && m.quad) && !(m?.kind === "reverb" && m.quadReverb) && m?.kind !== "spectral" && (
              <label className="md-fx-ag" title="Matches what you try, and what is rendered, to the selection's own loudness, so an effect never sounds better only for being louder.">
                <input type="checkbox" data-testid="fx-autogain" checked={p.fx.autoGain} onChange={(e) => p.fx!.onAutoGain(e.currentTarget.checked)} /> Auto-gain
              </label>
            )}
            <button className="md-wb md-primary" data-testid="fx-render" title="Write the processed selection to a new file in the channel's Library folder and put it in its place. ⌘Z undoes." onClick={p.fx.onRender}>Render</button>
            <button className="md-wb" data-testid="fx-discard" title="Take the effect off without rendering" onClick={p.fx.onDiscard}>Discard</button>
          </>
        ) : null}
        <button className="md-wb" aria-label={`Close ${name}`} title="Close (Esc)" onClick={close}>×</button>
      </header>
      <div className="md-wbody" data-guide={aboutKey(p.win.key, m, !!t.panPlus)}>
        {p.win.key === "utility" && <UtilityBody {...p} />}
        {p.win.key === "pan" && <PanPlusBody {...p} />}
        {m?.kind === "eq" && <EqBody {...p} m={m} index={t.modules.filter((x) => !isRendered(x)).indexOf(m)} />}
        {m?.kind === "comp" && m.design !== "loom" && <CompBody {...p} m={m} index={t.modules.filter((x) => !isRendered(x)).indexOf(m)} />}
        {m?.kind === "comp" && m.design === "loom" && <LoomCompBody {...p} m={m} index={t.modules.filter((x) => !isRendered(x)).indexOf(m)} />}
        {m?.kind === "reverb" && (m.quadReverb ? <ReverbQuadBody {...p} m={{ ...m, quadReverb: m.quadReverb }} /> : <ReverbBody {...p} m={m} />)}
        {m?.kind === "noise" && <NoiseBody {...p} m={m} />}
        {m?.kind === "rider" && (m.fit ? <FittedBody {...p} m={{ ...m, fit: m.fit }} /> : m.smart ? <SmartBody {...p} m={{ ...m, smart: m.smart }} /> : <RiderBody {...p} m={m} />)}
        {m?.kind === "pitch" && <PitchBody {...p} m={m} />}
        {m?.kind === "bloom" && (m.loom ? <BloomLoomBody {...p} m={{ ...m, loom: m.loom }} /> : <BloomBody {...p} m={m} />)}
        {m?.kind === "sat" && <SatBody {...p} m={m} />}
        {m?.kind === "shaper" && <ShaperBody {...p} m={m} />}
        {m?.kind === "chorus" && (m.quad ? <ChorusQuadBody {...p} m={{ ...m, quad: m.quad }} /> : <ChorusBody {...p} m={m} />)}
        {m?.kind === "spectral" && <SpectralBody {...p} m={m} />}
        {m?.kind === "delay" && <DelayBody {...p} m={m} />}
        {m?.kind === "tape" && <TapeBody {...p} m={m} />}
        {m?.kind === "dither" && <DitherBody {...p} m={m} />}
        {p.win.key === "send" && <SendBody {...p} />}
        {m && p.presets && t.id !== MASTER_ID && PRESET_KINDS.includes(m.kind) && m.kind !== "eq" && <PresetRow presets={p.presets} hostId={t.id} moduleId={m.id} kind={m.kind} name={name} />}
      </div>
    </div>
  );
}

/** Presets from the Library's Presets/<Module> folder: pick one and Load (one step), or save
 *  the settings as a new one under a name. */
export function PresetRow(p: { presets: NonNullable<WinProps["presets"]>; hostId: string; moduleId: string; kind: Module["kind"]; name: string }) {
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

export function NumberField({ label, unit, value, min, max, onCommit, name, refuse, disabled }: { label: string; disabled?: boolean; unit: string; value: number; min: number; max: number; onCommit(v: number): void; /** The screen-reader name when the visible label is elsewhere, such as a column head. */ name?: string; /** Pass a value outside min and max on, so the edit refuses it in words instead of clamping. */ refuse?: boolean }) {
  return (
    <label>
      {label}{" "}
      <input
        key={value}
        type="number"
        disabled={disabled}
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
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          // Return keeps the value; the focus goes back to the window it is in (not the page),
          // so the window's own keys go on working.
          const home = e.currentTarget.closest<HTMLElement>('[role="dialog"]');
          e.currentTarget.blur();
          home?.focus({ preventScroll: true });
        }}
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

/** Auto-gain for a Desk EQ or Compressor (owner's notes, 2026-12-10): the module's output held as
 *  loud as its input, in momentary loudness, so a change is heard as a change of sound and never
 *  only as a change of level. On a clip or a set the FX card's own Auto-gain covers it. */
export function AutoGainControl(p: WinProps & { m: EqModule | CompCurve; index: number }) {
  if (p.host) return null;
  const on = p.m.autoGain === true;
  const db = on ? (p.autoGainDb?.(p.track.id, p.index) ?? 0) : 0;
  const name = p.m.kind === "eq" ? "EQ" : "Compressor";
  return (
    <div className="md-autogain" data-guide="auto-gain" style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }} title="Holds the output as loud as the input with one gain per setting, measured over the whole song, so you hear what the settings do and not only that it got louder.">
        <input type="checkbox" data-testid="auto-gain" checked={on} onChange={(e) => p.onEdit(`Auto-gain ${e.currentTarget.checked ? "on" : "off"} · ${name} · ${p.track.name}`, (q) => setModuleAutoGain(q, p.track.id, p.m.id, e.currentTarget.checked))} />
        Auto-gain
      </label>
      {on && <b data-testid="auto-gain-db" aria-label={`Auto-gain ${fmtDb(db)} dB`} style={{ fontFamily: "var(--md-mono)", fontSize: "calc(12px * var(--md-type, 1))" }}>{fmtDb(db)} dB</b>}
    </div>
  );
}

function CompBody(p: WinProps & { m: CompCurve; index: number }) {
  const t = p.track;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [draft, setDraft] = useState<readonly CurveNode[] | null>(null);
  const drag = useRef<{ i: number; moved: boolean } | null>(null);
  const nodes = draft ?? p.m.nodes;
  // The curve grows with the screen: the window is large (owner's notes, 2026-12-10).
  const [S] = useState(() => Math.round(Math.min(440, Math.max(260, (typeof window === "undefined" ? 900 : window.innerHeight) * 0.48))));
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
    // The loudness targets mean nothing on an RMS or peak axis.
    for (const d of compUnit(p.m) === "LUFS" ? [-23, -14] : []) {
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

  const unit = compUnit(p.m);
  const describe = nodes.slice(1).map((b, i) => `${zoneOf(nodes[i]!, b).name} from ${nodes[i]!.in} to ${b.in} ${unit}, ${ratio(nodes[i]!, b)}`).join("; ");
  const n = sel !== null ? nodes[sel] : undefined;
  return (
    <div className="md-comp">
      <div>
        <label className="md-axis">Input:{" "}
          <select value={p.m.measure} aria-label="What the input axis measures" onChange={(e) => p.onEdit(`Compressor measure · ${t.name}`, (q) => setCompTiming(q, t.id, p.m.id, { measure: e.target.value as CompCurve["measure"] }))}>
            <optgroup label="Loudness (LUFS)">{COMP_MEASURES.filter((x) => !x.includes("-") || x === "short-term").map((x) => <option key={x} value={x}>{measureName(x)}</option>)}</optgroup>
            <optgroup label="RMS (dBFS)">{COMP_MEASURES.filter((x) => x.startsWith("rms")).map((x) => <option key={x} value={x}>{measureName(x)}</option>)}</optgroup>
            <optgroup label="Peak (dBFS)">{COMP_MEASURES.filter((x) => x.startsWith("peak")).map((x) => <option key={x} value={x}>{measureName(x)}</option>)}</optgroup>
          </select>
        </label>
        <canvas
          ref={canvas}
          className="md-graph"
          style={{ width: S, height: S }}
          tabIndex={0}
          role="img"
          aria-label={`Compressor curve, input against output in ${unit}. ${describe}.`}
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
        <AutoGainControl {...p} />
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

/** The Send tile's window: one card per aux with its level (tapped after the inserts, p. 69) and
 *  its settings, then Compensation. The window has one size and every row is always drawn: what
 *  does not apply yet rests, it never appears or goes (owner's notes, 2026-12-23: the aux send
 *  jumped around and the window changed size with what was in it). */
function SendBody(p: WinProps) {
  const t = p.track;
  const [live, setLive] = useState<{ aux: string; db: number } | null>(null);
  if (p.project.auxes.length === 0) return <p className="md-hint" data-testid="send-none">No aux yet. Add one with the green + on the right of the Desk, then set the send here.</p>;
  return (
    <div className="md-sends">
      {p.project.auxes.map((a, i) => {
        const sends = t.sends.some((s) => s.aux === a.id);
        const au = automated(p, t, { target: "send", aux: a.id }, live?.aux === a.id ? live.db : null);
        const db = au.value;
        const st = sends ? p.renderState(sendNode(t.id, a.id)) : null;
        return (
          <section className="md-send" key={a.id} data-testid={`send-${a.id}`} aria-label={`Send to ${a.name}`}>
            <div className="md-send-top" onPointerDownCapture={sends ? au.capture : undefined}>
            <span className="md-send-name" title={a.name}>A{i + 1} {a.name}</span>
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
            <span className="md-send-state">{st && st !== "solid" && <span className={`md-state md-${st}`}>{st === "hatched" ? "out of date" : "rendering"}</span>}</span>
            </div>
            <SendShapeRow {...p} dest={a} send={t.sends.find((x) => x.aux === a.id) ?? null} />
          </section>
        );
      })}
      <CompCard {...p} />
    </div>
  );
}

/** A send's own settings (version 8, the owner's list after the original spec): before or after
 *  the fader, a high-pass and a low-pass on what is sent, mono or stereo, and for stereo a
 *  mid-side and a left-right balance. Each change is one named step. */
function SendShapeRow(p: WinProps & { dest: Track; send: Send | null }) {
  const t = p.track;
  const idle = p.send === null;
  const s = p.send ?? { aux: p.dest.id, db: FADER_MIN_DB };
  const name = `${t.name} to ${p.dest.name}`;
  const rest = "Raise this send first: its settings act on what it sends.";
  const set = (label: string, patch: Parameters<typeof setSendShape>[3]) => p.onEdit(`${label} · ${name}`, (q) => setSendShape(q, t.id, p.dest.id, patch));
  const hz = (f: number) => (f >= 1000 ? `${Number((f / 1000).toFixed(f >= 10_000 ? 1 : 2))} kHz` : `${Math.round(f)} Hz`);
  const logPos = (lo: number, hi: number) => (v: number) => Math.log(v / lo) / Math.log(hi / lo);
  const logAt = (lo: number, hi: number) => (u: number) => Math.round(lo * Math.pow(hi / lo, Math.min(1, Math.max(0, u))));
  const bal = (v: number, a: string, b: string) => (Math.abs(v) < 0.005 ? "both" : `${Math.round(Math.abs(v) * 100)} % ${v < 0 ? a : b}`);
  const row = (label: string, why: string | null, slider: Pick<SliderProps, "label" | "value" | "min" | "max" | "step" | "fine" | "neutral" | "text" | "onCommit"> & Partial<SliderProps>, shown: string) => (
    <div className={`md-send-row${why ? " md-rest" : ""}`} title={why ?? undefined}>
      <span className="md-lbl">{label}</span>
      <Slider className="md-hbar" {...slider} onPreview={() => undefined} disabled={why !== null} {...(why ? { why, onRefuse: () => p.onEdit(`${label} · ${name}`, () => refuse(why)) } : {})}><i /></Slider>
      <output className="md-val">{shown}</output>
    </div>
  );
  const no = idle ? rest : null;
  return (
    <div className="md-send-shape" role="group" aria-label={`Send settings, ${name}`} data-testid={`send-shape-${p.dest.id}`} data-idle={idle || undefined}>
      <div className="md-send-tabs">
        <span className="md-tabs" role="radiogroup" aria-label={`Tap, ${name}`}>
          <button role="radio" className="md-tab" disabled={idle} aria-checked={!s.post} onClick={() => s.post && set("Pre-fader send", { post: false })} title="Sent before the fader: the fader does not change what the aux hears">Pre-fader</button>
          <button role="radio" className="md-tab" disabled={idle} aria-checked={!!s.post} onClick={() => !s.post && set("Post-fader send", { post: true })} title="Sent after the fader and its lane: pulling the fader down pulls the send down too">Post-fader</button>
        </span>
        <span className="md-tabs" role="radiogroup" aria-label={`Sent as, ${name}`}>
          <button role="radio" className="md-tab" disabled={idle} aria-checked={!s.mono} onClick={() => s.mono && set("Stereo send", { mono: false })}>Stereo</button>
          <button role="radio" className="md-tab" disabled={idle} aria-checked={!!s.mono} onClick={() => !s.mono && set("Mono send", { mono: true, ms: undefined })}>Mono</button>
        </span>
      </div>
      {row("High-pass", no, { label: `High-pass, ${name}`, value: s.hpHz ?? SEND_HP_RANGE[0], min: SEND_HP_RANGE[0], max: SEND_HP_RANGE[1], toPos: logPos(SEND_HP_RANGE[0], SEND_HP_RANGE[1]), fromPos: logAt(SEND_HP_RANGE[0], SEND_HP_RANGE[1]), step: 1, fine: 1, neutral: SEND_HP_RANGE[0], text: (v) => (v <= SEND_HP_RANGE[0] ? "off" : hz(v)), onCommit: (v) => set("Send high-pass", { hpHz: v <= SEND_HP_RANGE[0] ? undefined : Math.round(v) }) }, s.hpHz === undefined ? "off" : hz(s.hpHz))}
      {row("Low-pass", no, { label: `Low-pass, ${name}`, value: s.lpHz ?? SEND_LP_RANGE[1], min: SEND_LP_RANGE[0], max: SEND_LP_RANGE[1], toPos: logPos(SEND_LP_RANGE[0], SEND_LP_RANGE[1]), fromPos: logAt(SEND_LP_RANGE[0], SEND_LP_RANGE[1]), step: 1, fine: 1, neutral: SEND_LP_RANGE[1], text: (v) => (v >= SEND_LP_RANGE[1] ? "off" : hz(v)), onCommit: (v) => set("Send low-pass", { lpHz: v >= SEND_LP_RANGE[1] ? undefined : Math.round(v) }) }, s.lpHz === undefined ? "off" : hz(s.lpHz))}
      {row("Mid · Side", no ?? (s.mono ? "A mono send has no side: choose Stereo to balance mid and side." : null), { label: `Mid-side balance, ${name}`, value: s.ms ?? 0, min: -1, max: 1, step: 0.05, fine: 0.01, neutral: 0, text: (v) => bal(v, "mid", "side"), onCommit: (v) => set("Send mid-side balance", { ms: Math.round(v * 100) / 100 }) }, s.mono ? "mono" : bal(s.ms ?? 0, "mid", "side"))}
      {row("Left · Right", no, { label: `Left-right balance, ${name}`, value: s.lr ?? 0, min: -1, max: 1, step: 0.05, fine: 0.01, neutral: 0, text: (v) => bal(v, "left", "right"), onCommit: (v) => set("Send left-right balance", { lr: Math.round(v * 100) / 100 }) }, bal(s.lr ?? 0, "left", "right"))}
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
  // Nothing sent, or Off: the card stays as it is and its parts rest.
  const none = t.sends.length === 0;
  const rest = none || v.mode === "off";
  const sign = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(1)}`;
  const hz = (f: number) => (f >= 1000 ? `${(f / 1000).toFixed(f >= 10_000 ? 0 : 1)} kHz` : `${Math.round(f)} Hz`);
  return (
    <div className="md-panel md-comp" data-testid="send-comp" data-guide="send-comp">
      <div className="md-row">
        <b>Compensation</b>
        <div className="md-tabs" role="radiogroup" aria-label={`Send compensation, ${t.name}`}>
          {(Object.keys(SEND_COMP_MODES) as (keyof typeof SEND_COMP_MODES)[]).map((m) => (
            <button key={m} role="radio" aria-checked={v.mode === m} className="md-tab" disabled={v.locked || none} onClick={() => v.mode !== m && p.onEdit(`Compensation · ${SEND_COMP_MODES[m]} · ${t.name}`, (q) => setSendComp(q, t.id, { mode: m }))}>{SEND_COMP_MODES[m]}</button>
          ))}
        </div>
      </div>
      <div className={`md-row${rest ? " md-rest" : ""}`}>
        <NumberField refuse label="Strength" unit="%" disabled={rest} value={Math.round(v.strength * 100)} min={0} max={SEND_COMP_STRENGTH_MAX * 100} onCommit={(x) => p.onEdit(`Compensation strength · ${t.name}`, (q) => setSendComp(q, t.id, { strength: x / 100 }))} />
        <button className="md-wb" aria-pressed={v.locked} data-testid="send-comp-lock" title="Lock keeps this solve and stops it solving again" disabled={rest || (!v.locked && (!s || v.state !== "solid"))} onClick={() => p.onEdit(`${v.locked ? "Unlock" : "Lock"} compensation · ${t.name}`, (q) => lockSendComp(q, t.id, v.locked ? null : s))}>
          {v.locked ? "Locked" : "Lock"}
        </button>
        <span className="md-note md-comp-read" data-testid="send-comp-readout">
          {none ? "Nothing is sent yet." : v.mode === "off" ? "Off." : s ? `${sign(s.offsetDb)} dB${v.peak && Math.abs(v.peak.db) >= 0.05 ? `, ${sign(v.peak.db)} dB @ ${hz(v.peak.hz)}` : ""} · residual ${sign(s.residualLu)} LU${s.limited ? " · Limited" : " · Restored"}` : "Not solved yet."}
        </span>
      </div>
      <p className={`md-note md-comp-state${!rest && v.state ? ` md-${v.state}` : ""}`} role="status" data-testid="send-comp-state" data-state={(!rest && v.state) || undefined}>
        {rest || !v.state ? "" : `${v.locked ? "Locked: it does not solve again." : COMP_STATE[v.state]}${s?.limited ? " Limited: the return is as loud as the dry in some band, or a cap was reached. Lower the send or put the fix on the aux." : ""}`}
      </p>
    </div>
  );
}

