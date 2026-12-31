// King Ledley's mark: the Coda sign where Michael Dawson has the Dal Segno (owner, 2026-12-30), in
// the same gold, on the dark grey the owner chose. Drawn here: a ring, thicker at its sides as an
// engraver cuts it, crossed by two bars that run past it. serve.mjs keeps a copy of ICON_SVG;
// brand.test.ts checks they match.
export const GOLD = "#E0B354";
export const BG = "#1C1D22";
/** Filled with the even-odd rule: the ring, its opening, and the bars outside and inside it. */
export const CODA_D =
  "M150 62C214 62 254 126 254 210C254 294 214 358 150 358C86 358 46 294 46 210C46 126 86 62 150 62ZM150 78C112 78 92 136 92 210C92 284 112 342 150 342C188 342 208 284 208 210C208 136 188 78 150 78Z";
export const CODA_BARS = "M141 8H159V412H141ZM4 201H296V219H4Z";
export const CODA_VIEWBOX = "0 0 300 420";

export const ICON_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">` +
  `<rect x="100" y="100" width="824" height="824" rx="185" fill="${BG}"/>` +
  `<g transform="translate(302 218) scale(1.4)" fill="${GOLD}" fill-rule="evenodd"><path d="${CODA_D}"/><path d="${CODA_BARS}"/></g></svg>`;
export const ICON_DATA_URL = `data:image/svg+xml,${encodeURIComponent(ICON_SVG)}`;
