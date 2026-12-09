// The Dal Segno mark (owner's upload, 2026-12-09): a slashed S with two dots, traced from the
// owner's drawing, in warm gold on the plum background. Used by the favicon, the install icon
// (apps/web/serve.mjs keeps a copy of ICON_SVG; brand.test.ts checks they match) and the
// opening card.

/** Warm gold of the mark. */
export const SEGNO_GOLD = "#E0B354";
/** The plum background. */
export const SEGNO_BG = "#271126";
/** The mark's outline (fill with the even-odd rule); SEGNO_VIEWBOX frames it exactly. */
export const SEGNO_D = "M18.8 474.8C19.9 473.0 40.8 436.2 65.3 393.0C89.8 349.8 115.9 304.0 123.4 291.1C130.9 278.2 137.0 267.6 137.0 267.4C137.0 267.3 129.0 262.1 119.2 256.0C68.2 223.9 42.2 197.5 26.8 161.8C7.8 117.7 18.1 68.4 52.8 37.7C66.8 25.2 82.6 19.8 105.0 19.8C112.2 19.8 120.5 20.5 124.6 21.3C162.2 29.2 189.6 62.6 191.7 103.0C192.6 120.0 188.6 132.5 179.6 140.8C173.6 146.3 169.0 147.5 153.5 147.5C138.4 147.5 135.5 146.5 127.9 138.3C112.8 122.2 110.3 99.4 121.3 78.7C124.1 73.3 126.1 71.2 135.5 63.6L138.4 61.2L136.6 57.1C134.2 51.9 126.4 44.5 120.5 42.0C101.0 33.6 83.5 40.3 73.6 60.0C60.5 86.2 78.1 134.4 113.4 169.5C126.7 182.7 155.6 204.8 164.2 208.5L167.9 210.0L171.2 204.2C173.1 201.1 197.7 158.1 225.9 108.8L277.3 19.0L298.7 19.0L320.1 19.0L318.9 21.3C316.0 26.7 227.7 182.0 214.7 204.5C206.7 218.2 200.4 229.8 200.6 230.1C200.8 230.4 208.4 235.4 217.6 241.1C241.6 256.2 257.4 268.4 274.9 285.5C297.3 307.4 303.1 315.6 310.8 336.1C317.6 354.0 319.4 363.3 319.4 380.5C319.4 406.3 313.7 424.1 299.3 443.5C281.7 467.2 257.7 478.8 228.5 477.7C213.4 477.2 207.0 475.7 194.5 469.6C164.9 455.4 145.9 426.2 144.3 392.0C143.2 370.2 152.0 353.7 166.9 349.3C173.8 347.3 192.6 347.9 198.1 350.2C211.0 355.8 221.2 373.7 221.3 391.0C221.4 408.9 215.3 421.0 200.3 432.7L197.5 434.9L199.9 439.5C205.7 450.5 217.7 457.3 231.5 457.4C252.1 457.6 266.0 440.2 266.0 414.4C266.0 384.5 244.2 346.4 209.9 316.6C195.4 303.9 172.8 288.0 169.5 288.0C169.0 288.0 166.1 292.2 163.1 297.3C149.5 320.6 124.9 363.7 99.0 409.5C83.5 437.0 68.3 463.7 65.4 468.8L59.9 478.0L38.4 478.0L16.8 478.0L18.8 474.8ZM66.8 315.6C53.1 310.6 47.6 297.5 53.9 285.2C57.9 277.5 64.2 274.0 74.3 274.0C89.4 274.0 98.7 291.3 91.4 305.8C86.6 315.5 76.8 319.4 66.8 315.6ZM258.5 223.2C244.4 216.6 242.4 195.8 255.0 187.2C265.9 179.8 279.8 182.9 285.7 193.9C289.7 201.5 288.4 212.8 282.7 218.8C277.7 224.2 265.4 226.4 258.5 223.2Z";
export const SEGNO_VIEWBOX = "16.8 19 303.3 459";

/** The app icon, following the macOS icon grid: on a 1024 canvas a rounded 824 tile, so the
 *  icon sits at the same visual size as its neighbours in a tab, a Dock or a taskbar; the mark
 *  fills about two thirds of the tile's height. */
export const ICON_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">` +
  `<rect x="100" y="100" width="824" height="824" rx="185" fill="${SEGNO_BG}"/>` +
  `<path transform="translate(313.9 219.8) scale(1.176)" fill="${SEGNO_GOLD}" fill-rule="evenodd" d="${SEGNO_D}"/></svg>`;

/** The icon as a data: link, so the favicon also shows when the file is opened straight from disk. */
export const ICON_DATA_URL = `data:image/svg+xml,${encodeURIComponent(ICON_SVG)}`;
