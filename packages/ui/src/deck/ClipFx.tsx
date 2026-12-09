// The Effects chip's card and windows (build prompt §13, "Effects on clips and sets"): a selected
// clip or set lists its effects and adds the Noise editor, EQ or Reverb. Each effect opens the same module window
// as the Desk, titled with the clip or set. The card is a floating layer over the Deck.
import { useEffect, useRef } from "react";
import { CLIP_EFFECTS, hostOf, MODULE_NAMES, tapeEdge, type Module, type Project, type Track } from "@md/project";
import type { RenderState } from "@md/graph";
import type { DeskProps, DeskWindow } from "../desk/Desk.tsx";
import { ModuleWindow } from "../desk/windows.tsx";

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
  /** Choose the original take (true) or the processed one. */
  onOriginal?(original: boolean): void;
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
        <strong style={{ fontSize: 13 }}>FX</strong>
        <span className="md-chip" style={{ fontSize: 11 }}>{h.kind === "set" ? "Set" : "Clip"} · {h.name}</span>
        <button className="md-btn" style={{ marginLeft: "auto", padding: "2px 8px" }} onClick={props.onClose} aria-label="Close FX">Close</button>
      </header>
      {h.modules.length === 0 ? (
        <p style={{ margin: "0 0 6px", color: "var(--md-text-3)", fontSize: 11.5 }}>No effects yet. {h.kind === "set" ? "An effect here runs on every clip of the set, with one setting." : "They run before the channel's own modules."}</p>
      ) : (
        <ol style={{ listStyle: "none", margin: "0 0 6px", padding: 0 }} aria-label="Effects in order">
          {h.modules.map((m, i) => (
            <li key={m.id} style={{ display: "flex", alignItems: "center", gap: 6, padding: "3px 0" }}>
              <span style={{ color: "var(--md-text-3)", fontSize: 11, width: 14 }}>{i + 1}</span>
              {m.kind === "polarity" ? (
                <button className="md-btn" data-testid="fx-polarity" style={{ padding: "2px 10px" }} onClick={() => props.onPolarity?.()} aria-label="Polarity flipped: flip it back">Polarity flipped · flip back</button>
              ) : m.kind === "reverse" ? (
                <button className="md-btn" data-testid="fx-reverse" style={{ padding: "2px 10px" }} onClick={() => props.onReverse?.()} aria-label="Reversed: play it forwards again">Reversed · play forwards</button>
              ) : <button className="md-btn" data-testid={`fx-open-${m.kind}`} style={{ padding: "2px 10px" }} onClick={() => props.onOpen(m.id)} aria-label={`Open ${m.kind === "tape" ? `Tape ${tapeEdge(m)}` : MODULE_NAMES[m.kind]}${m.bypass ? " (bypassed)" : ""}`}>{m.kind === "tape" ? `Tape ${tapeEdge(m)}` : MODULE_NAMES[m.kind]}</button>}
              {m.bypass && <span style={{ color: "var(--md-text-3)", fontSize: 11 }}>bypassed</span>}
            </li>
          ))}
        </ol>
      )}
      {h.modules.length > 0 && (
        <div role="radiogroup" aria-label="Take" data-guide="fx-take" style={{ display: "flex", gap: 4, alignItems: "center", margin: "0 0 6px", fontSize: 12 }}>
          <span style={{ color: "var(--md-text-3)" }}>Take</span>
          {([[false, "With FX"], [true, "Original"]] as const).map(([o, label]) => (
            <button key={label} role="radio" aria-checked={h.original === o} tabIndex={h.original === o ? 0 : -1} className="md-wb" data-testid={`fx-take-${o ? "original" : "fx"}`}
              onKeyDown={(e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); props.onOriginal?.(!h.original); } }}
              onClick={() => h.original !== o && props.onOriginal?.(o)}>{label}</button>
          ))}
        </div>
      )}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", marginBottom: 6 }} role="group" aria-label="Add a tool">
        {!h.modules.some((m) => m.kind === "tape") && (
          <>
            <button className="md-btn" data-testid="fx-add-tape-start" style={{ padding: "2px 10px" }} onClick={() => props.onTape?.("start")} title="Speed and pitch rise from rest, then the audio plays in time.">+ Tape start</button>
            <button className="md-btn" data-testid="fx-add-tape-stop" style={{ padding: "2px 10px" }} onClick={() => props.onTape?.("stop")} title="Speed and pitch fall to rest, as a tape machine stopping.">+ Tape stop</button>
          </>
        )}
        {!h.modules.some((m) => m.kind === "reverse") && <button className="md-btn" data-testid="fx-add-reverse" style={{ padding: "2px 10px" }} onClick={() => props.onAdd("reverse")} title="Plays the selection backwards.">+ Reverse</button>}
        {!h.modules.some((m) => m.kind === "polarity") && <button className="md-btn" data-testid="fx-add-polarity" style={{ padding: "2px 10px" }} onClick={() => props.onPolarity?.()} aria-label="Add polarity flip" aria-description="Flips the sign of every sample, for a mic facing the other way or a null test." title="Flips the sign of every sample, for a mic facing the other way or a null test.">+ Ø Polarity</button>}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }} role="group" aria-label="Add an effect">
        {CLIP_EFFECTS.map((k) => (
          <button key={k} className="md-btn" data-testid={`fx-add-${k}`} style={{ padding: "2px 10px" }} onClick={() => props.onAdd(k)}>+ {MODULE_NAMES[k]}</button>
        ))}
        {props.state && h.modules.length > 0 && <span role="status" data-testid="fx-state" style={{ marginLeft: "auto", fontSize: 11, color: props.state === "solid" ? "var(--md-text-2)" : "var(--md-amber)" }}>{STATE_WORDS[props.state]}</span>}
      </div>
    </section>
  );
}

/** A clip's or set's effect windows, the Desk's own module windows over the Deck. */
export function FxWindows(props: Omit<DeskProps, "selected" | "meters" | "aHeld" | "armed" | "onArm" | "onRide" | "onSelect" | "onTrack" | "compGain">) {
  return (
    <>
      {props.windows.map((w: DeskWindow) => {
        const h = hostOf(props.project, w.strip);
        if (!h) return null;
        const track: Track = { id: h.id, name: h.name, hue: 0, gain: 1, pan: 0, mute: false, solo: false, utility: { db: 0, bypass: false }, modules: h.modules, sends: [], lanes: [], clips: [], family: null, takes: [] };
        return (
          <ModuleWindow
            key={`${w.strip}:${w.key}`}
            {...props}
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
