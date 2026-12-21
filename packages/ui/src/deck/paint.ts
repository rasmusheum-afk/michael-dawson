// The Deck's canvas painter (draft pp. 16–18). Colours are read from CSS variables on every
// redraw; the canvas is drawn at the device pixel ratio; paint order is fixed.
import { laneName } from "@md/project";
import { posOf } from "../desk/taper.ts";
import { beatTime, clipEnd, effectsOf, fxSourceId, meterSegments, MICRO_FADE_MS, posBeat, resolveTrack, setOf, tempoAt, type Clip, type Module, type Piece, type Project } from "@md/project";
import { peakRange, PEAK_BLOCK } from "@md/audio";
import { bandH, LANE_BAND_H, barLabelEvery, CLIP_INSET, DEFAULT_BPM, gridLines, laneRows, timeLabel, RULER_H, rowH, rowY, topH, xOf, type DeckView } from "./geometry.ts";
import { FADE_MIN_CLIP_PX, type Zone } from "./zones.ts";

export interface Palette {
  readonly bg: string;
  readonly surface1: string;
  readonly lane: string;
  readonly laneSel: string;
  readonly surface2: string;
  readonly line: string;
  readonly text: string;
  readonly text2: string;
  readonly text3: string;
  readonly select: string;
  readonly amber: string;
  readonly purple: string;
  readonly red: string;
  readonly hues: readonly string[];
}

export function readPalette(el: Element): Palette {
  const s = getComputedStyle(el);
  const v = (name: string, fallback: string) => s.getPropertyValue(name).trim() || fallback;
  return {
    bg: v("--md-bg", "#271126"),
    surface1: v("--md-surface-1", "#321D31"),
    lane: v("--md-lane", "#271126"),
    laneSel: v("--md-lane-sel", "#321D31"),
    surface2: v("--md-surface-2", "#3A263A"),
    line: v("--md-line", "#4A3749"),
    text: v("--md-text", "#F5EEF4"),
    text2: v("--md-text-2", "#C3B3C1"),
    text3: v("--md-text-3", "#AE9FAD"),
    select: v("--md-blue", "#77A1FF"),
    amber: v("--md-amber", "#F2B84B"),
    purple: v("--md-purple", "#B39BFF"),
    red: v("--md-red", "#FF7B70"),
    hues: Array.from({ length: 8 }, (_, i) => v(`--md-hue-${i}`, "#77A1FF")),
  };
}

/** Each effect's badge on a processed clip. */
const BADGES: Readonly<Record<Module["kind"], string>> = { eq: "EQ", comp: "CO", reverb: "RV", noise: "NE", rider: "SR", pitch: "PI", bloom: "BL", sat: "SA", chorus: "CH", spectral: "SP", delay: "DL", tape: "TP", polarity: "Ø", reverse: "◂◂", dither: "DI", shaper: "VS", gaincurve: "CG" };

export interface PaintInput {
  readonly project: Project;
  readonly view: DeckView;
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
  /** Peaks per source id (min/max per 64 samples). */
  readonly peaks: ReadonlyMap<string, Float32Array>;
  readonly hover: Zone;
  readonly palette: Palette;
  /** A grid line a dragged edge will land on, drawn dashed with its bar.beat (p. 21). */
  readonly ghost?: number | null;
  /** Selected clips' anchors (timeline samples): a diamond near the bottom edge, hollow when
   *  automatic, filled when set by the user (p. 25). */
  readonly anchors?: ReadonlyMap<string, { readonly at: number; readonly user: boolean }>;
  /** While G is held: the selection drawn dashed where Snap would put it (p. 25). */
  readonly snap?: { readonly ids: readonly string[]; readonly delta: number; readonly line: number } | null;
  /** A refused magic crossfade: the area shaken in red for half a second (p. 29), `u` from 0 to 1
   *  through it; held still under reduced motion. */
  readonly shake?: FlashFrame | null;
  /** Processed clips whose cache is out of date: drawn hatched (the four render states). */
  readonly fxStale?: ReadonlySet<string>;
  /** A new magic crossfade's area: glitter and sparks for 1.5 s (p. 30), `u` from 0 to 1 through
   *  it; under reduced motion only the fading outline. */
  readonly sparkle?: FlashFrame | null;
  /** K's tempo node before it is set (owner's notes, 2026-12-10): the highlighted hit, the grid
   *  position it will hold and its name ("5.3"), drawn as a marker on the ruler with a line
   *  from where that beat is now. */
  readonly nodeGhost?: { readonly hit: number; readonly pos: number; readonly refused: boolean } | null;
  /** The tempo lane's colour, read from its CSS variable with the palette. */
  readonly tempoColour?: string;
  /** Where Space will start when that is not the playhead (the last click, in "from click"
   *  mode): a hollow triangle on the ruler, so the shape tells it from the playhead's. */
  readonly returnAt?: number | null;
  /** The area's start marked with , and waiting for . (mark by ear): a bracket on the ruler. */
  readonly markIn?: number | null;
  /** The stretch playing in a loop (⇧Space, or Play in an effect's window): a band on the ruler. */
  readonly loop?: { readonly from: number; readonly to: number } | null;
  /** A take being recorded (owner's list, 2026-12-20: "live waveform while recording"): its
   *  channel, and the input's peak at each moment heard so far, drawn as it comes in. */
  readonly liveTake?: { readonly track: string; readonly from: number; readonly points: readonly { readonly at: number; readonly peak: number }[] } | null;
}

/** One frame of the sparkle or the shake (Clip Desk artifact): the area, how far through it is,
 *  and whether motion is reduced. */
export interface FlashFrame {
  readonly row: number;
  readonly from: number;
  readonly to: number;
  readonly u: number;
  readonly still: boolean;
}

/** The artifact's seeded xorshift, so every frame draws the same sparks at the same places. */
function sparks(seed: number): () => number {
  let s = Math.imul(seed | 0, 2654435761) >>> 0 || 1;
  const f = () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s >>>= 0;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
  for (let i = 0; i < 12; i++) f();
  return f;
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/** The sparkle after a magic crossfade and the shake after a refused one, as the Clip Desk
 *  artifact draws them: a purple outline fading out with 46 four-pointed sparks (one in three
 *  amber) that flare and die across the area; a red outline that shakes and fades. */
function paintFlashes(g: CanvasRenderingContext2D, p: Project, v: DeckView, c: Palette, d: PaintInput): void {
  const s = d.sparkle;
  if (s && s.row >= 0 && s.row < p.tracks.length) {
    const u = clamp01(s.u);
    const x0 = xOf(p, v, s.from);
    const x1 = xOf(p, v, s.to);
    const y0 = rowY(p, v, s.row);
    const h = rowH(p, v, s.row);
    roundRect(g, x0, y0 + 2, Math.max(2, x1 - x0), h - 5, 6);
    g.strokeStyle = alpha(c.purple, 1 - u);
    g.lineWidth = 2.5;
    g.stroke();
    if (!s.still) {
      const r = sparks(7);
      for (let i = 0; i < 46; i++) {
        const px = x0 + (x1 - x0) * r();
        const py = y0 + 6 + (h - 14) * r();
        const ph = r();
        const life = clamp01(Math.sin(Math.PI * clamp01(u * 1.6 - ph * 0.6)));
        const sz = 2 + 5 * r() * life;
        if (life < 0.02) continue;
        g.fillStyle = alpha(i % 3 ? c.purple : c.amber, life);
        g.beginPath();
        g.moveTo(px, py - sz);
        g.quadraticCurveTo(px, py, px + sz, py);
        g.quadraticCurveTo(px, py, px, py + sz);
        g.quadraticCurveTo(px, py, px - sz, py);
        g.quadraticCurveTo(px, py, px, py - sz);
        g.fill();
      }
    }
  }
  const k = d.shake;
  if (k && k.row >= 0 && k.row < p.tracks.length) {
    const u = clamp01(k.u);
    const dx = k.still ? 0 : Math.sin(u * 34) * 5 * (1 - u);
    const x0 = xOf(p, v, k.from) + dx;
    const x1 = xOf(p, v, k.to) + dx;
    roundRect(g, x0, rowY(p, v, k.row) + 2, Math.max(2, x1 - x0), rowH(p, v, k.row) - 5, 6);
    g.strokeStyle = c.red;
    g.lineWidth = 2.5;
    g.stroke();
    g.fillStyle = alpha(c.red, 0.12 * (1 - u));
    g.fill();
  }
}

/** Set colours, used in turn by each set's place among the project's sets (p. 33). The blue that
 *  marks hovered mates and selections is left out, so a set never wears it. */
export function setColour(p: Project, setId: string, c: Palette): string {
  const colours = c.hues.filter((h) => h.toLowerCase() !== c.select.toLowerCase());
  const i = p.sets.findIndex((s) => s.id === setId);
  return colours[Math.max(0, i) % colours.length]!;
}

export function alpha(hex: string, a: number): string {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? [...h].map((c) => c + c).join("") : h.slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
}

export function paintDeck(g: CanvasRenderingContext2D, d: PaintInput): void {
  const { project: p, view: v, width, height, palette: c } = d;
  g.setTransform(d.dpr, 0, 0, d.dpr, 0, 0);
  g.clearRect(0, 0, width, height);
  const t1 = v.t0 + (width / v.pps) * p.rate;

  // Row backgrounds.
  for (let i = 0; i < p.tracks.length; i++) {
    const y = rowY(p, v, i);
    const h = rowH(p, v, i);
    g.fillStyle = p.tracks[i]!.id === v.selectedTrack ? c.laneSel : c.lane;
    g.fillRect(0, y, width, h);
    g.fillStyle = c.line;
    g.fillRect(0, y + h - 1, width, 1);
  }
  const rowsBottom = rowY(p, v, p.tracks.length);
  paintBands(g, d);

  // Grid lines, from the ruler down through the channels; the lanes above the channels show only
  // the bar lines, faintly, so their own curves and blocks read first.
  const top = topH(p, v);
  const lines = gridLines(p, v.pps, v.t0, t1);
  for (const l of lines) {
    const x = Math.round(xOf(p, v, l.t)) + 0.5;
    g.fillStyle = alpha(c.text, l.kind === "bar" ? 0.3 : l.kind === "beat" ? 0.12 : 0.07);
    g.fillRect(x, top, 1, Math.max(rowsBottom, height) - top);
  }

  // The ruler, and the ground of the lanes above the channels (owner's notes, 2026-12-10).
  g.fillStyle = c.bg;
  g.fillRect(0, 0, width, top);
  for (const l of lines) {
    if (l.kind !== "bar") continue;
    g.fillStyle = alpha(c.text, 0.1);
    g.fillRect(Math.round(xOf(p, v, l.t)), RULER_H, 1, top - RULER_H);
  }
  g.fillStyle = c.line;
  g.fillRect(0, RULER_H - 1, width, 1);
  for (const r of laneRows(p, v)) {
    g.fillStyle = r.open ? c.line : alpha(c.line, 0.6);
    g.fillRect(0, r.y + r.h - 1, width, 1);
  }
  g.font = "11px ui-monospace, 'DM Mono', monospace";
  g.textBaseline = "middle";
  // Labels never overlap: a bar number is written every 1, 2, 4, 8… bars, whichever leaves room
  // for the widest number in view, and beat labels only where a beat is wide enough (R's notes).
  const lastBar = lines.length ? lines[lines.length - 1]!.bar : 1;
  g.font = "bold 11px ui-monospace, 'DM Mono', monospace";
  const barText = g.measureText(String(lastBar)).width + 10;
  g.font = "11px ui-monospace, 'DM Mono', monospace";
  // The narrowest beat in view decides whether beat labels fit (the grid may follow the music),
  // and the shortest bar of any time signature how often bars are numbered.
  const beatPx = (60 / Math.max(DEFAULT_BPM, ...lines.filter((l) => l.kind !== "sub").map((l) => tempoAt(p, l.t)))) * v.pps;
  const barPx = beatPx * Math.min(...meterSegments(p).map((m) => m.beats));
  const every = barLabelEvery(barPx, barText);
  const beatText = g.measureText(`${lastBar}.4`).width + 10;
  for (const l of lines) {
    const x = xOf(p, v, l.t);
    if (l.kind === "bar" && (((l.bar - 1) % every) + every) % every !== 0) continue;
    if (l.kind === "bar") {
      g.fillStyle = c.text;
      g.font = "bold 11px ui-monospace, 'DM Mono', monospace";
      // Bars before bar 1 (the pre-roll) read 0, −1, −2…, dimmer.
      if (l.bar < 1) g.fillStyle = c.text3;
      g.fillText(l.bar < 0 ? `−${-l.bar}` : String(l.bar), x + 3, RULER_H / 2);
      g.font = "11px ui-monospace, 'DM Mono', monospace";
    } else if (l.kind === "beat" && beatPx >= beatText) {
      g.fillStyle = c.text3;
      g.fillText(`${l.bar < 0 ? `−${-l.bar}` : l.bar}.${l.beat}`, x + 3, RULER_H / 2);
    }
  }

  // Pointing at a member of a set outlines its mates in blue (p. 33).
  const hoverClip = "clip" in d.hover && typeof d.hover.clip === "string" ? d.hover.clip : null;
  const hoverSet = hoverClip && v.tier > 1 ? setOf(p, hoverClip, v.tier) : null;
  const mates = new Set(hoverSet ? hoverSet.ids.filter((x) => x !== hoverClip) : []);

  // Below the lanes only: channels scrolled up pass under the ruler and the lanes.
  g.save();
  g.beginPath();
  g.rect(0, top, width, Math.max(0, height - top));
  g.clip();
  // Clips, in paint order (placed last on top).
  // Fades are drawn at every zoom (owner's list, 2026-12-20: "Fades not working?"): a fade too
  // short to see at this zoom is still drawn as a line at the edge once it is 3 px wide.
  const fadeVisible = true;
  const micro = (MICRO_FADE_MS / 1000) * p.rate;
  const minFadePx = 3;
  p.tracks.forEach((track, i) => {
    const y = rowY(p, v, i);
    const h = rowH(p, v, i);
    const trackHue = c.hues[track.hue % c.hues.length]!;
    const dim = (p.tracks.some((t) => t.solo) ? !track.solo : track.mute) ? 0.4 : 1;
    // Takes put into the channel are drawn over its clips, like clips (p. 18).
    const drawn: [Clip, boolean][] = [...track.clips.map((x): [Clip, boolean] => [x, false]), ...track.takes.map((x): [Clip, boolean] => [x, true])];
    // How each clip plays (its fades and crossfades): the waveform is drawn at that level, so a
    // fade is seen in the audio, not only as a line over it.
    const pieces = resolveTrack(track, p.rate);
    for (const [clip, isTake] of drawn) {
      // A magic crossfade is drawn in purple and carries a ✦ (p. 39).
      const hue = clip.magic ? c.purple : trackHue;
      const x0 = xOf(p, v, clip.start);
      const x1 = xOf(p, v, clipEnd(clip));
      if (x1 < 0 || x0 > width) continue;
      const cy = y + CLIP_INSET;
      const ch = h - CLIP_INSET * 2;
      g.globalAlpha = dim;
      roundRect(g, x0, cy, x1 - x0, ch, 5);
      if (isTake) {
        // A take hides what it covers: the lane's ground, then a 28% channel-colour fill.
        g.fillStyle = c.bg;
        g.fill();
        g.fillStyle = alpha(hue, 0.28);
      } else g.fillStyle = alpha(hue, 0.15);
      g.fill();
      // Waveform: one min/max column per pixel, from the source's peaks, scaled by clip gain. A
      // processed clip shows its processed audio, which starts at the clip's start and already
      // carries its gain (owner's notes, 2026-12-09: FX render into the channel view).
      const fxPeaks = effectsOf(p, clip).length > 0 ? d.peaks.get(fxSourceId(clip.id)) : undefined;
      const peaks = fxPeaks ?? d.peaks.get(clip.source);
      const into = fxPeaks ? 0 : clip.sourceStart;
      const scale = fxPeaks ? 1 : clip.gain;
      // A processed clip's audio already holds its fades.
      const mine = fxPeaks ? [] : pieces.filter((x) => x.clip === clip.id);
      if (peaks) {
        const mid = cy + ch / 2;
        const half = ch / 2 - 8;
        g.fillStyle = alpha(hue, 0.9);
        const from = Math.max(0, Math.floor(x0));
        const to = Math.min(width, Math.ceil(x1));
        for (let x = from; x < to; x++) {
          const ta = v.t0 + (x / v.pps) * p.rate - clip.start + into;
          const tb = ta + p.rate / v.pps;
          const [lo, hi] = peakRange(peaks, Math.floor(ta / PEAK_BLOCK), Math.max(Math.floor(ta / PEAK_BLOCK) + 1, Math.ceil(tb / PEAK_BLOCK)));
          const env = mine.length ? envelopeAt(mine, v.t0 + ((x + 0.5) / v.pps) * p.rate) : 1;
          const top = mid - Math.min(1, hi * scale * env) * half;
          const bottom = mid - Math.max(-1, lo * scale * env) * half;
          g.fillRect(x, top, 1, Math.max(1, bottom - top));
        }
      }
      // Fades, from 36 pps; fades of 12.1 ms or less are heard but never drawn.
      if (fadeVisible) {
        g.fillStyle = alpha(c.bg, 0.7);
        g.strokeStyle = c.text;
        g.lineWidth = 1;
        // A fade pulled inwards starts after (or ends before) the clip's edge: the silence is
        // shaded and the ramp is drawn where it sounds (p. 39).
        const fi = clip.fadeIn ?? 0;
        const sx = xOf(p, v, clip.start + clip.fadeInOffset);
        if (sx > x0) g.fillRect(x0, cy, sx - x0, ch);
        if (fi > micro && (fi / p.rate) * v.pps >= minFadePx) {
          const fx = xOf(p, v, clip.start + clip.fadeInOffset + fi);
          g.beginPath();
          g.moveTo(sx, cy);
          g.lineTo(fx, cy);
          g.lineTo(sx, cy + ch);
          g.closePath();
          g.fill();
          g.beginPath();
          g.moveTo(sx, cy + ch);
          g.lineTo(fx, cy);
          g.stroke();
        }
        const fo = clip.fadeOut ?? 0;
        const ex = xOf(p, v, clipEnd(clip) - clip.fadeOutOffset);
        if (ex < x1) g.fillRect(ex, cy, x1 - ex, ch);
        if (fo > micro && (fo / p.rate) * v.pps >= minFadePx) {
          const fx = xOf(p, v, clipEnd(clip) - clip.fadeOutOffset - fo);
          g.beginPath();
          g.moveTo(ex, cy);
          g.lineTo(fx, cy);
          g.lineTo(ex, cy + ch);
          g.closePath();
          g.fill();
          g.beginPath();
          g.moveTo(fx, cy);
          g.lineTo(ex, cy + ch);
          g.stroke();
        }
      }
      roundRect(g, x0, cy, x1 - x0, ch, 5);
      if (isTake) {
        // The paler overlay that tells a take from a clip, besides its outline and chip.
        g.fillStyle = alpha(c.text, 0.06);
        g.fill();
      }
      const selected = v.selectedClips.includes(clip.id);
      // Fade handles (owner's list, 2026-12-19: "no manual fading options"): on the clip under
      // the pointer and on selected clips, a square at each fade's inner end in the fade band, and
      // one at an outer end pulled inwards. With no fade the square sits just inside the edge.
      if (fadeVisible && !clip.magic && (selected || hoverClip === clip.id) && x1 - x0 >= FADE_MIN_CLIP_PX) {
        const sq = (x: number, solid: boolean) => {
          g.fillStyle = solid ? c.text : alpha(c.bg, 0.85);
          g.strokeStyle = c.text;
          g.lineWidth = 1.2;
          g.fillRect(x - 4, cy + 3, 8, 8);
          g.strokeRect(x - 4, cy + 3, 8, 8);
        };
        const fi = clip.fadeIn ?? 0;
        const fo = clip.fadeOut ?? 0;
        const inX = fi > 0 || clip.fadeInOffset > 0 ? xOf(p, v, clip.start + clip.fadeInOffset + fi) : x0 + 12;
        const outX = fo > 0 || clip.fadeOutOffset > 0 ? xOf(p, v, clipEnd(clip) - clip.fadeOutOffset - fo) : x1 - 12;
        sq(Math.max(x0 + 6, inX), fi > micro);
        sq(Math.min(x1 - 6, outX), fo > micro);
        if (clip.fadeInOffset > 0) sq(xOf(p, v, clip.start + clip.fadeInOffset), false);
        if (clip.fadeOutOffset > 0) sq(xOf(p, v, clipEnd(clip) - clip.fadeOutOffset), false);
      }
      g.strokeStyle = selected ? c.text : isTake ? hue : alpha(hue, 0.6);
      g.lineWidth = selected ? 2.2 : isTake ? 1.6 : 1;
      g.stroke();
      // Sets in a tier above 1 (p. 33): members wear their set's colour, the rest are veiled.
      if (v.tier > 1 && !isTake) {
        const set = setOf(p, clip.id, v.tier);
        if (set) {
          const col = setColour(p, set.id, c);
          roundRect(g, x0, cy, x1 - x0, ch, 5);
          g.strokeStyle = mates.has(clip.id) ? c.select : col;
          g.lineWidth = 1.8;
          g.stroke();
          g.fillStyle = col;
          g.fillRect(x0 + 2, cy, Math.max(0, x1 - x0 - 4), 4);
          if (selected) {
            // The selection stays visible over the set's colour.
            roundRect(g, x0 - 2, cy - 2, x1 - x0 + 4, ch + 4, 6);
            g.strokeStyle = c.text;
            g.lineWidth = 2.2;
            g.stroke();
          }
          // The first member on each channel carries the set's name.
          const first = track.clips.filter((x) => set.ids.includes(x.id)).sort((a, b) => a.start - b.start)[0];
          if (first?.id === clip.id && x1 - x0 > 30) {
            g.font = "bold 10px system-ui, sans-serif";
            const tw = Math.min(g.measureText(set.name).width + 10, x1 - x0 - 8);
            roundRect(g, x1 - tw - 4, cy + 6, tw, 14, 7);
            g.fillStyle = col;
            g.fill();
            g.fillStyle = c.bg;
            g.textBaseline = "middle";
            g.fillText(set.name, x1 - tw + 1, cy + 13, tw - 10);
          }
        } else {
          roundRect(g, x0, cy, x1 - x0, ch, 5);
          g.fillStyle = alpha(c.surface1, 0.5);
          g.fill();
        }
      }
      // Label (a chip on a take) and gain pill.
      if (x1 - x0 > 46) {
        g.font = "bold 10.5px system-ui, sans-serif";
        g.textBaseline = "top";
        if (isTake) {
          const tw = Math.min(g.measureText(clip.name).width + 10, x1 - x0 - 8);
          roundRect(g, x0 + 4, cy + 2, tw, 15, 7);
          g.fillStyle = alpha(hue, 0.85);
          g.fill();
          g.fillStyle = c.bg;
        } else g.fillStyle = clip.magic ? c.purple : c.text;
        // The fade-in square sits just inside the start on the clip under the pointer: the name
        // moves past it rather than under it.
        const sqAtStart = !clip.magic && (v.selectedClips.includes(clip.id) || hoverClip === clip.id) && !(clip.fadeIn ?? 0) && clip.fadeInOffset === 0 && x1 - x0 >= FADE_MIN_CLIP_PX;
        const lx = x0 + 6 + (isTake ? 3 : 0) + (sqAtStart ? 12 : 0);
        g.fillText(clip.magic ? `✦ ${clip.name}` : clip.name, lx, cy + 4, x1 - lx - 6);
      } else if (clip.magic && x1 - x0 > 10) {
        g.font = "bold 10.5px system-ui, sans-serif";
        g.textBaseline = "top";
        g.fillStyle = c.purple;
        g.fillText("✦", (x0 + x1) / 2 - 4, cy + 4);
      }
      // A processed clip carries small module badges, and hatching while its cache is out of date.
      const fx = effectsOf(p, clip);
      if (fx.length && x1 - x0 > 24) {
        g.font = "bold 9px system-ui, sans-serif";
        g.textBaseline = "middle";
        let bx = x1 - 6;
        for (const m of [...fx].reverse()) {
          const t = BADGES[m.kind];
          const w = g.measureText(t).width + 8;
          if (bx - w < x0 + 4) break;
          bx -= w;
          roundRect(g, bx, cy + ch - 16, w, 12, 6);
          g.fillStyle = alpha(c.bg, 0.85);
          g.fill();
          g.fillStyle = c.text2;
          g.fillText(t, bx + 4, cy + ch - 10);
          bx -= 3;
        }
        if (d.fxStale?.has(clip.id)) {
          g.save();
          roundRect(g, x0, cy, x1 - x0, ch, 5);
          g.clip();
          g.strokeStyle = alpha(c.text, 0.18);
          g.lineWidth = 1;
          for (let hx = x0 - ch; hx < x1; hx += 8) {
            g.beginPath();
            g.moveTo(hx, cy + ch);
            g.lineTo(hx + ch, cy);
            g.stroke();
          }
          g.restore();
        }
      }
      const hovered = (d.hover.kind === "grab" || d.hover.kind === "select" || d.hover.kind === "gain") && "clip" in d.hover && d.hover.clip === clip.id;
      if (!clip.magic && x1 - x0 >= 100 && (selected || hovered || clip.gain !== 1)) {
        const db = 20 * Math.log10(clip.gain);
        const text = clip.gain === 1 ? "gain" : `${db > 0 ? "+" : ""}${db.toFixed(1)} dB`;
        g.font = "10px ui-monospace, monospace";
        const tw = g.measureText(text).width + 10;
        roundRect(g, x0 + 8, cy + ch - 18, tw, 14, 7);
        g.fillStyle = alpha(c.bg, 0.8);
        g.fill();
        g.fillStyle = c.text2;
        g.textBaseline = "middle";
        g.fillText(text, x0 + 13, cy + ch - 11);
      }
      g.globalAlpha = 1;
    }
    // Crossfades (owner's list, 2026-12-20: "Crossfades unclear"): where two clips overlap, the
    // overlap is tinted and both curves are drawn across it, the earlier clip fading out and the
    // later one fading in, with the crossfade's length when there is room for it.
    const cy = y + CLIP_INSET;
    const ch = h - CLIP_INSET * 2;
    for (const xf of crossfadesOf(pieces, Math.round(0.001 * p.rate))) {
      const xa = xOf(p, v, xf.from);
      const xb = xOf(p, v, xf.to);
      if (xb < 0 || xa > width || xb - xa < 2) continue;
      g.fillStyle = alpha(c.amber, 0.12);
      g.fillRect(xa, cy, xb - xa, ch);
      g.strokeStyle = c.amber;
      g.lineWidth = 1.4;
      const steps = Math.max(2, Math.min(48, Math.ceil(xb - xa)));
      for (const rising of [false, true]) {
        g.beginPath();
        for (let k = 0; k <= steps; k++) {
          const u = k / steps;
          const cos = 0.5 - 0.5 * Math.cos(Math.PI * (rising ? u : 1 - u));
          const level = rising && xf.root ? Math.sqrt(cos) : cos;
          const px = xa + u * (xb - xa);
          const py = cy + ch - level * ch;
          if (k === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        }
        g.stroke();
      }
      g.strokeStyle = alpha(c.amber, 0.7);
      g.lineWidth = 1;
      g.strokeRect(xa + 0.5, cy + 0.5, xb - xa - 1, ch - 1);
      const ms = ((xf.to - xf.from) / p.rate) * 1000;
      const label = `✕ ${ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`}`;
      g.font = "bold 9.5px ui-monospace, monospace";
      const tw = g.measureText(label).width + 8;
      if (xb - xa >= tw + 4 || xb - xa >= 24) {
        const lx = Math.max(xa + 2, (xa + xb) / 2 - tw / 2);
        // In the middle of the join, clear of the clip's name at the top and its gain tag below.
        const ly = Math.round(cy + ch / 2 - 6.5);
        roundRect(g, lx, ly, tw, 13, 6);
        g.fillStyle = alpha(c.bg, 0.9);
        g.fill();
        g.fillStyle = c.amber;
        g.textBaseline = "middle";
        g.fillText(label, lx + 4, ly + 6.5);
      }
    }
  });

  // Zone tint under the pointer.
  const z = d.hover;
  if (z.kind === "trim" || z.kind === "fade" || z.kind === "grab" || z.kind === "slip" || (z.kind === "select" && z.clip)) {
    const hit = p.tracks.flatMap((t, i) => [...t.clips, ...t.takes].map((cl) => ({ cl, i }))).find((x) => x.cl.id === ("clip" in z ? z.clip : null));
    if (hit) {
      const x0 = xOf(p, v, hit.cl.start);
      const x1 = xOf(p, v, clipEnd(hit.cl));
      const y = rowY(p, v, hit.i) + CLIP_INSET;
      const h = rowH(p, v, hit.i) - CLIP_INSET * 2;
      g.fillStyle = alpha(c.select, 0.1);
      if (z.kind === "trim") g.fillRect(z.side === "start" ? x0 : x1 - 3, y, 3, h);
      else if (z.kind === "fade") {
        // Tint the part a drag would hold: the outer end, the inner end or the whole ramp.
        const cl = hit.cl;
        const len = (z.side === "in" ? cl.fadeIn : cl.fadeOut) ?? 0;
        const outer = z.side === "in" ? xOf(p, v, cl.start + cl.fadeInOffset) : xOf(p, v, clipEnd(cl) - cl.fadeOutOffset);
        const inner = z.side === "in" ? xOf(p, v, cl.start + cl.fadeInOffset + len) : xOf(p, v, clipEnd(cl) - cl.fadeOutOffset - len);
        if (z.part === "body") g.fillRect(Math.min(outer, inner), y, Math.abs(inner - outer), 22);
        else {
          const at = z.part === "outer" ? outer : inner;
          g.fillRect(at - 3, y, 6, 22);
        }
      }
      else if (z.kind === "grab" || z.kind === "slip") g.fillRect(x0, y + h / 2, x1 - x0, h / 2);
      else g.fillRect(x0, y, x1 - x0, h / 2);
    }
  }

  // The highlighted area.
  if (v.area) {
    const a = v.area;
    const x0 = xOf(p, v, a.from);
    const x1 = xOf(p, v, a.to);
    const y0 = rowY(p, v, a.first);
    const y1 = rowY(p, v, a.last + 1);
    g.fillStyle = alpha(c.select, 0.14);
    g.fillRect(x0, y0, x1 - x0, y1 - y0);
    g.strokeStyle = c.select;
    g.lineWidth = 1.5;
    g.strokeRect(x0, y0, x1 - x0, y1 - y0);
    g.fillStyle = alpha(c.select, 0.3);
    g.fillRect(x0, 0, x1 - x0, RULER_H);
  }

  // Anchors of the selected clips.
  if (d.anchors) {
    p.tracks.forEach((track, i) => {
      for (const clip of track.clips) {
        const an = d.anchors!.get(clip.id);
        if (!an) continue;
        const x = xOf(p, v, an.at);
        const y = rowY(p, v, i) + rowH(p, v, i) - CLIP_INSET - 9;
        g.beginPath();
        g.moveTo(x, y - 5);
        g.lineTo(x + 5, y);
        g.lineTo(x, y + 5);
        g.lineTo(x - 5, y);
        g.closePath();
        g.fillStyle = c.bg;
        g.fill();
        if (an.user) {
          g.fillStyle = c.text;
          g.fill();
        }
        g.strokeStyle = c.text;
        g.lineWidth = 1.4;
        g.stroke();
      }
    });
  }

  // Snap's preview: each clip dashed where it would land, labelled with the move in ms.
  if (d.snap) {
    g.setLineDash([5, 4]);
    g.strokeStyle = c.select;
    g.lineWidth = 1.5;
    g.font = "10.5px ui-monospace, 'DM Mono', monospace";
    p.tracks.forEach((track, i) => {
      for (const clip of track.clips) {
        if (!d.snap!.ids.includes(clip.id)) continue;
        const x0 = xOf(p, v, clip.start + d.snap!.delta);
        const x1 = xOf(p, v, clipEnd(clip) + d.snap!.delta);
        const y = rowY(p, v, i) + CLIP_INSET;
        const h = rowH(p, v, i) - CLIP_INSET * 2;
        g.strokeRect(x0, y, x1 - x0, h);
        const msMove = Math.round((d.snap!.delta / p.rate) * 1000);
        g.fillStyle = c.select;
        g.textBaseline = "bottom";
        g.fillText(`${msMove >= 0 ? "+" : "−"}${Math.abs(msMove)} ms`, x0 + 4, y + h - 3);
      }
    });
    g.setLineDash([]);
  }

  // The ghost line of a snapping edge, or of the line Snap's hit lands on.
  const ghostLine = d.snap ? d.snap.line : d.ghost;
  if (ghostLine !== null && ghostLine !== undefined) {
    const gx = Math.round(xOf(p, v, ghostLine)) + 0.5;
    g.strokeStyle = c.select;
    g.setLineDash([4, 4]);
    g.beginPath();
    g.moveTo(gx, RULER_H);
    g.lineTo(gx, Math.max(rowsBottom, height));
    g.stroke();
    g.setLineDash([]);
    const label = timeLabel(p, ghostLine).split(" · ")[0]!;
    g.font = "11px ui-monospace, 'DM Mono', monospace";
    const w = g.measureText(label).width + 8;
    g.fillStyle = c.select;
    g.fillRect(gx + 2, RULER_H + 2, w, 16);
    g.fillStyle = c.bg;
    g.fillText(label, gx + 6, RULER_H + 10);
  }

  // The crossfade zone under the pointer (Clip Desk demo): the seam's bottom, tinted.
  if (d.hover.kind === "xfade") {
    const h = d.hover;
    const t = p.tracks[h.row];
    const l = t?.clips.find((x) => x.id === h.left);
    const r = t?.clips.find((x) => x.id === h.right);
    if (l && r) {
      const lx = xOf(p, v, Math.min(r.start, l.start + l.length)) - 9;
      const rx = xOf(p, v, Math.max(r.start, l.start + l.length)) + 9;
      const yb = rowY(p, v, h.row) + rowH(p, v, h.row) - 3;
      g.save();
      g.globalAlpha = 0.28;
      g.fillStyle = c.select;
      roundRect(g, lx, yb - 26, rx - lx, 26, 4);
      g.fill();
      g.restore();
    }
  }

  // Over everything but the playhead: a refused magic crossfade shakes its area in red (the words
  // are in the toast); a new one glitters and sparks in purple and amber.
  paintFlashes(g, p, v, c, d);

  g.restore();
  // K's marker (owner's notes, 2026-12-10): which beat, in which bar, the grid will stretch onto
  // the highlighted hit. A dashed line marks the hit; a thin line and an arrow show where that
  // beat is now. Red while it cannot be set. The flag that names the beat is the Deck's (KFlag),
  // above the ruler's grid bar.
  const ng = d.nodeGhost;
  if (ng) {
    const col = ng.refused ? c.red : (d.tempoColour ?? c.amber);
    const hx = Math.round(xOf(p, v, ng.hit)) + 0.5;
    const bx = Math.round(xOf(p, v, beatTime(p, posBeat(p, ng.pos)))) + 0.5;
    const bottom = Math.max(rowsBottom, height);
    g.strokeStyle = alpha(col, 0.55);
    g.lineWidth = 1;
    g.setLineDash([2, 3]);
    g.beginPath();
    g.moveTo(bx, RULER_H);
    g.lineTo(bx, bottom);
    g.stroke();
    g.strokeStyle = col;
    g.lineWidth = 1.5;
    g.setLineDash([5, 4]);
    g.beginPath();
    g.moveTo(hx, RULER_H);
    g.lineTo(hx, bottom);
    g.stroke();
    g.setLineDash([]);
    if (Math.abs(hx - bx) > 6) {
      const y = RULER_H - 4;
      const dir = hx > bx ? 1 : -1;
      g.beginPath();
      g.moveTo(bx, y);
      g.lineTo(hx - dir * 4, y);
      g.stroke();
      g.beginPath();
      g.moveTo(hx, y);
      g.lineTo(hx - dir * 5, y - 3);
      g.lineTo(hx - dir * 5, y + 3);
      g.closePath();
      g.fillStyle = col;
      g.fill();
    }
  }

  // The return point: hollow, under the playhead's filled triangle.
  if (d.returnAt !== null && d.returnAt !== undefined) {
    const rx = Math.round(xOf(p, v, d.returnAt)) + 0.5;
    if (rx >= -6 && rx <= width + 6) {
      g.strokeStyle = c.text2;
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(rx - 5, 1);
      g.lineTo(rx + 5, 1);
      g.lineTo(rx, 9);
      g.closePath();
      g.stroke();
    }
  }
  // A start marked by ear: an opening bracket across the ruler.
  if (d.markIn !== null && d.markIn !== undefined) {
    const mx = Math.round(xOf(p, v, d.markIn)) + 0.5;
    if (mx >= 0 && mx <= width) {
      g.strokeStyle = c.select;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(mx + 5, 2);
      g.lineTo(mx, 2);
      g.lineTo(mx, RULER_H - 2);
      g.lineTo(mx + 5, RULER_H - 2);
      g.stroke();
    }
  }

  // A loop: a band across the foot of the ruler between its ends, with a tick at each end.
  if (d.loop) {
    const la = xOf(p, v, d.loop.from);
    const lb = xOf(p, v, d.loop.to);
    if (lb >= 0 && la <= width) {
      g.fillStyle = alpha(c.hues[3] ?? c.select, 0.35);
      g.fillRect(la, RULER_H - 7, lb - la, 6);
      g.fillStyle = c.text;
      g.fillRect(la, RULER_H - 9, 2, 8);
      g.fillRect(lb - 2, RULER_H - 9, 2, 8);
    }
  }

  // The take being recorded: a red clip growing from where capture began to the playhead, with
  // the input's peaks as they arrive, and its label.
  if (d.liveTake) {
    const row = p.tracks.findIndex((t) => t.id === d.liveTake!.track);
    if (row >= 0) {
      const y = rowY(p, v, row) + CLIP_INSET;
      const h = rowH(p, v, row) - 2 * CLIP_INSET;
      const x0 = xOf(p, v, d.liveTake.from);
      const x1 = Math.max(x0 + 2, xOf(p, v, Math.max(d.liveTake.from, v.playhead)));
      if (x1 >= 0 && x0 <= width) {
        g.fillStyle = alpha(c.red, 0.18);
        roundRect(g, x0, y, x1 - x0, h, 6);
        g.fill();
        g.strokeStyle = c.red;
        g.lineWidth = 1.5;
        g.stroke();
        const mid = y + h / 2;
        g.fillStyle = c.red;
        let last = -Infinity;
        for (const q of d.liveTake.points) {
          const x = xOf(p, v, q.at);
          if (x < x0 || x > x1 || x - last < 1) continue;
          last = x;
          const a = Math.max(1, Math.min(1, q.peak) * (h / 2 - 3));
          g.fillRect(x, mid - a, 1.2, 2 * a);
        }
        g.fillStyle = c.text;
        g.font = `600 11px ${"system-ui"}`;
        g.fillText("● Recording", x0 + 6, y + 13);
      }
    }
  }

  // Playhead.
  const px = Math.round(xOf(p, v, v.playhead)) + 0.5;
  if (px >= 0 && px <= width) {
    g.fillStyle = c.text;
    g.fillRect(px - 0.75, RULER_H, 1.5, Math.max(rowsBottom, height) - RULER_H);
    g.beginPath();
    g.moveTo(px - 5, 0);
    g.lineTo(px + 5, 0);
    g.lineTo(px, 8);
    g.closePath();
    g.fill();
  }
}

/** The lanes shown beneath a channel (p. 79): each active pass drawn on its own band, fader and
 *  send lanes on the fader's taper, a pan lane from left (bottom) to right (top). Editing is in
 *  the Automation room. */
function paintBands(g: CanvasRenderingContext2D, d: PaintInput): void {
  const { project: p, view: v, width, palette: c } = d;
  for (let i = 0; i < p.tracks.length; i++) {
    const bh = bandH(p, v, i);
    if (!bh) continue;
    const t = p.tracks[i]!;
    const top = rowY(p, v, i) + rowH(p, v, i);
    g.fillStyle = c.bg;
    g.fillRect(0, top, width, bh);
    g.font = "10px ui-monospace, 'DM Mono', monospace";
    g.textBaseline = "top";
    if (t.lanes.length === 0) {
      g.fillStyle = c.text3;
      g.fillText(`${t.name}: no lanes yet. Hold A and click a control to give it one.`, 8, top + 10);
    }
    t.lanes.forEach((lane, k) => {
      const y0 = top + k * LANE_BAND_H;
      const pos = (x: number) => (lane.target === "pan" ? (x + 1) / 2 : posOf(x));
      const y = (x: number) => y0 + 4 + (1 - pos(x)) * (LANE_BAND_H - 8);
      g.fillStyle = c.line;
      g.fillRect(0, y0 + LANE_BAND_H - 1, width, 1);
      const pts = lane.active >= 0 ? (lane.passes[lane.active] ?? []) : [];
      g.strokeStyle = c.hues[t.hue % c.hues.length] ?? c.select;
      g.lineWidth = 1.5;
      if (pts.length) {
        g.beginPath();
        g.moveTo(0, y(pts[0]!.db));
        for (const q of pts) g.lineTo(xOf(p, v, q.at), y(q.db));
        g.lineTo(width, y(pts[pts.length - 1]!.db));
        g.stroke();
        g.fillStyle = g.strokeStyle;
        for (const q of pts) {
          const x = xOf(p, v, q.at);
          if (x < -4 || x > width + 4) continue;
          g.fillRect(x - 2, y(q.db) - 2, 4, 4);
        }
      }
      g.fillStyle = c.text2;
      g.fillText(`${laneName(p, lane)}${pts.length ? "" : " · no points"}`, 8, y0 + 3);
    });
  }
}

/** A piece's level at timeline sample `t` from its fades: 0 outside it, the raised cosine (or its
 *  square root for a crossfade's fade-in) inside its ramps, 1 between them. */
function pieceLevel(x: Piece, t: number): number {
  if (t < x.start || t >= x.start + x.length) return 0;
  const u = t - x.start;
  let g = 1;
  if (x.fadeIn > 0 && u < x.fadeIn) {
    const c = 0.5 - 0.5 * Math.cos((Math.PI * u) / x.fadeIn);
    g = x.fadeInShape === "root" ? Math.sqrt(c) : c;
  }
  const w = x.start + x.length - t;
  if (x.fadeOut > 0 && w < x.fadeOut) g *= 0.5 - 0.5 * Math.cos((Math.PI * w) / x.fadeOut);
  return g;
}

/** How loud a clip's pieces play at timeline sample `t` (display only: the waveform's height). */
export function envelopeAt(pieces: readonly Piece[], t: number): number {
  let g = 0;
  for (const x of pieces) g = Math.max(g, pieceLevel(x, t));
  return g;
}

/** The crossfades on a channel: where a piece of one clip fades in over a piece of another that
 *  fades out across the same samples, longer than `min` samples. */
export function crossfadesOf(pieces: readonly Piece[], min: number): { from: number; to: number; root: boolean }[] {
  const out: { from: number; to: number; root: boolean }[] = [];
  const sorted = [...pieces].sort((a, b) => a.start - b.start);
  for (let i = 0; i < sorted.length; i++) {
    const b = sorted[i]!;
    for (let j = 0; j < i; j++) {
      const a = sorted[j]!;
      if (a.clip === b.clip) continue;
      const aEnd = a.start + a.length;
      const to = Math.min(aEnd, b.start + b.length);
      if (to - b.start <= min || b.start <= a.start) continue;
      // Only a true crossfade: the later piece's fade-in and the earlier one's fade-out both span the overlap.
      if (b.fadeIn < to - b.start || a.fadeOut < aEnd - b.start) continue;
      out.push({ from: b.start, to, root: b.fadeInShape === "root" });
    }
  }
  return out;
}
