// The EQ window's point panel after the Graph EQ artifact (reference/demos/graph-eq.html): what
// the selected points are, their Type, Frequency, Gain, Width or Slope and Placement, and for a
// dynamic point how it reacts, its Range, its threshold on the band's own level meter with Auto,
// and More (attack, release, ratio, knee, detection, what it listens to). A slider or an arrow
// key previews and becomes one step when the hand rests (350 ms); a typed value is one step.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { EQ_DYN, EQ_DYN_DEFAULT, EQ_MAX_DB, EQ_MAX_HZ, EQ_MIN_HZ, EQ_RANGE_DB, EQ_THRESHOLD, type BandDynamic, type BandKind, type EqBand, type EqPlace } from "@md/project";
import type { EqLevels } from "./Desk.tsx";
import { paintSetup } from "./windows.tsx";
import {
  MODES, NAME, REGIONS, REGION_COLOUR, TYPES, barkLabel, colourOf, dotGain, fmtDb, fmtHz, fmtMs, hasGain, imagesOf, isCut, isPair, isShelf, layerName, meterScale, modeOf,
  octavesOfQ, pairOf, parseHz, parseNum, placeOf, qOfWidth, regionOf, roundHz, signOn, typeName, withMode, type Mode,
} from "./geq.ts";

/** The artifact's hints, one more each time you have done what the last one said. */
export const HINTS: readonly ReactNode[] = [
  <><b>Double-click</b> the graph to add a point.</>,
  <><b>Drag</b> a point to move it, <b>scroll</b> over it to change its width.</>,
  <>Click a point to see its settings. <b>Drag the line itself</b> to pull out a new point.</>,
  <>Press <b>Dynamic</b> on a point to let it react to the sound. Hold <b>B</b> to hear the original, <b>D</b> for what the EQ changes.</>,
];

interface Spec {
  readonly label: string;
  readonly log?: readonly [number, number];
  readonly lin?: readonly [number, number, number];
  fmt(v: number): string;
  parse(s: string): number;
  /** How far apart values are before the field says "mixed". */
  readonly mix: number;
}
const slOf = (d: Spec, v: number) => Math.min(1000, Math.max(0, d.log ? (1000 * Math.log(v / d.log[0])) / Math.log(d.log[1] / d.log[0]) : (1000 * (v - d.lin![0])) / (d.lin![1] - d.lin![0])));
const vOfSl = (d: Spec, s: number) => (d.log ? d.log[0] * (d.log[1] / d.log[0]) ** (s / 1000) : Math.round((d.lin![0] + (s / 1000) * (d.lin![1] - d.lin![0])) / d.lin![2]) * d.lin![2]);
const clampTo = (d: Spec, v: number) => {
  const [a, b] = d.log ?? [d.lin![0], d.lin![1]];
  return Math.min(b, Math.max(a, v));
};

/** One of the artifact's fields: a slider and a typed value, both for the same number. Several
 *  points with different values show "mixed". */
function Field(p: { spec: Spec; values: readonly number[]; title?: string; out?: string | undefined; testid?: string; onSlide(v: number): void; onType(v: number): void; onStep(v: number): void }) {
  const d = p.spec;
  const v = p.values[0] ?? 0;
  const mixed = p.values.some((x) => (d.log ? Math.abs(Math.log(x / v)) : Math.abs(x - v)) > d.mix);
  const [text, setText] = useState<string | null>(null);
  const dropped = useRef(false);
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      e.currentTarget.blur();
      return;
    }
    if (e.key === "Escape") {
      // Back to the value it had and out of the field; the window stays open.
      e.preventDefault();
      e.stopPropagation();
      dropped.current = true;
      setText(null);
      e.currentTarget.blur();
      return;
    }
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    e.stopPropagation();
    const dir = e.key === "ArrowUp" ? 1 : -1;
    // ⌥ is finer (the house's fine-tune; the artifact's ⇧).
    const next = d.log ? v * (d.log[1] / d.log[0]) ** (dir * (e.altKey ? 0.002 : 0.01) * 4) : v + dir * d.lin![2] * (e.altKey ? 1 : 5);
    setText(null);
    p.onStep(clampTo(d, next));
  };
  return (
    <div className="md-geq-fld" title={p.title}>
      <label><span className="md-geq-lt">{d.label}</span>{p.out ? <output className="md-geq-lo">{p.out}</output> : null}</label>
      <div className="md-geq-fr">
        <input type="range" min={0} max={1000} step={1} aria-label={d.label} className={mixed ? "md-geq-mx" : undefined}
          aria-valuetext={mixed ? "mixed" : d.fmt(v)} value={Math.round(slOf(d, v))} onChange={(e) => p.onSlide(vOfSl(d, Number(e.currentTarget.value)))} />
        <input className="md-geq-num" type="text" inputMode="decimal" autoComplete="off" aria-label={`${d.label} value`} data-testid={p.testid}
          value={text ?? (mixed ? "" : d.fmt(v))} placeholder={mixed ? "mixed" : ""}
          onFocus={(e) => { setText(e.currentTarget.value); e.currentTarget.select(); }}
          onChange={(e) => setText(e.currentTarget.value)}
          onBlur={() => {
            if (text !== null && !dropped.current) {
              const x = d.parse(text);
              if (Number.isFinite(x) && text !== (mixed ? "" : d.fmt(v))) p.onType(clampTo(d, x));
            }
            dropped.current = false;
            setText(null);
          }}
          onKeyDown={key} />
      </div>
    </div>
  );
}

const F_FREQ: Spec = { label: "Frequency", log: [EQ_MIN_HZ, EQ_MAX_HZ], fmt: fmtHz, parse: parseHz, mix: 0.004 };
const F_GAIN: Spec = { label: "Gain", lin: [-EQ_MAX_DB, EQ_MAX_DB, 0.1], fmt: (v) => fmtDb(v), parse: parseNum, mix: 0.05 };
const F_WIDTH: Spec = { label: "Width", log: [0.05, 6], fmt: (v) => `${+v.toFixed(2)} oct`, parse: parseNum, mix: 0.01 };
const F_SHELF: Spec = { label: "Slope", lin: [0.3, 2, 0.01], fmt: (v) => v.toFixed(2), parse: parseNum, mix: 0.01 };
const F_RANGE: Spec = { label: "Range", lin: [0.5, EQ_RANGE_DB, 0.5], fmt: (v) => `${+v.toFixed(1)} dB`, parse: parseNum, mix: 0.05 };
const F_ATTACK: Spec = { label: "Attack", log: EQ_DYN.attack, fmt: fmtMs, parse: parseNum, mix: 0.05 };
const F_RELEASE: Spec = { label: "Release", log: EQ_DYN.release, fmt: fmtMs, parse: parseNum, mix: 0.5 };
const F_RATIO: Spec = { label: "Ratio", log: EQ_DYN.ratio, fmt: (v) => `${+v.toFixed(1)} : 1`, parse: parseNum, mix: 0.05 };
const F_KNEE: Spec = { label: "Knee", lin: [EQ_DYN.knee[0], EQ_DYN.knee[1], 0.5], fmt: (v) => `${+v.toFixed(1)} dB`, parse: parseNum, mix: 0.05 };
const F_LISTEN: Spec = { label: "Listen at", log: [20, 20_000], fmt: fmtHz, parse: parseHz, mix: 0.004 };

/** The artifact's dynamics for a point given the older switch: its own settings, the rest the
 *  artifact's defaults (a point is turned to the artifact's dynamics by any setting under More). */
export const full = (d: BandDynamic): BandDynamic => ({ ...d, ratio: d.ratio ?? EQ_DYN_DEFAULT.ratio!, kneeDb: d.kneeDb ?? EQ_DYN_DEFAULT.kneeDb!, attackMs: d.attackMs ?? EQ_DYN_DEFAULT.attackMs!, releaseMs: d.releaseMs ?? EQ_DYN_DEFAULT.releaseMs!, detect: d.detect ?? EQ_DYN_DEFAULT.detect! });

/** Stereo and static are the absence of a place and of dynamics, so files stay small. */
export function tidy(b: EqBand): EqBand {
  const { place, dynamic, slope, ...rest } = b;
  return { ...rest, ...(place && place !== "stereo" ? { place } : {}), ...(dynamic && hasGain(b) ? { dynamic } : {}), ...(slope && isCut(b) ? { slope } : {}) };
}

/** Where More stands in the window's body: from the left, as wide as it fits, above its button
 *  (`bottom`) or below it (`top`), no taller than the room on that side. */
interface MoreAt {
  readonly left: number;
  readonly width: number;
  readonly top?: number;
  readonly bottom?: number;
  readonly maxHeight: number;
}

export interface PanelProps {
  readonly bands: readonly EqBand[];
  readonly sel: readonly number[];
  /** Which dot of a pair the hand is on (0 the first image, 1 the second). */
  readonly dot: 0 | 1;
  readonly view: EqPlace;
  readonly tips: number;
  readonly solo: readonly number[];
  /** The first selected dynamic point's level over the song, and where the playhead is. */
  readonly levels: EqLevels | null;
  readonly playhead: number;
  readonly playing: boolean;
  /** How far each dynamic point has moved now, by point. */
  readonly moved: ReadonlyMap<number, number>;
  soon(next: readonly EqBand[], what: string): void;
  now(next: readonly EqBand[], what: string): void;
  onDynamic(): void;
  onMute(): void;
  onSolo(): void;
  onDelete(): void;
  onAuto(): void;
}

export function EqPanel(p: PanelProps) {
  const sel = p.sel.map((i) => p.bands[i]).filter((b): b is EqBand => !!b);
  const [more, setMore] = useState(false);
  const moreBtn = useRef<HTMLButtonElement>(null);
  const morePop = useRef<HTMLDivElement>(null);
  // More opens by its button, placed on the window's body so the panel's scrolling never cuts it
  // off: above it when there is room (else below), its right edge at the button's and never past
  // the window's edges. It follows the panel as it scrolls, and closes once the button has
  // scrolled out of sight.
  const [moreAt, setMoreAt] = useState<MoreAt | null>(null);
  const placeMore = (): MoreAt | null => {
    const b = moreBtn.current;
    const root = b?.closest<HTMLElement>(".md-geq");
    if (!b || !root) return null;
    const rb = b.getBoundingClientRect();
    const rr = root.getBoundingClientRect();
    const box = b.closest<HTMLElement>(".md-geq-lower > *")?.getBoundingClientRect() ?? rr;
    if (rb.bottom < box.top || rb.top > box.bottom) return null;
    const width = Math.max(200, Math.min(460, rr.width - 16));
    const left = Math.max(8, Math.min(rb.right - rr.left - width, rr.width - width - 8));
    const above = rb.top - rr.top - 8;
    const below = rr.bottom - rb.bottom - 8;
    return above >= 260 || above >= below
      ? { left, width, bottom: rr.bottom - rb.top + 4, maxHeight: Math.max(120, above) }
      : { left, width, top: rb.bottom - rr.top + 4, maxHeight: Math.max(120, below) };
  };
  const openMore = () => {
    const at = placeMore();
    if (!at) return;
    setMoreAt(at);
    setMore(true);
  };
  const anyDyn = sel.some((b) => !!b.dynamic && hasGain(b));
  useEffect(() => {
    if (!anyDyn) setMore(false);
  }, [anyDyn]);
  // More closes when the hand goes anywhere else.
  useEffect(() => {
    if (!more) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (morePop.current?.contains(t) || moreBtn.current?.contains(t)) return;
      setMore(false);
    };
    const scrolled = (e: Event) => {
      if (morePop.current?.contains(e.target as Node)) return;
      const at = placeMore();
      if (at) setMoreAt(at);
      else setMore(false);
    };
    // Esc closes it wherever the focus is, a field's included (the artifact's).
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      e.stopPropagation();
      setMore(false);
      moreBtn.current?.focus();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("scroll", scrolled, true);
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("scroll", scrolled, true);
      document.removeEventListener("keydown", esc, true);
    };
  }, [more]); // eslint-disable-line react-hooks/exhaustive-deps
  // One span, so the hint's words and bold parts keep their spaces in the centred box.
  if (!sel.length) return <p className="md-geq-hint" aria-live="polite" data-guide="eq-panel"><span>{HINTS[Math.min(3, Math.max(0, p.tips))]}</span></p>;

  const one = sel.length === 1 ? sel[0]! : null;
  const idx = p.sel.filter((i) => !!p.bands[i]);
  /** The points a change applies to, changed, as the whole list. */
  const change = (ok: (b: EqBand) => boolean, f: (b: EqBand) => EqBand): EqBand[] => p.bands.map((b, i) => (idx.includes(i) && ok(b) ? tidy(f(b)) : b));
  const hasBell = sel.some((b) => b.kind === "peaking");
  const hasShelf = sel.some(isShelf);
  const allCut = sel.every(isCut);
  const canDyn = sel.some(hasGain);
  const allDyn = sel.filter(hasGain).every((b) => !!b.dynamic);
  const types = new Set(sel.map((b) => b.kind));
  // A pair shows the gain of the image you are looking at: Side and Right are its second image.
  const gSign = (b: EqBand) => {
    const im = imagesOf(b);
    return im && im[1] === p.view ? -1 : im && im[0] === p.view ? 1 : p.dot === 1 && im ? -1 : 1;
  };
  const shownGain = (b: EqBand) => (imagesOf(b) ? dotGain(b, gSign(b) === -1 ? 1 : 0) : b.gainDb);
  const setShownGain = (b: EqBand, v: number): EqBand => {
    const im = imagesOf(b);
    if (!im) return { ...b, gainDb: v };
    const k = gSign(b) === -1 ? 1 : 0;
    return { ...b, gainDb: v * (signOn(b, im[k]) ?? 1) };
  };
  const place = allCut ? (["stereo", "mid", "side", "left", "right"] as const) : (["stereo", "ms", "lr"] as const);
  const placeLabel = (v: string) => (v === "ms" ? "Mid / Side" : v === "lr" ? "Left / Right" : NAME[v as EqPlace]);
  const placed = (v: string) => sel.every((b) => (allCut ? placeOf(b) === v : pairOf(placeOf(b)) === v));
  const setPlace = (v: string) => {
    const next = p.bands.map((b, i) => {
      if (!idx.includes(i)) return b;
      const pl = v === "stereo" ? "stereo" : isCut(b) ? (v === "ms" ? "mid" : v === "lr" ? "left" : (v as EqPlace)) : placeOf(b) === "side" || placeOf(b) === "right" ? (v === "ms" ? "side" : "right") : v === "ms" ? "mid" : "left";
      return tidy({ ...b, place: pl });
    });
    p.now(next, "placement");
  };
  const setType = (k: BandKind) => {
    p.now(p.bands.map((b, i) => {
      if (!idx.includes(i) || b.kind === k) return b;
      const was = isCut(b);
      const nb: EqBand = { ...b, kind: k };
      if (isCut(nb)) return tidy({ ...nb, gainDb: 0, dynamic: null, q: 0.71, slope: b.slope ?? 24 });
      const gain = was ? b.gainDb || 3 : b.gainDb;
      return tidy({ ...nb, gainDb: gain, q: k === "peaking" ? (b.kind === "peaking" ? b.q : qOfWidth(1)) : 0.71 });
    }), "type");
  };
  const dn = sel.filter((b) => !!b.dynamic && hasGain(b));
  const d0 = dn[0]?.dynamic ?? null;
  const dynIdx = idx.filter((i) => !!p.bands[i]!.dynamic && hasGain(p.bands[i]!));
  const setDyn = (f: (d: BandDynamic) => BandDynamic, what: string, soon: boolean) => {
    const next = p.bands.map((b, i) => (dynIdx.includes(i) && b.dynamic ? tidy({ ...b, dynamic: f(b.dynamic) }) : b));
    (soon ? p.soon : p.now)(next, what);
  };
  const modes = new Set(dn.map((b) => modeOf(b.dynamic!)));
  const keys = (Object.keys(MODES) as Mode[]).filter((k) => k !== "dq" || modes.has("dq"));
  const scale = meterScale(p.levels?.levels ?? null);
  const live = (() => {
    const lv = p.levels;
    if (!lv || !lv.levels.length) return null;
    const i = Math.floor((p.playhead - lv.from) / lv.blk);
    return i >= 0 && i < lv.levels.length ? lv.levels[i]! : null;
  })();
  const movedNow = dn.length === 1 ? p.moved.get(dynIdx[0]!) : undefined;
  const nowText = dn.length === 1 && movedNow !== undefined ? `now ${Math.abs(movedNow) < 0.05 ? "0 dB" : fmtDb(movedNow * (isPair(dn[0]!) ? gSign(dn[0]!) : 1))}` : "";
  const title = one ? (
    <>
      <i className={`md-geq-dot${placeOf(one) === "side" || placeOf(one) === "right" ? " md-geq-d" : ""}`} style={{ ["--cc" as string]: `var(${REGION_COLOUR[regionOf(one.freq)]})` }} />
      {typeName(one.kind)}{layerName(one) ? ` · ${layerName(one)}` : ""}
      <span>{REGIONS[regionOf(one.freq)]} · {barkLabel(one.freq)}</span>
    </>
  ) : <>{sel.length} points selected</>;

  return (
    <div className="md-geq-npan" aria-label="Selected point" data-guide="eq-panel">
      <div className="md-geq-ph">
        <div className="md-geq-ttl">{title}</div>
        <div className="md-geq-acts">
          <button type="button" className="md-pp-btn md-pp-sm" data-testid="eq-dynamic" aria-pressed={canDyn && allDyn} disabled={!canDyn} data-guide="eq-dynamic"
            title={canDyn ? "Dynamic: this point reacts to the sound, and works only when the sound asks for it" : "A cut cannot be dynamic: it has no gain to change"} onClick={p.onDynamic}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 12h3l2-6 4 12 3-9 2 3h6" /></svg>Dynamic
          </button>
          <button type="button" className="md-pp-btn md-pp-sm" data-testid="eq-mute" aria-pressed={sel.every((b) => !b.on)} title="Mute this point (M)" onClick={p.onMute}>Mute</button>
          <button type="button" className="md-pp-btn md-pp-sm" data-testid="eq-solo" aria-pressed={idx.every((i) => p.solo.includes(i))} title="Hear only this point (S). Only what you hear changes." onClick={p.onSolo}>Solo</button>
          <button type="button" className="md-pp-btn md-pp-sm" data-testid="eq-delete" title="Delete (Delete or ⌥-click)" onClick={p.onDelete}>Delete</button>
        </div>
      </div>
      <div className="md-geq-pb">
        <div className="md-geq-fld">
          <label htmlFor="md-geq-type">Type</label>
          <select id="md-geq-type" data-testid="eq-type" value={types.size === 1 ? sel[0]!.kind : ""} onChange={(e) => e.currentTarget.value && setType(e.currentTarget.value as BandKind)}>
            {types.size > 1 && <option value="" disabled>mixed</option>}
            {TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <Field spec={F_FREQ} testid="eq-freq" values={sel.map((b) => b.freq)}
          onSlide={(v) => p.soon(change(() => true, (b) => ({ ...b, freq: roundHz(Math.min(isCut(b) ? 20_000 : EQ_MAX_HZ, v)) })), "frequency")}
          onStep={(v) => p.soon(change(() => true, (b) => ({ ...b, freq: roundHz(Math.min(isCut(b) ? 20_000 : EQ_MAX_HZ, v)) })), "frequency")}
          onType={(v) => p.now(change(() => true, (b) => ({ ...b, freq: roundHz(Math.min(isCut(b) ? 20_000 : EQ_MAX_HZ, v)) })), "frequency")} />
        {(hasBell || hasShelf) && (
          <Field spec={{ ...F_GAIN, label: one && isPair(one) ? `${NAME[imagesOf(one)![gSign(one) === -1 ? 1 : 0]]} gain` : "Gain" }} testid="eq-gain"
            out={one && isPair(one) ? `${NAME[imagesOf(one)![gSign(one) === -1 ? 0 : 1]]} ${fmtDb(-shownGain(one))}` : undefined}
            values={sel.filter(hasGain).map(shownGain)}
            onSlide={(v) => p.soon(change(hasGain, (b) => setShownGain(b, v)), "gain")}
            onStep={(v) => p.soon(change(hasGain, (b) => setShownGain(b, v)), "gain")}
            onType={(v) => p.now(change(hasGain, (b) => setShownGain(b, v)), "gain")} />
        )}
        {hasBell ? (
          <Field spec={F_WIDTH} testid="eq-width" values={sel.filter((b) => b.kind === "peaking").map((b) => octavesOfQ(b.q))}
            onSlide={(v) => p.soon(change((b) => b.kind === "peaking", (b) => ({ ...b, q: Math.round(qOfWidth(v) * 1000) / 1000 })), "width")}
            onStep={(v) => p.soon(change((b) => b.kind === "peaking", (b) => ({ ...b, q: Math.round(qOfWidth(v) * 1000) / 1000 })), "width")}
            onType={(v) => p.now(change((b) => b.kind === "peaking", (b) => ({ ...b, q: Math.round(qOfWidth(v) * 1000) / 1000 })), "width")} />
        ) : hasShelf ? (
          <Field spec={F_SHELF} testid="eq-shelf" values={sel.filter(isShelf).map((b) => b.q)}
            onSlide={(v) => p.soon(change(isShelf, (b) => ({ ...b, q: v })), "slope")}
            onStep={(v) => p.soon(change(isShelf, (b) => ({ ...b, q: v })), "slope")}
            onType={(v) => p.now(change(isShelf, (b) => ({ ...b, q: v })), "slope")} />
        ) : allCut ? (
          <div className="md-geq-fld">
            <div className="md-geq-lab">Slope</div>
            <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Slope">
              {([12, 24, 48] as const).map((v) => (
                <button key={v} type="button" data-testid={`eq-slope-${v}`} aria-pressed={sel.every((b) => (b.slope ?? 0) === v)}
                  onClick={() => p.now(change(isCut, (b) => ({ ...b, slope: v })), "slope")}>{v} dB/oct</button>
              ))}
            </div>
          </div>
        ) : null}
        <div className="md-geq-fld">
          <div className="md-geq-lab" title="Stereo: both channels the same. Mid / Side and Left / Right: two linked points, equal and opposite.">Placement</div>
          <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Placement" data-guide="eq-place">
            {place.map((v) => <button key={v} type="button" data-testid={`eq-place-${v}`} aria-pressed={placed(v)} onClick={() => setPlace(v)}>{placeLabel(v)}</button>)}
          </div>
        </div>
      </div>
      {d0 && (
        <div className="md-geq-pb md-geq-dynr" data-guide="eq-dynamic">
          <div className="md-geq-fld">
            <label htmlFor="md-geq-mode">Reacts</label>
            <select id="md-geq-mode" data-testid="eq-mode" value={modes.size === 1 ? [...modes][0] : ""} onChange={(e) => e.currentTarget.value && setDyn((d) => withMode(d, e.currentTarget.value as Mode), "reacts", false)}>
              {modes.size > 1 && <option value="" disabled>mixed</option>}
              {keys.map((k) => <option key={k} value={k}>{MODES[k]}</option>)}
            </select>
          </div>
          <Field spec={F_RANGE} testid="eq-range-db" out={nowText} values={dn.map((b) => Math.abs(b.dynamic!.rangeDb))}
            onSlide={(v) => setDyn((d) => ({ ...d, rangeDb: (d.rangeDb < 0 ? -1 : 1) * v }), "range", true)}
            onStep={(v) => setDyn((d) => ({ ...d, rangeDb: (d.rangeDb < 0 ? -1 : 1) * v }), "range", true)}
            onType={(v) => setDyn((d) => ({ ...d, rangeDb: (d.rangeDb < 0 ? -1 : 1) * v }), "range", false)} />
          <ThresholdMeter thr={d0.thresholdDb} mixed={new Set(dn.map((b) => b.dynamic!.thresholdDb)).size > 1} scale={scale} live={live} playing={p.playing} colour={colourOf(dn[0]!.freq)}
            onSet={(v, soon) => setDyn((d) => ({ ...d, thresholdDb: v }), "threshold", soon)} onAuto={p.onAuto} />
          <button ref={moreBtn} type="button" className="md-pp-btn md-pp-sm" data-testid="eq-more" aria-expanded={more} aria-controls="md-geq-more" onClick={() => (more ? setMore(false) : openMore())}>{more ? "More ▾" : "More ▸"}</button>
          {more && (
            <div ref={morePop} id="md-geq-more" className="md-geq-pop md-glass md-geq-morepop" role="dialog" aria-label="More dynamics settings" style={moreAt ?? undefined}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setMore(false);
                  moreBtn.current?.focus();
                }
              }}>
              <h3>More dynamics</h3>
              <div className="md-geq-g2">
                {([[F_ATTACK, "attackMs", "attack"], [F_RELEASE, "releaseMs", "release"], [F_RATIO, "ratio", "ratio"], [F_KNEE, "kneeDb", "knee"]] as const).map(([spec, k, what]) => (
                  <Field key={k} spec={spec} testid={`eq-${what}`} values={dn.map((b) => full(b.dynamic!)[k] as number)}
                    onSlide={(v) => setDyn((d) => ({ ...full(d), [k]: v }), what, true)}
                    onStep={(v) => setDyn((d) => ({ ...full(d), [k]: v }), what, true)}
                    onType={(v) => setDyn((d) => ({ ...full(d), [k]: v }), what, false)} />
                ))}
                <div className="md-geq-fld">
                  <div className="md-geq-lab">Detection</div>
                  <div className="md-pp-seg md-pp-segmini" role="group" aria-label="Detection">
                    {(["peak", "rms"] as const).map((v) => (
                      <button key={v} type="button" aria-pressed={dn.every((b) => full(b.dynamic!).detect === v)} onClick={() => setDyn((d) => ({ ...full(d), detect: v }), "detection", false)}>{v === "peak" ? "Peak" : "RMS"}</button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="md-geq-g1">
                <div className="md-geq-fld">
                  <label htmlFor="md-geq-sc"><span className="md-geq-lt">Listens to</span></label>
                  <select id="md-geq-sc" value={dn.every((b) => b.dynamic!.listenHz) ? "freq" : dn.every((b) => !b.dynamic!.listenHz) ? "band" : ""}
                    onChange={(e) => setDyn((d) => {
                      const { listenHz, ...rest } = full(d);
                      void listenHz;
                      return e.currentTarget.value === "freq" ? { ...rest, listenHz: 1_000 } : rest;
                    }, "listens to", false)}>
                    <option value="band">This band</option>
                    <option value="freq">Another frequency</option>
                  </select>
                </div>
                {dn.some((b) => !!b.dynamic!.listenHz) && (
                  <Field spec={F_LISTEN} testid="eq-listen-at" values={dn.filter((b) => !!b.dynamic!.listenHz).map((b) => b.dynamic!.listenHz!)}
                    onSlide={(v) => setDyn((d) => (d.listenHz ? { ...d, listenHz: Math.round(v) } : d), "listen at", true)}
                    onStep={(v) => setDyn((d) => (d.listenHz ? { ...d, listenHz: Math.round(v) } : d), "listen at", true)}
                    onType={(v) => setDyn((d) => (d.listenHz ? { ...d, listenHz: Math.round(v) } : d), "listen at", false)} />
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** The threshold on the band's own level meter (the artifact's): the level's usual span shaded,
 *  the level at the playhead with its peak, and the threshold to drag. */
function ThresholdMeter(p: { thr: number; mixed: boolean; scale: ReturnType<typeof meterScale>; live: number | null; playing: boolean; colour: string; onSet(v: number, soon: boolean): void; onAuto(): void }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const peak = useRef<number | null>(null);
  const sc = p.scale ?? { lo: -80, hi: -10, min: Number.NaN, max: Number.NaN };
  // Drawn again when its size changes, as well as with every new level.
  const [, setSize] = useState("");
  useEffect(() => {
    const c = cv.current;
    if (!c || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setSize(`${c.clientWidth}x${c.clientHeight}`));
    ro.observe(c);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const c = cv.current;
    const s = c && paintSetup(c);
    if (!s) return;
    const { g, w, h, v } = s;
    const X = (db: number) => Math.min(1, Math.max(0, (db - sc.lo) / (sc.hi - sc.lo))) * w;
    g.fillStyle = v("--md-surface-2");
    g.fillRect(0, 0, w, h);
    if (Number.isFinite(sc.min)) {
      g.fillStyle = v("--md-text");
      g.globalAlpha = 0.07;
      g.fillRect(X(sc.min), 3, X(sc.max) - X(sc.min), h - 6);
      g.globalAlpha = 1;
    }
    if (p.live !== null && p.live > -150) {
      g.fillStyle = v("--md-text");
      g.globalAlpha = 0.5;
      g.fillRect(0, h / 2 - 4, X(p.live), 8);
      g.globalAlpha = 1;
      const pk = Math.max((peak.current ?? -200) - (p.playing ? 0.02 : 999), p.live);
      peak.current = p.playing ? pk : p.live;
      g.fillRect(X(peak.current) - 1, h / 2 - 6, 2, 12);
    }
    // The colour of the point, read from its region's variable.
    const col = v(p.colour.slice(4, -1));
    const tx = X(p.thr);
    g.strokeStyle = col;
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(tx, 1);
    g.lineTo(tx, h - 1);
    g.stroke();
    g.fillStyle = col;
    g.beginPath();
    g.moveTo(tx - 5, 0);
    g.lineTo(tx + 5, 0);
    g.lineTo(tx, 6);
    g.closePath();
    g.fill();
  });
  const drag = useRef(false);
  const at = (x: number) => {
    const r = cv.current!.getBoundingClientRect();
    const db = sc.lo + Math.min(1, Math.max(0, (x - r.left) / r.width)) * (sc.hi - sc.lo);
    return Math.min(EQ_THRESHOLD[1], Math.max(EQ_THRESHOLD[0], Math.round(db * 2) / 2));
  };
  return (
    <div className="md-geq-fld md-geq-thr">
      <label htmlFor="md-geq-mm"><span>Threshold</span><output data-testid="eq-thr">{p.mixed ? "mixed" : fmtDb(p.thr, 0)}</output></label>
      <div className="md-geq-mw">
        <canvas id="md-geq-mm" ref={cv} role="slider" tabIndex={0} aria-label="Threshold" aria-valuemin={EQ_THRESHOLD[0]} aria-valuemax={EQ_THRESHOLD[1]} aria-valuenow={Math.round(p.thr)} aria-valuetext={fmtDb(p.thr, 0)} data-testid="eq-meter"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = true;
            p.onSet(at(e.clientX), true);
          }}
          onPointerMove={(e) => drag.current && p.onSet(at(e.clientX), true)}
          onPointerUp={() => { drag.current = false; }}
          onKeyDown={(e) => {
            const k = e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : 0;
            if (!k) return;
            e.preventDefault();
            e.stopPropagation();
            p.onSet(Math.min(EQ_THRESHOLD[1], Math.max(EQ_THRESHOLD[0], p.thr + k * (e.altKey ? 0.5 : 2))), true);
          }} />
        <button type="button" className="md-pp-btn md-pp-sm" data-testid="eq-auto" title="Sets the threshold where the band is louder than about three quarters of the time" onClick={p.onAuto}>Auto</button>
      </div>
    </div>
  );
}
