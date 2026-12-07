// The steps card of a magic crossfade (draft p. 30, "✦ How it worked"): three switches (1 · Pitch,
// 2 · Phase with the cap field, 3 · Crossfade), each with a sentence on what it did in this join's
// numbers. Each change renders again from the recipe, is one undo step, and plays the join again.
import { useEffect, useState } from "react";
import type { Clip, MagicSteps } from "@md/project";
import { magicSteps } from "@md/features";

export interface MagicCardProps {
  readonly clip: Clip;
  readonly rate: number;
  /** The last refusal while the card was open (p. 29). */
  readonly note?: string | null;
  onStep(id: string, change: { readonly steps?: MagicSteps; readonly capMs?: number } | null): void;
}

export function MagicCard(props: MagicCardProps) {
  const r = props.clip.magic!;
  const lines = magicSteps(props.rate, r);
  const [cap, setCap] = useState(String(r.capMs));
  useEffect(() => setCap(String(r.capMs)), [r.capMs]);
  const toggle = (k: keyof MagicSteps) => props.onStep(props.clip.id, { steps: { ...r.steps, [k]: !r.steps[k] } });
  const commitCap = () => {
    const v = Number(cap);
    if (cap.trim() === "" || !Number.isFinite(v)) return setCap(String(r.capMs));
    if (v !== r.capMs) props.onStep(props.clip.id, { capMs: v });
  };
  const row = (k: keyof MagicSteps, label: string, text: string, extra?: React.ReactNode) => (
    <div style={{ padding: "6px 0", borderTop: "1px solid var(--md-line)" }}>
      <label style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: 12.5 }}>
        <input type="checkbox" autoFocus={k === "pitch"} style={{ accentColor: "var(--md-purple)" }} checked={r.steps[k]} onChange={() => toggle(k)} data-testid={`mxf-step-${k}`} />
        {label}
        {extra}
      </label>
      <p data-testid={`mxf-line-${k}`} style={{ margin: "3px 0 0 22px", color: "var(--md-text-2)", fontSize: 11.5, lineHeight: 1.35 }}>{text}</p>
    </div>
  );
  return (
    <section
      role="dialog"
      aria-label="How the magic crossfade worked"
      data-testid="mxf-card"
      data-guide="mxf-card"
      className="md-glass"
      style={{ background: "color-mix(in srgb, var(--md-surface-1) 92%, transparent)", backdropFilter: "blur(12px)", position: "absolute", right: 6, bottom: 6, width: 320, border: "1px solid var(--md-line)", borderRadius: 12, padding: "8px 12px", zIndex: 7, boxShadow: "0 12px 40px rgba(20, 6, 19, 0.6)" }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          props.onStep(props.clip.id, null);
        }
      }}
    >
      <header style={{ display: "flex", alignItems: "center", gap: 8, paddingBottom: 6 }}>
        <strong style={{ fontSize: 13, color: "var(--md-purple)" }}>✦ How it worked</strong>
        <button className="md-btn" style={{ marginLeft: "auto", padding: "2px 8px" }} onClick={() => props.onStep(props.clip.id, null)} aria-label="Close the steps card">Close</button>
      </header>
      <p style={{ margin: "0 0 6px", fontSize: 11.5, color: "var(--md-text-2)" }}>
        {r.a.name}: {r.notesA || "—"} · {r.b.name}: {r.notesB || "—"} · shared note {r.note}
      </p>
      {row("pitch", "1 · Pitch", lines.pitch)}
      {row(
        "phase",
        "2 · Phase",
        lines.phase,
        <span style={{ marginLeft: "auto", fontWeight: 400, display: "flex", alignItems: "center", gap: 4 }}>
          cap
          <input
            aria-label="Phase cap in milliseconds"
            data-testid="mxf-cap"
            value={cap}
            inputMode="decimal"
            onChange={(e) => setCap(e.target.value)}
            onBlur={commitCap}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.stopPropagation();
                commitCap();
              }
            }}
            style={{ width: 40, font: "11.5px var(--md-mono, monospace)", background: "var(--md-surface-2)", color: "var(--md-text)", border: `1px solid ${lines.hitCap ? "var(--md-amber)" : "var(--md-line)"}`, borderRadius: 4, padding: "1px 4px" }}
          />
          ms
        </span>,
      )}
      {row("blend", "3 · Crossfade", lines.blend)}
      {props.note && (
        <p role="status" data-testid="mxf-note" style={{ margin: "6px 0 0", fontSize: 11.5, color: "var(--md-red)" }}>{props.note}</p>
      )}
    </section>
  );
}
