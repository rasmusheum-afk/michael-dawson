// The steps card of a magic crossfade (draft p. 22: "a popover under the strip that lists the
// analysis in plain words"; p. 30, "✦ How it worked"), laid out and worded as in the Clip Desk
// artifact (owner's notes, 2026-12-10: the information belongs in the chip): what the join is,
// then three switches (1 · Pitch with the shared notes, 2 · Phase with the cap field and "hit the
// cap", 3 · Crossfade), each with a sentence in this join's numbers. Each change renders again
// from the recipe, is one undo step, and plays the join again.
import { useEffect, useRef, useState } from "react";
import type { Clip, MagicSteps } from "@md/project";
import { magicSteps } from "@md/features";

export interface MagicCardProps {
  readonly clip: Clip;
  readonly rate: number;
  /** "Strings, 2.1 → 2.3 (0.70 s)": the channel and the area the join covers. */
  readonly where: string;
  /** The last refusal while the card was open (p. 29). */
  readonly note?: string | null;
  /** The strip's centre and the top of the room under it, in the canvas's pixels; the card stays
   *  whole inside the canvas. */
  readonly x: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  onStep(id: string, change: { readonly steps?: MagicSteps; readonly capMs?: number } | null): void;
}

const CARD_W = 372;
/** The bottom of the canvas where toasts appear (40 px up, one line high). */
const TOAST_BAND = 84;

export function MagicCard(props: MagicCardProps) {
  const r = props.clip.magic!;
  const lines = magicSteps(props.rate, r);
  const [cap, setCap] = useState(String(r.capMs));
  useEffect(() => setCap(String(r.capMs)), [r.capMs]);
  const ref = useRef<HTMLElement>(null);
  // Esc gives the focus back to what opened the card (the ✦ How it worked chip): taken while the
  // card first renders, before its first switch takes the focus.
  const [opener] = useState<Element | null>(() => (typeof document === "undefined" ? null : document.activeElement));
  const toggle = (k: keyof MagicSteps) => props.onStep(props.clip.id, { steps: { ...r.steps, [k]: !r.steps[k] } });
  const commitCap = () => {
    const v = Number(cap);
    if (cap.trim() === "" || !Number.isFinite(v)) return setCap(String(r.capMs));
    if (v !== r.capMs) props.onStep(props.clip.id, { capMs: v });
  };
  const w = Math.min(CARD_W, Math.max(200, props.width - 8));
  const left = Math.max(4, Math.min(props.width - w - 4, props.x - w / 2));
  // Always under the strip, so its chip (Hide steps) stays in reach; what does not fit scrolls,
  // above the band at the bottom where toasts appear.
  const top = props.top;
  const room = Math.max(140, props.height - top - TOAST_BAND);
  const step = (k: keyof MagicSteps, label: string, text: string, extra?: React.ReactNode, small?: string) => (
    <div style={{ display: "grid", gridTemplateColumns: "18px 1fr", gap: 6, padding: "7px 0", borderTop: "1px solid var(--md-line)" }}>
      <input
        type="checkbox"
        id={`mxf-${k}`}
        autoFocus={k === "pitch"}
        style={{ accentColor: "var(--md-purple)", margin: "2px 0 0", alignSelf: "start" }}
        checked={r.steps[k]}
        onChange={() => toggle(k)}
        data-testid={`mxf-step-${k}`}
      />
      <div style={{ fontSize: "calc(11.5px * var(--md-type, 1))", lineHeight: 1.4, color: "var(--md-text-2)" }}>
        <label htmlFor={`mxf-${k}`} style={{ fontWeight: 700, color: "var(--md-text)", marginRight: 5 }}>{label}</label>
        <span data-testid={`mxf-line-${k}`}>{text}</span>
        {extra}
        {small && <small style={{ display: "block", marginTop: 3, color: "var(--md-text-2)", fontSize: "calc(10.5px * var(--md-type, 1))" }}>{small}</small>}
      </div>
    </div>
  );
  return (
    <section
      ref={ref}
      role="dialog"
      aria-label="How the magic crossfade worked"
      data-testid="mxf-card"
      data-guide="mxf-card"
      className="md-glass"
      style={{ position: "absolute", left, top, width: w, maxHeight: room, overflowY: "auto", boxSizing: "border-box", background: "color-mix(in srgb, var(--md-surface-1) 92%, transparent)", border: "1px solid var(--md-line)", borderRadius: 12, padding: "10px 12px 6px", zIndex: 6, boxShadow: "0 12px 40px rgba(20, 6, 19, 0.6)" }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          const back = opener;
          props.onStep(props.clip.id, null);
          if (back instanceof HTMLElement && back.isConnected) back.focus();
        }
      }}
    >
      <h3 style={{ margin: "0 0 4px", font: "400 calc(17px * var(--md-type, 1))/1.2 var(--md-serif, serif)", color: "var(--md-text)" }}>Magic crossfade: join two takes so the seam disappears</h3>
      <p data-testid="mxf-where" style={{ margin: "0 0 2px", fontSize: "calc(11.5px * var(--md-type, 1))", color: "var(--md-text-2)" }}>Area: {props.where}</p>
      <p style={{ margin: "0 0 8px", fontSize: "calc(11px * var(--md-type, 1))", color: "var(--md-text-2)" }}>Applied: toggle any step to hear what it adds. ⌘Z undoes it.</p>
      {props.note && (
        <p role="alert" data-testid="mxf-note" style={{ margin: "0 0 8px", padding: "5px 8px", borderRadius: 8, fontSize: "calc(11.5px * var(--md-type, 1))", color: "var(--md-text)", border: "1px solid var(--md-red)", background: "color-mix(in srgb, var(--md-red) 18%, transparent)" }}>
          <b>Not done.</b> {props.note}
        </p>
      )}
      <div style={{ border: "1px solid var(--md-line)", borderRadius: 10, padding: "6px 10px 2px", background: "color-mix(in srgb, var(--md-surface-2) 60%, transparent)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "calc(12px * var(--md-type, 1))", fontWeight: 700, color: "var(--md-text)", paddingBottom: 6 }}>
          What the magic crossfade did
          <span data-testid="mxf-note-chip" style={{ font: "600 calc(11px * var(--md-type, 1)) var(--md-sans, sans-serif)", border: "1px solid var(--md-purple)", color: "var(--md-purple)", borderRadius: 999, padding: "1px 9px" }}>✦ {r.note}</span>
        </div>
        {step("pitch", "1 · Pitch", lines.pitch, null, lines.shared)}
        {step(
          "phase",
          "2 · Phase",
          lines.phase,
          <>
            {lines.hitCap && (
              <span data-testid="mxf-hit-cap" style={{ marginLeft: 6, font: "600 calc(11px * var(--md-type, 1)) var(--md-sans, sans-serif)", border: "1px solid var(--md-amber)", color: "var(--md-amber)", borderRadius: 999, padding: "0 8px", whiteSpace: "nowrap" }}>hit the cap</span>
            )}
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4, marginLeft: 6, whiteSpace: "nowrap" }}>
              Cap
              <input
                type="number"
                min={0}
                max={20}
                step={0.5}
                aria-label="Phase cap in milliseconds"
                data-testid="mxf-cap"
                value={cap}
                onChange={(e) => setCap(e.target.value)}
                onBlur={commitCap}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.stopPropagation();
                    commitCap();
                  }
                }}
                style={{ width: "6ch", font: "calc(11.5px * var(--md-type, 1)) var(--md-mono, monospace)", background: "var(--md-surface-2)", color: "var(--md-text)", border: `1px solid ${lines.hitCap ? "var(--md-amber)" : "var(--md-line)"}`, borderRadius: 4, padding: "1px 4px" }}
              />
              ms
            </span>
          </>,
        )}
        {step("blend", "3 · Crossfade", lines.blend)}
        <p data-testid="mxf-proof" style={{ margin: 0, padding: "6px 0", borderTop: "1px solid var(--md-line)", fontSize: "calc(11.5px * var(--md-type, 1))", color: "var(--md-text-2)" }}>
          <b style={{ color: "var(--md-text)" }}>Checked after the render:</b> {lines.proof}
        </p>
      </div>
    </section>
  );
}
