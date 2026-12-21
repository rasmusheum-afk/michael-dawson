// The Effects chip's card and windows (build prompt §13, "Effects on clips and sets"): a selected
// clip or set lists its effects and adds the Noise editor, EQ or Reverb. Each effect opens the same module window
// as the Desk, titled with the clip or set. The card is a floating layer over the Deck.
import { useEffect, useRef } from "react";
import { AUTO_GAIN_SKIPS, CLIP_EFFECTS, hostOf, MODULE_NAMES, tapeEdge, type Module, type Project, type Track } from "@md/project";
import type { RenderState } from "@md/graph";
import type { DeskProps, DeskWindow } from "../desk/Desk.tsx";
import { ModuleWindow, type FxBar } from "../desk/windows.tsx";

const STATE_WORDS: Record<RenderState, string> = { hatched: "out of date", progress: "rendering", outlined: "draft", solid: "up to date" };

export interface FxCardProps {
  readonly project: Project;
  readonly host: string;
  /** The cache's state for the host (a set: the worst of its members). */
  readonly state: RenderState | null;
  onAdd(kind: Module["kind"]): void;
  onOpen(moduleId: string): void;
  /** Polarity has no window: its entry flips it back. */
  onPolarity?(): void;
  /** Reverse has no window: its entry plays the selection forwards again. */
  onReverse?(): void;
  /** Tape start/stop is added at the edge picked. */
  onTape?(edge: "start" | "stop"): void;
  /** Render the draft into the selection's place (owner's notes, 2026-12-10). */
  onRender?(): void;
  /** Take the draft off without rendering. */
  onDiscard?(): void;
  /** Auto-gain for the selection's effects (on unless switched off): one step. */
  onAutoGain?(on: boolean): void;
  onClose(): void;
}

export function FxCard(props: FxCardProps) {
  const h = hostOf(props.project, props.host);
  const ref = useRef<HTMLElement>(null);
  // Focus moves into the card when it opens, and back to where it was when it closes; a button
  // that disappears (an effect added) leaves focus on the card, not on the page.
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    ref.current?.focus();
    return () => {
      if (before && before.isConnected && (document.activeElement === document.body || document.activeElement === null)) before.focus();
    };
  }, [props.host]);
  useEffect(() => {
    if (ref.current && (document.activeElement === document.body || document.activeElement === null)) ref.current.focus();
  });
  if (!h) return null;
  return (
    <section
      ref={ref}
      tabIndex={-1}
      role="dialog"
      aria-label={`FX on ${h.kind} ${h.name}`}
      data-testid="fx-card"
      data-guide="fx-card"
      className="md-glass"
      style={{ position: "absolute", right: 6, bottom: 6, width: 280, maxHeight: "calc(100% - 76px)", overflowY: "auto", outline: "none", border: "1px solid var(--md-line)", borderRadius: 12, padding: "8px 12px", zIndex: 7, boxShadow: "0 12px 40px rgba(20, 6, 19, 0.6)" }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          props.onClose();
        }
      }}
    >
      <header style={{ display: "flex", alignItems: "center", gap: 8, paddingBottom: 6 }}>
        <strong style={{ fontSize: "calc(13px * var(--md-type, 1))" }}>FX</strong>
        <span className="md-chip" style={{ fontSize: "calc(11px * var(--md-type, 1))" }}>{h.kind === "set" ? "Set" : "Clip"} · {h.name}</span>
        <button className="md-btn" style={{ marginLeft: "auto", padding: "2px 8px" }} onClick={props.onClose} aria-label="Close FX">Close</button>
      </header>
      {h.modules.length === 0 ? (
        <p style={{ margin: "0 0 6px", color: "var(--md-text-3)", fontSize: "calc(11.5px * var(--md-type, 1))" }}>Pick an effect. It is tried on exactly this selection, then Render puts the result in its place as a new clip; the original stays a take underneath (↑ ↓).</p>
      ) : (
        <div data-testid="fx-draft" style={{ margin: "0 0 8px" }}>
          <ol style={{ listStyle: "none", margin: "0 0 6px", padding: 0 }} aria-label="Trying">
            {h.modules.map((m) => (
              <li key={m.id} style={{ display: "flex", alignItems: "center", gap: 6, padding: "3px 0" }}>
                <span style={{ color: "var(--md-text-3)", fontSize: "calc(11px * var(--md-type, 1))" }}>Trying</span>
                {m.kind === "gaincurve" ? <span style={{ fontSize: "calc(12px * var(--md-type, 1))" }}><b>Clip gain</b> <span style={{ color: "var(--md-text-3)", fontSize: "calc(11px * var(--md-type, 1))" }}>on the clip: double-click the line for a point</span></span> : m.kind === "polarity" || m.kind === "reverse" ? <b style={{ fontSize: "calc(12px * var(--md-type, 1))" }}>{MODULE_NAMES[m.kind]}</b> : <button className="md-btn" data-testid={`fx-open-${m.kind}`} style={{ padding: "2px 10px" }} onClick={() => props.onOpen(m.id)} aria-label={`Open ${m.kind === "tape" ? `Tape ${tapeEdge(m)}` : MODULE_NAMES[m.kind]}`}>{m.kind === "tape" ? `Tape ${tapeEdge(m)}` : MODULE_NAMES[m.kind]}</button>}
              </li>
            ))}
          </ol>
          {h.modules.some((m) => !AUTO_GAIN_SKIPS.includes(m.kind)) && (
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "calc(12px * var(--md-type, 1))", marginBottom: 6 }} title="Matches what you try, and what is rendered, to the selection's own loudness, so an effect never sounds better only for being louder.">
              <input type="checkbox" data-testid="fx-autogain" checked={h.autoGain} onChange={(e) => props.onAutoGain?.(e.currentTarget.checked)} /> Auto-gain
            </label>
          )}
          <div style={{ display: "flex", gap: 6 }}>
            <button className="md-btn md-primary" data-testid="fx-render" onClick={() => props.onRender?.()} title="Write the processed selection to a new file in the channel's Library folder and put it in its place. ⌘Z undoes.">Render</button>
            <button className="md-btn" data-testid="fx-discard" onClick={() => props.onDiscard?.()}>Discard</button>
            {props.state && <span role="status" data-testid="fx-state" style={{ marginLeft: "auto", alignSelf: "center", fontSize: "calc(11px * var(--md-type, 1))", color: props.state === "solid" ? "var(--md-text-2)" : "var(--md-amber)" }}>{props.state === "solid" ? "preview ready" : STATE_WORDS[props.state]}</span>}
          </div>
        </div>
      )}
      {h.modules.length === 0 && <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", marginBottom: 6 }} role="group" aria-label="Add a tool">
        {(
          <>
            <button className="md-btn" data-testid="fx-add-tape-start" style={{ padding: "2px 10px" }} onClick={() => props.onTape?.("start")} title="Over the whole selection, speed and pitch rise from rest.">Tape start</button>
            <button className="md-btn" data-testid="fx-add-tape-stop" style={{ padding: "2px 10px" }} onClick={() => props.onTape?.("stop")} title="Over the whole selection, speed and pitch fall to rest, as a tape machine stopping.">Tape stop</button>
          </>
        )}
        <button className="md-btn" data-testid="fx-add-gaincurve" style={{ padding: "2px 10px" }} onClick={() => props.onAdd("gaincurve")} title="A gain line over the selection, flat to start: add points, shape it, then Render.">Clip gain</button>
        <button className="md-btn" data-testid="fx-add-reverse" style={{ padding: "2px 10px" }} onClick={() => props.onAdd("reverse")} title="Renders the selection backwards, in its place.">Reverse</button>
        <button className="md-btn" data-testid="fx-add-polarity" style={{ padding: "2px 10px" }} onClick={() => props.onAdd("polarity")} aria-label="Ø Polarity" aria-description="Renders the selection with every sample's sign flipped, in its place." title="Renders the selection with every sample's sign flipped, in its place.">Ø Polarity</button>
      </div>}
      {h.modules.length === 0 && <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }} role="group" aria-label="Try an effect">
        {CLIP_EFFECTS.map((k) => (
          <button key={k} className="md-btn" data-testid={`fx-add-${k}`} style={{ padding: "2px 10px" }} onClick={() => props.onAdd(k)}>{MODULE_NAMES[k]}</button>
        ))}
      </div>}
    </section>
  );
}

export interface FxWindowsProps extends Omit<DeskProps, "selected" | "meters" | "aHeld" | "armed" | "onArm" | "onRide" | "onSelect" | "onTrack" | "compGain"> {
  /** Render, Discard and Auto-gain for the try, in the window's header. */
  readonly fx?: {
    state(hostId: string): RenderState | null;
    onRender(): void;
    onDiscard(): void;
    onAutoGain(on: boolean): void;
  };
}

/** A clip's or set's effect windows, the Desk's own module windows over the Deck. */
export function FxWindows(props: FxWindowsProps) {
  const { fx, ...rest } = props;
  return (
    <>
      {props.windows.map((w: DeskWindow) => {
        const h = hostOf(props.project, w.strip);
        if (!h) return null;
        const st = fx?.state(h.id) ?? null;
        const bar: FxBar | undefined = fx && {
          state: st === null ? null : st === "solid" ? "preview ready" : STATE_WORDS[st],
          ready: st === "solid",
          autoGain: h.modules.some((m) => !AUTO_GAIN_SKIPS.includes(m.kind)) ? h.autoGain : null,
          onRender: fx.onRender,
          onDiscard: fx.onDiscard,
          onAutoGain: fx.onAutoGain,
        };
        const track: Track = { id: h.id, name: h.name, hue: 0, gain: 1, pan: 0, mute: false, solo: false, utility: { db: 0, bypass: false }, modules: h.modules, sends: [], lanes: [], clips: [], family: null, takes: [] };
        return (
          <ModuleWindow
            key={`${w.strip}:${w.key}`}
            {...rest}
            {...(bar ? { fx: bar } : {})}
            selected={h.id}
            meters={new Map()}
            compGain={() => 0}
            aHeld={false}
            armed={new Set()}
            onArm={() => undefined}
            onRide={() => undefined}
            onSelect={() => undefined}
            onTrack={() => undefined}
            win={w}
            track={track}
            label={h.kind === "set" ? "Set" : "Clip"}
            aux={false}
            host={h.kind}
          />
        );
      })}
    </>
  );
}
