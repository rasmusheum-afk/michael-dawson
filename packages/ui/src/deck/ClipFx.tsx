// The Effects chip's card and windows (build prompt §13, "Effects on clips and sets"): a selected
// clip or set lists its effects and adds the Noise editor, EQ or Reverb. Each effect opens the same module window
// as the Desk, titled with the clip or set. The card is a floating layer over the Deck.
import { CLIP_EFFECTS, hostOf, MODULE_NAMES, type Module, type Project, type Track } from "@md/project";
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
  onClose(): void;
}

export function FxCard(props: FxCardProps) {
  const h = hostOf(props.project, props.host);
  if (!h) return null;
  return (
    <section
      role="dialog"
      aria-label={`Effects on ${h.kind} ${h.name}`}
      data-testid="fx-card"
      data-guide="fx-card"
      className="md-glass"
      style={{ position: "absolute", left: 6, bottom: 6, width: 280, border: "1px solid var(--md-line)", borderRadius: 12, padding: "8px 12px", zIndex: 7, boxShadow: "0 12px 40px rgba(20, 6, 19, 0.6)" }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          props.onClose();
        }
      }}
    >
      <header style={{ display: "flex", alignItems: "center", gap: 8, paddingBottom: 6 }}>
        <strong style={{ fontSize: 13 }}>Effects</strong>
        <span className="md-chip" style={{ fontSize: 11 }}>{h.kind === "set" ? "Set" : "Clip"} · {h.name}</span>
        <button className="md-btn" style={{ marginLeft: "auto", padding: "2px 8px" }} onClick={props.onClose} aria-label="Close Effects">Close</button>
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
              ) : <button className="md-btn" data-testid={`fx-open-${m.kind}`} style={{ padding: "2px 10px" }} onClick={() => props.onOpen(m.id)} aria-label={`Open ${MODULE_NAMES[m.kind]}${m.bypass ? " (bypassed)" : ""}`}>{MODULE_NAMES[m.kind]}</button>}
              {m.bypass && <span style={{ color: "var(--md-text-3)", fontSize: 11 }}>bypassed</span>}
            </li>
          ))}
        </ol>
      )}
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
