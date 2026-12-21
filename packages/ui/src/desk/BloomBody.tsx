// Bloom's window (docs/spec/modules/bloom.md; pp. 56–61). Top: Mix. The graph: the clip and its
// ring across, the shared chord lane's chords above, and the pedal below, blue where it is down
// ("ringing"); while the ring is out of date or rendering the graph is hatched, and solid once
// rendered. The zone strip: all 88 keys with the blue bell above them, drawn in dB (height =
// 1 + dB / 40), the diamond at the zone's centre and the dots at ±σ. Drag the strip to move the
// zone, the wheel changes Q, ← → move it a semitone (⇧ an octave), double-click resets zone, Q and
// Weight. Point at a key to read which strings it sets off. The four dials (Partials, Weight, Q,
// Decay) each say what they do. Orange is sound, blue is control; the word "damper" never
// appears. Every change is one named step; no Apply.
import { useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { auxNode } from "@md/graph";
import { BLOOM_DEFAULTS, BLOOM_LOOM_DEFAULTS, parseChord, setBloom, setBloomLoom, type BloomModule } from "@md/project";
import type { BloomView } from "./Desk.tsx";
import { NumberField, STATE_TEXT, type WinProps } from "./windows.tsx";

const NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"] as const;
const keyName = (k: number) => `${NAMES[((Math.round(k) % 12) + 12) % 12]}${Math.floor(Math.round(k) / 12) - 1}`;
const ORD = (n: number) => `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"}`;
const black = (k: number) => [1, 3, 6, 8, 10].includes(k % 12);

type Settings = Omit<BloomModule, "id" | "kind" | "bypass">;

/** The dials' captions (the Bloom demo's). */
export function dialCaption(key: "partials" | "weight" | "q" | "decayS", m: Settings): string {
  if (key === "partials") return m.partials < 2 ? "the fundamental only" : m.partials <= 4 ? "octaves and fifths only" : m.partials <= 6 ? "adds the just major third" : m.partials <= 8 ? "adds the just major third and the barbershop 7th" : `dense: ${m.partials} partials per string`;
  if (key === "weight") return m.weight < 0.02 ? "every string counts equally" : `strings outside the zone sit ${Math.round(40 * m.weight)} dB down`;
  if (key === "q") return `zone about ${Math.round(24 / m.q)} semitones wide`;
  return `falls 60 dB in ${m.decayS.toFixed(1)} s`;
}

/** Which strings a key sets off (p. 61, "What rings"): each harmonic of the pitch that lands
 *  within 30 cents of a partial of a string, strongest first. `strings` are MIDI keys. */
export function setsOff(key: number, strings: readonly number[], partials: number, a4: number): string[] {
  const f = a4 * 2 ** ((key - 69) / 12);
  const out: { s: number; k: number; cents: number; h: number }[] = [];
  for (let h = 1; h <= 8; h++) {
    for (const s of strings) {
      const fs = a4 * 2 ** ((s - 69) / 12);
      for (let k = 1; k <= partials; k++) {
        const cents = 1200 * Math.log2((f * h) / (fs * k));
        if (Math.abs(cents) <= 30) out.push({ s, k, cents, h });
      }
    }
  }
  out.sort((a, b) => a.h - b.h || Math.abs(a.cents) - Math.abs(b.cents) || a.s - b.s);
  const seen = new Set<string>();
  const words: string[] = [];
  for (const o of out) {
    const w = `${keyName(o.s)}${o.k > 1 ? ` (${ORD(o.k)} partial)` : ""}`;
    if (seen.has(w)) continue;
    seen.add(w);
    words.push(w);
  }
  return words.slice(0, 5);
}

export function BloomBody(p: WinProps & { m: BloomModule }) {
  const t = p.track;
  const m = p.m;
  const v: BloomView | null = p.bloomView?.(t.id, m.id) ?? null;
  const st = p.renderState(auxNode(t.id));
  const [live, setLive] = useState<Partial<Settings> | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const drag = useRef<{ x0: number; v0: number; moved: boolean } | null>(null);
  const s: Settings = { ...m, ...live };
  const set = (label: string, patch: Partial<Settings>) => p.onEdit(`${label} · ${t.name}`, (q) => setBloom(q, t.id, m.id, patch));
  const fixed = s.zone === "fixed";
  // In Fixed the strip sets the zone itself; following, it sets an offset from C4 as drawn.
  const centre = fixed ? s.zoneKey : 60 + s.zoneOffset;

  const W = 640;
  const GH = 92;
  const KW = W - 24;
  const SX = (k: number) => 12 + ((k - 20.5) / 88) * KW;
  const XS = (x: number) => 20.5 + ((x - 12) / KW) * 88;
  const SH = 104;
  const KB = 40;
  const BELL = SH - KB - 6;
  const sig = 12 / s.q;
  const fl = 10 ** (-2 * s.weight);
  const bellY = (k: number) => {
    const z = Math.abs(k - centre) / sig;
    const w = Math.max(fl, Math.exp(-0.5 * z * z));
    const db = 20 * Math.log10(w);
    return 4 + BELL * (1 - Math.max(0, 1 + db / 40));
  };
  let bell = "";
  for (let x = 12; x <= 12 + KW; x += 2) bell += `${bell ? "L" : "M"}${x} ${bellY(XS(x)).toFixed(1)}`;

  const moveZone = (to: number, label = "Bloom zone") => {
    if (fixed) set(label, { zoneKey: Math.min(108, Math.max(21, Math.round(to))) });
    else set(label, { zoneOffset: Math.min(60, Math.max(-60, Math.round(to - 60))) });
  };
  const stripDown = (e: RPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    drag.current = { x0: e.clientX, v0: centre, moved: false };
  };
  const stripMove = (e: RPointerEvent<SVGSVGElement>) => {
    const rc = e.currentTarget.getBoundingClientRect();
    const k = XS(((e.clientX - rc.left) / rc.width) * W);
    setHover(k >= 21 && k <= 108 ? Math.round(k) : null);
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.abs(e.clientX - d.x0) < 3) return;
    d.moved = true;
    const to = Math.min(108, Math.max(21, Math.round(k)));
    setLive(fixed ? { zoneKey: to } : { zoneOffset: Math.min(60, Math.max(-60, to - 60)) });
  };
  const stripUp = (e: RPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const rc = e.currentTarget.getBoundingClientRect();
    const k = Math.min(108, Math.max(21, Math.round(XS(((e.clientX - rc.left) / rc.width) * W))));
    setLive(null);
    // Only a drag moves the zone, so a double-click resets in one step.
    if (d.moved && k !== Math.round(d.v0)) moveZone(k);
  };
  const stripKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
      moveZone(centre + (e.key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 12 : 1));
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      e.stopPropagation();
      const q = Math.min(24, Math.max(0.5, Math.round(s.q * (e.key === "ArrowUp" ? 1.25 : 0.8) * 10) / 10));
      set("Bloom Q", { q });
    }
  };
  const wheel = useRef<(e: WheelEvent) => void>(() => undefined);
  // The wheel previews Q and records one step 300 ms after the last turn.
  const wheelTimer = useRef<number | null>(null);
  wheel.current = (e: WheelEvent) => {
    e.preventDefault();
    const q = Math.min(24, Math.max(0.5, Math.round(s.q * Math.exp(-e.deltaY * 0.002) * 10) / 10));
    if (q === s.q) return;
    setLive({ ...live, q });
    if (wheelTimer.current !== null) clearTimeout(wheelTimer.current);
    wheelTimer.current = window.setTimeout(() => {
      wheelTimer.current = null;
      setLive(null);
      if (q !== m.q) set("Bloom Q", { q });
    }, 300);
  };
  const stripRef = (el: SVGSVGElement | null) => {
    if (!el || (el as unknown as { _wheel?: boolean })._wheel) return;
    (el as unknown as { _wheel?: boolean })._wheel = true;
    el.addEventListener("wheel", (e) => wheel.current(e), { passive: false });
  };

  // The strings in play (for the probe): the chords' under the clip, or all 88.
  const strings: number[] = [];
  const tones = v?.chords.length ? chordPcs(v.chords.map((c) => c.symbol), s.strings) : null;
  for (let k = 21; k <= 108; k++) if (!tones || tones.has(k % 12)) strings.push(k);
  const caption = hover === null
    ? "Point at a key: the caption names the strings it sets off."
    : (() => {
        const w = setsOff(hover, strings, s.partials, s.a4);
        return w.length ? `${keyName(hover)} sets off ${w.join(", ")}.` : `${keyName(hover)}: no string in play answers it.`;
      })();

  const total = v ? v.length + v.tail : 1;
  const gx = (smp: number) => 12 + (smp / total) * KW;
  const pending = st === "hatched" || st === "progress";

  return (
    <div className="md-bloom">
      <div className="md-rider-old" data-testid="bloom-old" data-guide="bloom-old">
        <small className="md-rider-small">This Bloom rings as it did before Loom B: the chords decide its strings and the pedal follows them. It stays as it is until you switch.</small>
        <button className="md-wb" data-testid="bloom-use-loom" onClick={() => p.onEdit(`Use Loom B's resonance · Bloom · ${t.name}`, (q) => setBloomLoom(q, t.id, m.id, BLOOM_LOOM_DEFAULTS))}>Use Loom B's resonance</button>
      </div>
      <div className="md-panel" data-guide="bloom-mix">
        <NumberField label="Mix" unit="%" value={m.mix * 100} min={0} max={100} refuse onCommit={(x) => set("Bloom mix", { mix: x / 100 })} />
        <span role="radiogroup" aria-label="The zone follows" style={{ display: "inline-flex", gap: 4 }}>
          {(["melody", "root", "fixed"] as const).map((z, i, all) => (
            <button key={z} role="radio" aria-checked={m.zone === z} tabIndex={m.zone === z ? 0 : -1} onKeyDown={(e) => rove(e, all, i, (x) => set("Bloom zone follows", { zone: x }))} className="md-wb" data-testid={`bloom-zone-${z}`} onClick={() => m.zone !== z && set("Bloom zone follows", { zone: z })}>{z === "melody" ? "Melody" : z === "root" ? "Chord root" : "Fixed"}</button>
          ))}
        </span>
        <span role="radiogroup" aria-label="Pedal" style={{ display: "inline-flex", gap: 4 }}>
          {(["follow", "always", "off"] as const).map((z, i, all) => (
            <button key={z} role="radio" aria-checked={m.pedal === z} tabIndex={m.pedal === z ? 0 : -1} onKeyDown={(e) => rove(e, all, i, (x) => set("Bloom pedal", { pedal: x }))} className="md-wb" data-testid={`bloom-pedal-${z}`} onClick={() => m.pedal !== z && set("Bloom pedal", { pedal: z })}>{z === "follow" ? "Follow chords" : z === "always" ? "Always down" : "Up"}</button>
          ))}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${GH}`} width={W} height={GH} role="img" tabIndex={0} data-testid="bloom-graph" data-guide="bloom-graph" data-state={pending ? "pending" : "rendered"}
        aria-label={v ? `Chords ${v.chords.map((c) => c.symbol).join(", ") || "none"}; the pedal is down ${v.pedal.length === 0 ? "nowhere" : `in ${v.pedal.length} stretch${v.pedal.length === 1 ? "" : "es"}`}. ${pending ? "Out of date: the ring renders again." : "Rendered."}` : "No clip audio yet."}
        style={{ display: "block", background: "var(--md-bg)", borderRadius: 6, marginTop: 8 }}>
        <defs>
          <pattern id="md-bloom-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="var(--md-surface-1)" />
            <line x1="0" y1="0" x2="0" y2="6" stroke="var(--md-amber)" strokeWidth="1.5" opacity="0.55" />
          </pattern>
        </defs>
        {v && (
          <>
            <text x={12} y={11} fontSize={9} fill="var(--md-text-3)">Chords</text>
            {v.chords.map((c, i) => (
              <g key={i}>
                <rect x={Math.max(12, gx(c.from)) + 1} y={14} width={Math.max(2, Math.min(gx(c.to), 12 + KW) - Math.max(12, gx(c.from)) - 2)} height={18} rx={3} fill="var(--md-surface-2)" stroke="var(--md-line)" />
                <text x={Math.max(12, gx(c.from)) + 5} y={27} fontSize={10.5} fill="var(--md-text)" data-testid={`bloom-chord-${i}`}>{c.symbol}</text>
              </g>
            ))}
            <rect x={12} y={36} width={gx(v.length) - 12} height={22} fill={pending ? "url(#md-bloom-hatch)" : "var(--md-surface-3)"} data-testid="bloom-clip" />
            <rect x={gx(v.length)} y={36} width={gx(total) - gx(v.length)} height={22} fill={pending ? "url(#md-bloom-hatch)" : "var(--md-orange)"} opacity={pending ? 1 : 0.35} data-testid="bloom-ring" />
            <text x={14} y={51} fontSize={9.5} fill="var(--md-text-2)">{pending ? "Pending" : "Clip"}</text>
            <text x={gx(v.length) + 4} y={51} fontSize={9.5} fill="var(--md-text-2)">ring {(v.tail / v.rate).toFixed(1)} s</text>
            <text x={12} y={70} fontSize={9} fill="var(--md-text-3)">Pedal</text>
            <rect x={12} y={73} width={KW} height={12} fill="var(--md-surface-1)" />
            {v.pedal.map((sp, i) => <rect key={i} x={gx(sp.from)} y={73} width={Math.max(1, gx(sp.to) - gx(sp.from))} height={12} fill="var(--md-blue)" fillOpacity={0.7} stroke="var(--md-text)" strokeWidth={0.8} data-testid="bloom-pedal-span" />)}
          </>
        )}
      </svg>
      <svg ref={stripRef} viewBox={`0 0 ${W} ${SH}`} width={W} height={SH} tabIndex={0} role="slider" aria-label="Zone" aria-valuemin={21} aria-valuemax={108} aria-valuenow={Math.round(centre)}
        aria-valuetext={`${fixed ? "" : `${s.zoneOffset >= 0 ? "+" : "−"}${Math.abs(s.zoneOffset)} semitones from the ${s.zone === "melody" ? "melody" : "chord root"}, `}${keyName(centre)}, Q ${s.q.toFixed(1)}, about ${Math.round(24 / s.q)} semitones wide`}
        data-testid="bloom-zone" data-guide="bloom-zone"
        style={{ display: "block", marginTop: 8, background: "var(--md-bg)", borderRadius: 6, touchAction: "none", userSelect: "none", cursor: "ew-resize" }}
        onPointerDown={stripDown} onPointerMove={stripMove} onPointerUp={stripUp} onPointerLeave={() => !drag.current && setHover(null)} onKeyDown={stripKey}
        onDoubleClick={() => set("Reset Bloom zone", { zoneKey: BLOOM_DEFAULTS.zoneKey, zoneOffset: BLOOM_DEFAULTS.zoneOffset, q: BLOOM_DEFAULTS.q, weight: BLOOM_DEFAULTS.weight })}>
        <path d={`${bell}L${12 + KW} ${4 + BELL}L12 ${4 + BELL}Z`} fill="var(--md-blue)" opacity={0.16} />
        <path d={bell} fill="none" stroke="var(--md-blue)" strokeWidth={1.6} data-testid="bloom-bell" />
        <line x1={12} x2={12 + KW} y1={4 + BELL * s.weight} y2={4 + BELL * s.weight} stroke="var(--md-blue)" strokeDasharray="3 3" opacity={0.6} />
        <path d={`M${SX(centre)} ${bellY(centre) - 5}l5 5l-5 5l-5 -5Z`} fill="var(--md-blue)" />
        {[centre - sig, centre + sig].map((k, i) => <circle key={i} cx={SX(k)} cy={bellY(k)} r={3.2} fill="var(--md-bg)" stroke="var(--md-blue)" strokeWidth={1.4} />)}
        {Array.from({ length: 88 }, (_, i) => i + 21).filter((k) => !black(k)).map((k) => (
          <rect key={k} x={SX(k - 0.5) + 0.3} y={SH - KB} width={(KW / 88) * (k % 12 === 4 || k % 12 === 11 ? 1.5 : 1.75)} height={KB - 2} fill={hover === k ? "var(--md-blue)" : strings.includes(k) ? "var(--md-text-2)" : "var(--md-surface-3)"} />
        ))}
        {Array.from({ length: 88 }, (_, i) => i + 21).filter((k) => black(k)).map((k) => (
          <rect key={k} x={SX(k - 0.4)} y={SH - KB} width={(KW / 88) * 0.8} height={KB * 0.6} fill={hover === k ? "var(--md-blue)" : "var(--md-surface-1)"} stroke={strings.includes(k) ? "var(--md-text-3)" : "none"} />
        ))}
        {[24, 36, 48, 60, 72, 84, 96, 108].map((k) => <text key={k} x={SX(k) - 6} y={SH - 3} fontSize={8} fill="var(--md-bg)">{keyName(k)}</text>)}
      </svg>
      <p className="md-hint" aria-live="polite" data-testid="bloom-caption" style={{ margin: "4px 0" }}>{caption}</p>
      <div className="md-panel" data-guide="bloom-dials" style={{ alignItems: "flex-start" }}>
        {([
          ["partials", "Partials", "", 1, 16, 1],
          ["weight", "Weight", "%", 0, 100, 100],
          ["q", "Q", "", 0.5, 24, 1],
          ["decayS", "Decay", "s", 0.1, 8, 1],
        ] as const).map(([k, label, unit, lo, hi, scale]) => (
          <div key={k} style={{ display: "grid", gap: 2 }}>
            <NumberField label={label} unit={unit} value={m[k] * scale} min={lo} max={hi} refuse onCommit={(x) => set(`Bloom ${label.toLowerCase()}`, { [k]: x / scale })} />
            <span className="md-hint" style={{ fontSize: "calc(11px * var(--md-type, 1))" }} data-testid={`bloom-cap-${k}`}>{dialCaption(k, m)}</span>
          </div>
        ))}
      </div>
      <div className="md-panel">
        <label>Strings{" "}
          <select value={m.strings} aria-label="Strings that can ring" style={{ width: 140 }} onChange={(e) => set("Bloom strings", { strings: e.target.value as Settings["strings"] })}>
            <option value="chord">The chord's</option>
            <option value="extended">With extensions</option>
            <option value="all">All 88</option>
          </select>
        </label>
        <NumberField label="A4 tuning" unit="Hz" value={m.a4} min={400} max={480} refuse onCommit={(x) => set("Bloom A4 tuning", { a4: x })} />
        {fixed ? null : <span className="md-hint">Zone {s.zoneOffset >= 0 ? "+" : "−"}{Math.abs(s.zoneOffset)} st from the {s.zone === "melody" ? "melody" : "chord root"}</span>}
      </div>
      <p className={`md-state-line md-${st}`} role="status" data-testid="bloom-state">
        {STATE_TEXT[st]}
        {v?.stats ? ` ${v.stats.resonators} resonators on ${v.stats.strings} strings × ${v.stats.partials} partials; ring ${v.stats.ringDb.toFixed(1)} dB against the clip; pedal down ${Math.round(v.stats.pedalDown * 100)}% of it.` : ""}
      </p>
    </div>
  );
}

/** Arrow keys inside a radio group choose the next or previous option and move focus to it. */
export function rove<T>(e: KeyboardEvent<HTMLButtonElement>, all: readonly T[], i: number, choose: (x: T) => void): void {
  const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
  if (d === 0) return;
  e.preventDefault();
  e.stopPropagation();
  const j = (i + d + all.length) % all.length;
  choose(all[j]!);
  const sib = e.currentTarget.parentElement?.children[j] as HTMLElement | undefined;
  sib?.focus();
}

/** The pitch classes the strings in play cover, from the chord symbols under the clip. */
function chordPcs(symbols: readonly string[], strings: Settings["strings"]): Set<number> | null {
  if (strings === "all") return null;
  const out = new Set<number>();
  for (const sym of symbols) {
    const c = parseChord(sym);
    if (!c) continue;
    const mask = strings === "extended" ? c.tones | c.extensions : c.tones;
    for (let k = 0; k < 12; k++) if (mask & (1 << k)) out.add(k);
  }
  return out;
}
