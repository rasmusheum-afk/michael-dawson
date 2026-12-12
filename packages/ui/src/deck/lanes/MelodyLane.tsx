// A melody lane (owner's notes, 2026-12-10: "melody has its own lane which displays nothing until
// expanded. When melody is expanded is it increases a lot, so it can fit a piano-roll displaying
// the MIDI"). Its notes come from a MIDI file; open, a piano roll shows them over time, a row per
// semitone with the black keys shaded and every C named.
import { melodiesOf, type Project } from "@md/project";
import { tAt, xOf } from "../geometry.ts";
import { alpha, readPalette } from "../paint.ts";
import { laneColour, useLaneCanvas, type LaneBodyProps } from "./common.ts";

const NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const BLACK = new Set([1, 3, 6, 8, 10]);
const KEYS_W = 30;

/** "C4" for MIDI key 60. */
export const keyName = (k: number): string => `${NAMES[k % 12]}${Math.floor(k / 12) - 1}`;

/** The keys the roll shows: the notes' range with two semitones to spare, at least an octave. */
function keyRange(keys: readonly number[]): { lo: number; hi: number } {
  if (keys.length === 0) return { lo: 60, hi: 72 };
  let lo = Math.min(...keys) - 2;
  let hi = Math.max(...keys) + 2;
  while (hi - lo < 12) {
    lo--;
    hi++;
  }
  return { lo: Math.max(0, lo), hi: Math.min(127, hi) };
}

export function MelodyLane(props: LaneBodyProps) {
  const { project: p, view: v, row, width } = props;
  const lane = melodiesOf(p).find((m) => m.id === row.melody) ?? null;
  const notes = lane?.notes ?? [];
  const h = row.h;
  const ref = useLaneCanvas(width, h, (g, el) => {
    if (!row.open) return; // slim: nothing until it is opened
    const c = readPalette(el);
    const col = laneColour(el, "melody");
    const { lo, hi } = keyRange(notes.map((n) => n.key));
    const rows = hi - lo + 1;
    const rh = (h - 6) / rows;
    const yOf = (k: number) => 3 + (hi - k) * rh;
    for (let k = lo; k <= hi; k++) {
      const y = yOf(k);
      g.fillStyle = BLACK.has(k % 12) ? alpha(c.text, 0.05) : alpha(c.text, 0.015);
      g.fillRect(KEYS_W, y, width - KEYS_W, rh);
      if (k % 12 === 0) {
        g.fillStyle = alpha(c.text, 0.14);
        g.fillRect(KEYS_W, Math.round(y + rh) - 0.5, width - KEYS_W, 1);
      }
    }
    const t0 = tAt(p, v, 0);
    const t1 = tAt(p, v, width);
    for (const n of notes) {
      if (n.start + n.length < t0 || n.start > t1) continue;
      const x0 = Math.max(KEYS_W, xOf(p, v, n.start));
      const x1 = xOf(p, v, n.start + n.length);
      if (x1 <= KEYS_W) continue;
      g.fillStyle = alpha(col, 0.85);
      g.beginPath();
      g.roundRect(x0, yOf(n.key) + 0.5, Math.max(2, x1 - x0 - 1), Math.max(2, rh - 1), Math.min(2, rh / 2));
      g.fill();
    }
    // The keys at the left, every C named.
    g.fillStyle = c.bg;
    g.fillRect(0, 0, KEYS_W, h);
    g.font = "9px ui-monospace, 'DM Mono', monospace";
    g.textBaseline = "middle";
    for (let k = lo; k <= hi; k++) {
      const y = yOf(k);
      const black = BLACK.has(k % 12);
      g.fillStyle = black ? alpha(c.text, 0.16) : alpha(c.text, 0.72);
      g.fillRect(2, y + 0.5, black ? 16 : KEYS_W - 4, Math.max(1, rh - 1));
      // Every C is named on its key, dark on light.
      if (k % 12 === 0 && rh >= 7) {
        g.fillStyle = c.bg;
        g.fillText(keyName(k), 5, y + rh / 2 + 0.5);
      }
    }
    if (notes.length === 0) {
      g.fillStyle = c.text2;
      g.font = "11.5px Manrope, system-ui, sans-serif";
      g.fillText("No notes yet: Import MIDI, at the left, fills this lane from a MIDI file.", KEYS_W + 10, h / 2);
    }
  }, [p, v.t0, v.pps, row.open, notes]);
  return (
    <div data-testid={`melody-lane-body-${row.melody ?? "none"}`} role={row.open ? "img" : undefined} aria-label={row.open ? `${row.name}: ${notes.length ? `${notes.length} notes from ${keyName(Math.min(...notes.map((n) => n.key)))} to ${keyName(Math.max(...notes.map((n) => n.key)))}` : "no notes yet"}` : undefined} style={{ position: "absolute", inset: 0 }}>
      <canvas ref={ref} aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", display: "block", pointerEvents: "none" }} />
    </div>
  );
}
