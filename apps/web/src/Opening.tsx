// The opening card (owner's request, 2026-12-09): for two seconds after the app opens, the gold
// Dal Segno with "Michael Dawson" in a medium condensed white serif underneath, then it fades.
// It never takes a click or a key: the app underneath is ready while it shows.
import { useEffect, useState } from "react";
import { SEGNO_BG, SEGNO_D, SEGNO_GOLD, SEGNO_VIEWBOX } from "./brand.ts";

export const OPENING_MS = 2000;

export function Opening() {
  const [phase, setPhase] = useState<"on" | "fading" | "gone">("on");
  useEffect(() => {
    const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    const a = setTimeout(() => setPhase(still ? "gone" : "fading"), OPENING_MS);
    const b = setTimeout(() => setPhase("gone"), OPENING_MS + (still ? 0 : 400));
    return () => { clearTimeout(a); clearTimeout(b); };
  }, []);
  if (phase === "gone") return null;
  return (
    <div className="md-opening" data-testid="opening" aria-hidden="true" data-phase={phase} style={{ background: SEGNO_BG }}>
      <svg viewBox={SEGNO_VIEWBOX} width="88" height="133" role="presentation">
        <path d={SEGNO_D} fill={SEGNO_GOLD} fillRule="evenodd" />
      </svg>
      <div className="md-opening-name">Michael Dawson</div>
    </div>
  );
}

/** The mark beside the title in the top bar, at the size of the title's capitals. */
export function Mark({ size = 18 }: { size?: number }) {
  return (
    <svg viewBox={SEGNO_VIEWBOX} height={size} width={Math.round((size * 303.3) / 459)} aria-hidden="true" style={{ flex: "none", display: "block" }}>
      <path d={SEGNO_D} fill={SEGNO_GOLD} fillRule="evenodd" />
    </svg>
  );
}
