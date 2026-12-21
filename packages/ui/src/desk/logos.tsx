// The Desk's tile logos and liveries after the owner's Desk artifact (reference/demos/the-desk.html,
// its ICON, MODS and SIMI): each module a logo on a plate in its own hue, saturation and pattern;
// the master's modules on one graphite-and-amber plate (draft p. 12). Modules the artifact does not
// show (Delay, tape, polarity, reverse, dither) keep the app's own.
import type { CSSProperties, ReactNode } from "react";
import type { Module } from "@md/project";

/** A 24 × 24 logo in one stroke weight (the artifact's `I`, 1.7 unless given). */
export function Logo({ children, width = 1.7 }: { children: ReactNode; width?: number }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" width="24" height="24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  );
}

const SPEC_OPACITY = [[0.15, 0.3, 0.55, 0.2], [0.35, 0.7, 0.95, 0.4], [0.2, 0.5, 0.65, 0.25], [0.1, 0.2, 0.3, 0.15]] as const;
const REV_HEIGHTS = [17, 12, 8.5, 6, 4, 2.6] as const;

export type LogoKey = "U" | Module["kind"] | "pan" | "send" | "meq" | "mcomp" | "maximizer" | "metrics";

/** The logos (the artifact's paths, in its stroke weights). */
export const LOGO: Record<LogoKey, ReactNode> = {
  U: <><path d="M6 7v6a6 6 0 0 0 12 0V7" /><path d="M3 4h18" strokeDasharray="2 2.6" opacity=".6" /></>,
  eq: <><path d="M2.5 13.5c3.2 0 4-7 7.5-7s3.5 11 7 11c2 0 2.8-3.5 4.5-3.5" /><circle cx="10" cy="6.5" r="1.4" fill="currentColor" /><circle cx="17" cy="17.5" r="1.4" fill="currentColor" /></>,
  comp: <><path d="M3.5 3.5v17h17" opacity=".4" /><path d="M3.5 20.5L20.5 3.5" strokeDasharray="2 2.6" opacity=".5" /><path d="M3.5 20.5L10 14c3-3 6-3.8 10.5-4.2" /></>,
  rider: <><path d="M3 8h18M3 16h18" strokeDasharray="1.5 2.6" opacity=".55" /><path d="M3 19c2.6 0 3-10 6-10s3.4 8 6.5 8 2.6-5 5.5-5" /></>,
  noise: (
    <>
      {SPEC_OPACITY.flatMap((row, r) => row.map((o, c) => <rect key={`${r}${c}`} x={3 + c * 5} y={3 + r * 5} width="4" height="4" rx=".8" fill="currentColor" fillOpacity={o} stroke="none" />))}
      <rect x="2" y="7.5" width="15" height="9" rx="1.5" strokeDasharray="2 2" strokeWidth="1.3" />
    </>
  ),
  pitch: <><path d="M3 12h18" opacity=".3" /><path d="M3 17h5l2.5-9H15l2 6h4" /><circle cx="8" cy="17" r="1.4" fill="currentColor" /><circle cx="15" cy="8" r="1.4" fill="currentColor" /></>,
  spectral: <><path d="M3 19c4 0 5-9 9-9s3.8 5 9 5" /><path d="M14.5 4h7M16 4v3M20 4v3" strokeWidth="1.9" /></>,
  sat: <><path d="M3 12h18" opacity=".3" /><path d="M3 19h3c4.5 0 4.5-14 9-14h6" /></>,
  bloom: (
    <g strokeWidth="1.4">
      {[0, 1, 2, 3, 4, 5].map((i) => <ellipse key={i} cx="12" cy="6.6" rx="2.3" ry="4" transform={`rotate(${i * 60} 12 12)`} />)}
      <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
    </g>
  ),
  chorus: <>{[0, 1, 2, 3].map((i) => <path key={i} d={`M${2 + i * 0.9} ${5.5 + i * 4.2}c1.4-3 2.6-3 4 0s2.6 3 4 0 2.6-3 4 0 2.6 3 4 0`} opacity={1 - i * 0.2} />)}</>,
  reverb: <>{REV_HEIGHTS.map((h, i) => <path key={i} d={`M${3.5 + i * 3.4} ${12 - h / 2}v${h}`} opacity={1 - i * 0.1} strokeWidth="2" />)}</>,
  send: <><path d="M3 12h6" /><path d="M9 12l5-6h6" /><path d="M9 12l5 6h6" /><path d="M17.8 3.8L20.5 6l-2.7 2.2M17.8 15.8L20.5 18l-2.7 2.2" /></>,
  pan: <><path d="M4 17a8 8 0 0 1 16 0" /><path d="M12 17l4.2-6.4" /><circle cx="12" cy="17" r="1.5" fill="currentColor" /><path d="M4 20.5v-1.6M20 20.5v-1.6M12 6.6V5" opacity=".6" /></>,
  meq: <><path d="M3 20h18" opacity=".3" /><path d="M2.5 15.5c4 0 5-8 9.5-8s5.5 8 9.5 8" /><circle cx="12" cy="7.5" r="1.4" fill="currentColor" /></>,
  // The artifact has no Master Compressor: the Compressor's logo on the master's plate.
  mcomp: <><path d="M3.5 3.5v17h17" opacity=".4" /><path d="M3.5 20.5L20.5 3.5" strokeDasharray="2 2.6" opacity=".5" /><path d="M3.5 20.5L10 14c3-3 6-3.8 10.5-4.2" /></>,
  maximizer: <><path d="M3 5.5h18" strokeDasharray="2 2.6" opacity=".55" /><path d="M2.5 12L5 6h3.2L11.4 18h3.2L17.8 6H21l.5 6" /></>,
  metrics: <><path d="M3 8h18" strokeDasharray="1.5 2.6" opacity=".5" />{([[5, 12], [9.7, 4.5], [14.4, 9], [19, 14]] as const).map(([x, y]) => <path key={x} d={`M${x} 20.5V${y + 3}`} strokeWidth="2.8" />)}</>,
  // The app's own, for the modules the artifact does not show.
  delay: <><path d="M4 18V6" /><path d="M10 18v-8" opacity=".75" /><path d="M15 18v-5" opacity=".55" /><path d="M19 18v-3" opacity=".4" /><path d="M3 18h18" opacity=".35" /></>,
  tape: <><circle cx="7" cy="12" r="4" /><circle cx="17" cy="12" r="4" /><path d="M7 16h10" /></>,
  polarity: <><circle cx="12" cy="12" r="7" /><path d="M6 18L18 6" /></>,
  reverse: <><path d="M20 12H5" /><path d="M10 7l-5 5 5 5" /></>,
  dither: <><path d="M3 18h3v-3h3v-3h3v-3h3v-3h3" /></>,
  // Version 8: the Volume shaper, a pumping envelope under a trigger.
  // Version 8: clip gain, a line with two points over a waveform.
  gaincurve: <><path d="M3 16c3-6 5 2 8-4s5 2 8-3" opacity=".55" /><path d="M3 12l6-4 6 6 6-6" /><circle cx="9" cy="8" r="1.6" /><circle cx="15" cy="14" r="1.6" /></>,
  shaper: <><path d="M3 5v3M10 5v3M17 5v3" opacity=".6" /><path d="M3 9l1 9c2 0 4-8 6-9l1 9c2 0 4-8 6-9l1 9h3" /></>,
};

/** The plus and the cross. */
export const PLUS = <path d="M12 5v14M5 12h14" />;
export const CROSS = <path d="M6 6l12 12M18 6L6 18" />;

/** Each tile's livery: hue and saturation for its plate and accent, and its pattern (the
 *  artifact's MODS; graphite marks the master's plate). */
export interface Livery {
  readonly h: number;
  readonly s: number;
  readonly p: string;
  readonly graphite?: true;
  /** A bright plate with a dark symbol (Utility, Send, PAN+: version 8). */
  readonly light?: true;
}
// Version 8 (owner's list): EQ blue, Compressor gold and amber, Smart-rider green, Saturation red,
// Chorus teal, Reverb purple, Delay pink, Volume shaper yellow; more saturated, with a stronger
// contrast between the symbol and its plate. Utility, Send and PAN+ have a bright plate and a dark
// symbol in the plum palette's light tints instead of dusty beige.
export const LIVERY: Record<LogoKey, Livery> = {
  U: { h: 282, s: 62, p: "ticks", light: true },
  eq: { h: 214, s: 90, p: "grid" },
  comp: { h: 40, s: 95, p: "stripes" },
  rider: { h: 138, s: 78, p: "dots" },
  noise: { h: 250, s: 70, p: "scan" },
  pitch: { h: 300, s: 70, p: "steps" },
  spectral: { h: 192, s: 85, p: "lattice" },
  sat: { h: 356, s: 88, p: "lattice" },
  bloom: { h: 24, s: 90, p: "rings" },
  chorus: { h: 174, s: 85, p: "wave" },
  reverb: { h: 272, s: 80, p: "rings" },
  send: { h: 332, s: 70, p: "bars", light: true },
  pan: { h: 196, s: 72, p: "steps", light: true },
  meq: { h: 38, s: 90, p: "grid", graphite: true },
  mcomp: { h: 38, s: 90, p: "stripes", graphite: true },
  maximizer: { h: 38, s: 90, p: "stripes", graphite: true },
  metrics: { h: 38, s: 90, p: "scan", graphite: true },
  delay: { h: 326, s: 85, p: "dots" },
  shaper: { h: 52, s: 95, p: "bars" },
  gaincurve: { h: 282, s: 62, p: "bars", light: true },
  tape: { h: 30, s: 40, p: "stripes" },
  polarity: { h: 0, s: 0, p: "ticks" },
  reverse: { h: 200, s: 30, p: "ticks" },
  dither: { h: 200, s: 20, p: "dots" },
};

/** A tile's class and style for its livery. */
export function liveryOf(k: LogoKey): { className: string; style: CSSProperties } {
  const l = LIVERY[k];
  return { className: `md-lv md-p-${l.p}${l.graphite ? " md-graphite" : ""}${l.light ? " md-light" : ""}`, style: { ["--h" as string]: l.h, ["--s" as string]: l.s } };
}

/** The listening setups' logos (the artifact's SIMI; its Reference is Flat here, build prompt §11). */
export const SETUP_LOGO = {
  flat: <><path d="M3 12h18" /><circle cx="3.5" cy="12" r="1.3" fill="currentColor" /><circle cx="20.5" cy="12" r="1.3" fill="currentColor" /></>,
  cubes: <><rect x="5.5" y="5.5" width="13" height="13" rx="2" /><circle cx="12" cy="12" r="4.2" /><circle cx="12" cy="12" r="1.3" fill="currentColor" /></>,
  ns10: <><rect x="6.5" y="3" width="11" height="18" rx="1.6" /><circle cx="12" cy="8" r="1.6" /><circle cx="12" cy="14.8" r="3.7" fill="currentColor" fillOpacity=".25" /></>,
  bedroom: <><path d="M4 5h16v14H4z" /><path d="M4 5l5 5M20 5l-5 5" opacity=".4" /><circle cx="12" cy="15.5" r="1.8" fill="currentColor" stroke="none" /></>,
  kitchen: <><path d="M4 4h10v6h6v10H4z" /><path d="M14 10l-5 4" opacity=".4" /><circle cx="8.5" cy="16" r="1.8" fill="currentColor" stroke="none" /></>,
  stairwell: <><path d="M5 3h14v18H5z" /><path d="M5 18h4v-3h4v-3h4V9h2" opacity=".6" /><circle cx="9" cy="7.5" r="1.7" fill="currentColor" stroke="none" /></>,
} as const;
export type Setup = keyof typeof SETUP_LOGO;
export const SETUP_NAMES: Record<Setup, string> = { flat: "Flat", cubes: "Mix Cubes", ns10: "NS10s", bedroom: "Bedroom", kitchen: "Kitchen", stairwell: "Stairwell" };
