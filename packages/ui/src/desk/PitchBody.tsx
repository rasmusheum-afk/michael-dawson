// The Pitch guide's window (owner's Pitch guide, 2026-12-19; docs/spec/modules/pitch.md). The
// guide's own layout: the mode (Auto-Dip, Auto-Wow or Pivot) with its sliders and a Fine tuning
// fold, a status line in the guide's words, the roll with the melody this clip follows, the voice
// as sung (dotted where it is skipped) and as corrected, and under it the lane with each phrase's
// method, the Auto-Dip curve and the Auto-Wow correction. A note picked in the roll can be tuned
// by ear for this clip only. Every change is one named step; no Apply.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { auxNode } from "@md/graph";
import { PITCH_DEFAULTS, PITCH_RANGES, refuse, setPitch, type PitchModule, type PitchTrim } from "@md/project";
import type { PitchView } from "./Desk.tsx";
import { NumberField, paintSetup, STATE_TEXT, type WinProps } from "./windows.tsx";
import { frameFor, useFill } from "./movable.ts";
import { Slider } from "./Slider.tsx";
import { rove } from "./BloomBody.tsx";
import { centsName, easeAt, guideStatus, MODE_NAME, MODE_WHAT, noteStatus, rollRange, trimText } from "./pitchGuide.ts";

/** The roll's margins: note names on the left, a strip of seconds on top. */
const L = 44;
const T = 18;
const PAD = 6;
const LANE_H = 72;
const MODES: readonly PitchModule["mode"][] = ["dip", "wow", "pivot"];

type Patch = Parameters<typeof setPitch>[3];
type Note = PitchView["notes"][number];

export function PitchBody(p: WinProps & { m: PitchModule }) {
  const t = p.track;
  const m = p.m;
  const v: PitchView | null = p.pitchView?.(t.id, m.id) ?? null;
  const st = p.renderState(auxNode(t.id));
  const [fill, size] = useFill<HTMLDivElement>({ w: frameFor("big").w - 26, h: 320 }, { w: 480, h: 180 });
  const W = size.w;
  const H = size.h;
  const roll = useRef<HTMLCanvasElement>(null);
  const lane = useRef<HTMLCanvasElement>(null);
  const readRef = useRef<HTMLSpanElement>(null);
  /** The picked notes, by their start and key (what a trim is kept by). */
  const [sel, setSel] = useState<readonly string[]>([]);
  const [live, setLive] = useState<{ [K in "intensity" | "speed" | "pivotMs" | "trim"]?: number | undefined }>({});
  const notes = v?.notes ?? [];
  const idOf = (n: Note) => `${n.at}:${n.key}`;
  const picked = notes.filter((n) => sel.includes(idOf(n)));

  const edit = (label: string, patch: Patch) => p.onEdit(`${label} · ${t.name}`, (q) => setPitch(q, t.id, m.id, patch));
  const no = (why: string) => p.onEdit(`Pitch guide · ${t.name}`, () => refuse(why));

  // A pick of notes that are gone (moved or deleted on the lane) is let go.
  useEffect(() => {
    const keep = sel.filter((k) => notes.some((n) => idOf(n) === k));
    if (keep.length !== sel.length) setSel(keep);
  }, [notes.map(idOf).join()]); // eslint-disable-line react-hooks/exhaustive-deps

  const range = useMemo(() => (v ? rollRange(v) : { lo: 5400, hi: 6600 }), [v?.notes, v?.stats]); // eslint-disable-line react-hooks/exhaustive-deps
  const from = v?.from ?? 0;
  const to = Math.max(from + 1, v?.to ?? 1);
  const rate = v?.rate ?? p.project.rate;
  const pw = Math.max(1, W - L - PAD);
  const X = (s: number) => L + ((s - from) / (to - from)) * pw;
  const sAt = (x: number) => from + ((x - L) / pw) * (to - from);
  const ph = Math.max(1, H - T - PAD);
  const Y = (c: number) => T + ((range.hi - c) / (range.hi - range.lo)) * ph;
  const cAt = (y: number) => range.hi - ((y - T) / ph) * (range.hi - range.lo);
  const trimOf = (n: Note) => (live.trim !== undefined && sel.includes(idOf(n)) ? live.trim : n.trim);
  /** Whether most of a note falls in a dipped phrase (the guide words its line differently). */
  const dippedNote = (n: Note) => m.mode === "dip" || !!v?.stats?.phrases.some((q) => !q.wow && q.start + from < n.start + n.length && q.end + from > n.start);

  // The roll: semitone rows, the melody with its glides, the voice as sung and as corrected.
  useEffect(() => {
    const c = roll.current;
    const s = c && paintSetup(c);
    if (!s) return;
    const { g, w, h, v: css } = s;
    const text = css("--md-text") || "#f3e6f1";
    const text2 = css("--md-text-2") || "#b9a3b6";
    const line = css("--md-line") || "#4a2b47";
    const accent = css("--md-orange") || "#f0a45a";
    const green = css("--md-green") || "#7fd49b";
    const note = css("--md-cyan") || accent;
    g.font = "10px ui-monospace, 'DM Mono', monospace";
    g.textBaseline = "middle";
    // Rows: every semitone a faint line, every C named and stronger.
    for (let k = Math.ceil(range.lo / 100); k * 100 <= range.hi; k++) {
      const y = Y(k * 100);
      g.globalAlpha = k % 12 === 0 ? 0.5 : 0.18;
      g.fillStyle = line;
      g.fillRect(L, Math.round(y) - 0.5, w - L - PAD, 1);
      g.globalAlpha = 1;
      if (k % 12 === 0 || (range.hi - range.lo) / 100 < 16) {
        g.fillStyle = k % 12 === 0 ? text : text2;
        g.fillText(centsName(k * 100), 4, y);
      }
    }
    // Seconds along the top.
    g.fillStyle = text2;
    const secs = (to - from) / rate;
    const step = secs > 20 ? 5 : secs > 8 ? 2 : secs > 3 ? 1 : 0.5;
    for (let q = Math.ceil(from / rate / step) * step; q * rate <= to; q += step) {
      const x = X(q * rate);
      g.fillRect(Math.round(x) - 0.5, T - 5, 1, 5);
      g.fillText(`${q.toFixed(step < 1 ? 1 : 0)} s`, x + 3, 8);
    }
    if (!v) return;
    // The melody: a block per note at its pitch with its trim; the written pitch dashed under a
    // trimmed note; a picked note outlined; its name inside when it fits.
    const bh = Math.max(6, Math.min(16, (ph / (range.hi - range.lo)) * 80));
    for (const n of notes) {
      const x0 = X(n.start);
      const x1 = X(n.start + n.length);
      const tr = trimOf(n);
      const y = Y(n.cents + tr);
      g.globalAlpha = 0.55;
      g.fillStyle = note;
      g.beginPath();
      g.roundRect(x0, y - bh / 2, Math.max(2, x1 - x0 - 1), bh, 3);
      g.fill();
      g.globalAlpha = 1;
      if (tr !== 0) {
        g.setLineDash([3, 3]);
        g.strokeStyle = note;
        g.strokeRect(x0 + 0.5, Y(n.cents) - bh / 2 + 0.5, Math.max(2, x1 - x0 - 2), bh - 1);
        g.setLineDash([]);
      }
      if (sel.includes(idOf(n))) {
        g.lineWidth = 2;
        g.strokeStyle = text;
        g.strokeRect(x0 + 1, y - bh / 2 + 1, Math.max(2, x1 - x0 - 3), bh - 2);
        g.lineWidth = 1;
      }
      const name = centsName(n.cents) + (tr ? ` (${trimText(tr)})` : "");
      if (x1 - x0 > g.measureText(name).width + 8) {
        g.fillStyle = text;
        g.fillText(name, x0 + 4, y + 0.5);
      }
      // A glide to the next note, along its curve.
      if (n.glide) {
        g.strokeStyle = note;
        g.lineWidth = 2;
        g.beginPath();
        for (let i = 0; i <= 30; i++) {
          const u = i / 30;
          const c = n.cents + (n.glide.to - n.cents) * easeAt(u, n.glide.x1, n.glide.y1, n.glide.x2, n.glide.y2);
          const x = X(n.glide.start + u * n.glide.length);
          if (i === 0) g.moveTo(x, Y(c));
          else g.lineTo(x, Y(c));
        }
        g.stroke();
        g.lineWidth = 1;
      }
    }
    // The voice: solid where it is read, dotted where it is skipped (quiet, creaky or unsteady);
    // corrected in green where Auto-Wow moved it.
    const S = v.stats;
    if (S) {
      const xs = (i: number) => X(S.origin + i * S.hop);
      const path = (ok: (i: number) => boolean, val: (i: number) => number) => {
        g.beginPath();
        let on = false;
        for (let i = 0; i < S.sung.length; i++) {
          const c = val(i);
          if (!ok(i) || Number.isNaN(c)) {
            on = false;
            continue;
          }
          if (!on) g.moveTo(xs(i), Y(c));
          else g.lineTo(xs(i), Y(c));
          on = true;
        }
        g.stroke();
      };
      g.lineWidth = 1.5;
      g.strokeStyle = text2;
      g.setLineDash([2, 3]);
      path((i) => S.weight[i]! < 0.5, (i) => S.sung[i]!);
      g.setLineDash([]);
      g.strokeStyle = text;
      path((i) => S.weight[i]! >= 0.5, (i) => S.sung[i]!);
      g.strokeStyle = green;
      g.lineWidth = 2;
      path((i) => S.weight[i]! >= 0.5 && Math.abs(S.correction[i]!) >= 0.5, (i) => S.sung[i]! + S.correction[i]!);
      g.lineWidth = 1;
    }
    // The playhead.
    if (p.playhead >= from && p.playhead <= to) {
      g.fillStyle = accent;
      g.fillRect(Math.round(X(p.playhead)) - 0.5, T, 1, ph);
    }
  }, [v, W, H, sel, live.trim, p.playhead, range]); // eslint-disable-line react-hooks/exhaustive-deps

  // The lane: each phrase's method as a tint with its name (colour is never the only cue), the
  // Auto-Dip curve down from the top and the Auto-Wow correction about the middle.
  useEffect(() => {
    const c = lane.current;
    const s = c && paintSetup(c);
    if (!s || !v) return;
    const { g, w, h, v: css } = s;
    const text2 = css("--md-text-2") || "#b9a3b6";
    const amber = css("--md-amber") || "#e9b25a";
    const blue = css("--md-blue") || "#7fb3e9";
    const green = css("--md-green") || "#7fd49b";
    g.font = "10px Manrope, system-ui, sans-serif";
    g.textBaseline = "top";
    const S = v.stats;
    if (!S) return;
    for (const q of S.phrases) {
      const x0 = X(q.start + from);
      const x1 = X(q.end + from);
      g.globalAlpha = 0.14;
      g.fillStyle = q.wow ? blue : amber;
      g.fillRect(x0, 0, Math.max(1, x1 - x0), h);
      g.globalAlpha = 1;
      g.fillStyle = q.wow ? blue : amber;
      const label = q.wow ? (q.shift / rate >= 0.001 ? `Auto-Wow ${Math.round((q.shift / rate) * 1000)} ms` : "Auto-Wow") : "Auto-Dip";
      if (x1 - x0 > g.measureText(label).width + 6) g.fillText(label, x0 + 3, 3);
      else if (x1 - x0 > 12) g.fillText(q.wow ? "W" : "D", x0 + 3, 3);
    }
    const xs = (i: number) => X(S.origin + i * S.hop);
    // The dip: 0 dB at the top, the deepest (at least 6 dB) at the bottom.
    const deep = Math.max(6, S.deepest);
    g.fillStyle = amber;
    g.globalAlpha = 0.6;
    g.beginPath();
    g.moveTo(xs(0), 14);
    for (let i = 0; i < S.dip.length; i++) g.lineTo(xs(i), 14 + (S.dip[i]! / deep) * (h - 16));
    g.lineTo(xs(S.dip.length - 1), 14);
    g.closePath();
    g.fill();
    g.globalAlpha = 1;
    // The correction: ±100 cents about the middle.
    g.strokeStyle = green;
    g.lineWidth = 1.5;
    g.beginPath();
    for (let i = 0; i < S.correction.length; i++) {
      const y = (h + 14) / 2 - (Math.max(-100, Math.min(100, S.correction[i]!)) / 100) * ((h - 16) / 2);
      if (i === 0) g.moveTo(xs(i), y);
      else g.lineTo(xs(i), y);
    }
    g.stroke();
    g.fillStyle = text2;
    g.textBaseline = "bottom";
    g.fillText(`dip to −${Math.round(deep)} dB · correction ±100 ¢`, L, h - 1);
    void w;
  }, [v, W]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tune by ear: the picked notes' trims, one step.
  const setTrim = (cents: number, ns: readonly Note[] = picked) => {
    if (ns.length === 0) return no("Pick a note in the roll first: click it, or press , and . to step through the notes.");
    if (!(cents >= -50 && cents <= 50)) return no("Tune by ear goes from −50 to +50 ¢.");
    const c = Math.round(cents);
    const keep: PitchTrim[] = m.trims.filter((x) => !ns.some((n) => n.at === x.at && n.key === x.key));
    const trims = c === 0 ? keep : [...keep, ...ns.map((n) => ({ at: n.at, key: n.key, cents: c }))];
    edit(`Tune by ear ${ns.length === 1 ? centsName(ns[0]!.cents) : `${ns.length} notes`} ${trimText(c)}`, { trims });
  };

  const pickAt = (x: number, y: number): Note | null => {
    const s = sAt(x);
    const c = cAt(y);
    const near = (range.hi - range.lo) / ph * 10;
    return notes.find((n) => s >= n.start && s <= n.start + n.length && Math.abs(n.cents + n.trim - c) <= Math.max(near, 60)) ?? null;
  };
  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    e.currentTarget.focus();
    const n = pickAt(e.clientX - b.left, e.clientY - b.top);
    if (!n) return setSel([]);
    const k = idOf(n);
    setSel(e.shiftKey ? (sel.includes(k) ? sel.filter((x) => x !== k) : [...sel, k]) : [k]);
  };
  const hover = (e: RPointerEvent<HTMLCanvasElement>) => {
    const el = readRef.current;
    if (!el || !v) return;
    const b = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - b.left;
    const s = sAt(x);
    if (x < L || s < from || s > to) return void (el.textContent = "");
    const S = v.stats;
    const i = S ? Math.round((s - S.origin) / S.hop) : -1;
    const sung = S && i >= 0 && i < S.sung.length ? S.sung[i]! : NaN;
    const fix = S && i >= 0 && i < S.correction.length ? S.correction[i]! : 0;
    el.textContent = `${(s / rate).toFixed(2)} s${Number.isNaN(sung) ? "" : ` · sung ${centsName(sung)}${Math.abs(fix) >= 1 ? ` → ${centsName(sung + fix)}` : ""}`}`;
  };
  const key = (e: KeyboardEvent<HTMLCanvasElement>) => {
    if (e.key === "," || e.key === ".") {
      e.preventDefault();
      e.stopPropagation();
      if (notes.length === 0) return no("There are no melody notes under this clip to pick.");
      const at = picked.length ? notes.indexOf(picked[picked.length - 1]!) : e.key === "," ? notes.length : -1;
      const j = Math.min(notes.length - 1, Math.max(0, at + (e.key === "," ? -1 : 1)));
      setSel([idOf(notes[j]!)]);
    } else if (e.key === "[" || e.key === "]" || e.key === "{" || e.key === "}") {
      e.preventDefault();
      e.stopPropagation();
      if (picked.length === 0) return no("Pick a note in the roll first: click it, or press , and . to step through the notes.");
      const d = (e.key === "]" || e.key === "}" ? 1 : -1) * (e.shiftKey ? 5 : 1);
      const now = picked[0]!.trim;
      const next = Math.max(-50, Math.min(50, now + d));
      if (next === now) return no(`Tune by ear stops at ${trimText(now)}.`);
      setTrim(next);
    } else if (e.key === "Escape" && sel.length) {
      e.preventDefault();
      e.stopPropagation();
      setSel([]);
    }
  };

  const status = guideStatus(v, m);
  const trimNow = live.trim ?? (picked.length ? picked[0]!.trim : 0);
  const mixed = picked.length > 1 && picked.some((n) => n.trim !== picked[0]!.trim);
  const slider = (k: "intensity" | "speed" | "pivotMs", label: string, ends: [string, string], text: (x: number) => string, scale: number, guide: string) => {
    const [lo, hi] = PITCH_RANGES[k];
    const val = live[k] ?? m[k] * scale;
    return (
      <span className="md-pitch-grp" data-guide={guide}>
        {label}
        <span className="md-pitch-end" aria-hidden="true">{ends[0]}</span>
        <Slider
          className="md-hbar md-pitch-fmt"
          label={label}
          testId={`pitch-${k}`}
          value={val}
          min={lo * scale}
          max={hi * scale}
          step={5}
          fine={1}
          neutral={PITCH_DEFAULTS[k] * scale}
          text={text}
          onPreview={(x) => setLive((o) => ({ ...o, [k]: x ?? undefined }))}
          onCommit={(x) => {
            setLive((o) => ({ ...o, [k]: undefined }));
            edit(label, { [k]: Math.round(x) / scale } as Patch);
          }}
        ><i /></Slider>
        <span className="md-pitch-end" aria-hidden="true">{ends[1]}</span>
        <span className="md-pitch-fv" aria-hidden="true">{text(val)}</span>
      </span>
    );
  };

  return (
    <div className="md-pitch" data-guide="pitch">
      <div className="md-panel md-pitch-bar" data-guide="pitch-controls">
        <span role="radiogroup" aria-label="Mode" className="md-seg" data-guide="pitch-mode">
          {MODES.map((x, i) => (
            <button
              key={x}
              type="button"
              role="radio"
              aria-checked={m.mode === x}
              tabIndex={m.mode === x ? 0 : -1}
              className={m.mode === x ? "md-on" : ""}
              data-testid={`pitch-mode-${x}`}
              onKeyDown={(e) => rove(e, MODES, i, (y) => y !== m.mode && edit(`Pitch guide ${MODE_NAME[y]}`, { mode: y }))}
              onClick={() => x !== m.mode && edit(`Pitch guide ${MODE_NAME[x]}`, { mode: x })}
            >{MODE_NAME[x]}</button>
          ))}
        </span>
        {m.mode === "pivot" && slider("pivotMs", "Use Auto-Dip above", ["Stricter", "More Auto-Wow"], (x) => `${Math.round(x)} ms`, 1, "pitch-pivot")}
        {m.mode !== "dip" && slider("speed", "Retune speed", ["Slow", "Fast"], (x) => `${Math.round(x)} %`, 100, "pitch-speed")}
        {m.mode !== "wow" && slider("intensity", "Intensity", ["", ""], (x) => `${Math.round(x)} %`, 100, "pitch-intensity")}
        {v && v.lanes.length > 1 && (
          <label data-guide="pitch-melody">
            Melody
            <select aria-label="Melody lane it follows" data-testid="pitch-melody" value={v.lane?.id ?? ""} onChange={(e) => edit("Pitch guide melody", { melody: e.target.value })}>
              {v.lanes.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
        )}
      </div>
      <p className="md-hint md-pitch-what" data-testid="pitch-what">{MODE_WHAT[m.mode]}</p>
      <details className="md-pitch-fine" data-testid="pitch-fine" data-guide="pitch-fine">
        <summary>Fine tuning</summary>
        <div className="md-pitch-bar">
          <NumberField label="Ignore gaps under" unit="¢" value={m.ignoreCents} min={0} max={50} refuse onCommit={(x) => edit("Ignore gaps under", { ignoreCents: x })} />
          <NumberField label="Full effect from" unit="¢" value={m.fullCents} min={30} max={300} refuse onCommit={(x) => edit("Full effect from", { fullCents: x })} />
          <NumberField label="Largest timing shift" unit="ms" value={m.maxShiftMs} min={10} max={150} refuse onCommit={(x) => edit("Largest timing shift", { maxShiftMs: x })} />
          <NumberField label="Pause that ends a phrase" unit="ms" value={m.pauseMs} min={100} max={600} refuse onCommit={(x) => edit("Pause that ends a phrase", { pauseMs: x })} />
          <NumberField label="Leave alone within" unit="¢" value={m.leaveCents} min={0} max={30} refuse onCommit={(x) => edit("Leave alone within", { leaveCents: x })} />
          <NumberField label="Largest correction" unit="¢" value={m.maxCorrection} min={50} max={600} refuse onCommit={(x) => edit("Largest correction", { maxCorrection: x })} />
          <label>
            <input type="checkbox" checked={m.anyOctave} data-testid="pitch-octave" onChange={(e) => edit(e.target.checked ? "Any octave counts as in tune" : "Only the written octave counts", { anyOctave: e.target.checked })} />
            Any octave counts as in tune
          </label>
        </div>
        <p className="md-hint">Quiet passages, creaky voice and unsteady readings are skipped automatically.</p>
      </details>
      <div className="md-pitch-row">
        <p className="md-pitch-msg" role="status" aria-live="polite" data-testid="pitch-said" title={status}>{status}</p>
        <span className="md-pitch-read" data-testid="pitch-read" ref={readRef} />
        <span className="md-pitch-legend" role="group" data-guide="pitch-legend" aria-label="What the roll shows">
          <span><i style={{ background: "var(--md-cyan)" }} />Melody</span>
          <span><i style={{ background: "var(--md-text)" }} />Sung</span>
          <span><i style={{ background: "var(--md-green)" }} />Corrected</span>
        </span>
      </div>
      <div ref={fill} className="md-fill">
        <canvas
          ref={roll}
          className="md-graph"
          style={{ width: W, height: H, touchAction: "none" }}
          tabIndex={0}
          role="application"
          aria-roledescription="pitch roll"
          aria-label={`Pitch roll of ${t.name}: ${notes.length} melody note${notes.length === 1 ? "" : "s"}${picked.length ? `, ${picked.map((n) => centsName(n.cents)).join(", ")} picked` : ""}. ${status} Click a note to pick it, comma and full stop step through the notes, [ and ] tune the picked note by 1 cent (Shift 5).`}
          data-testid="pitch-roll"
          data-guide="pitch-roll"
          data-range={`${from} ${to} ${range.lo} ${range.hi}`}
          data-ready={v?.stats ? "1" : "0"}
          data-picked={picked.map(idOf).join(" ")}
          onPointerDown={down}
          onPointerMove={hover}
          onPointerLeave={() => readRef.current && (readRef.current.textContent = "")}
          onKeyDown={key}
        />
      </div>
      <canvas ref={lane} className="md-graph md-pitch-lane" style={{ width: W, height: LANE_H }} role="img" data-testid="pitch-lane" data-guide="pitch-lane"
        aria-label={v?.stats ? `Phrases: ${v.stats.phrases.map((q) => (q.wow ? "Auto-Wow" : "Auto-Dip")).join(", ") || "none"}. Deepest dip ${Math.round(v.stats.deepest)} dB.` : "Phrases: not read yet."} />
      <div className="md-panel md-pitch-bar md-pitch-trim" data-guide="pitch-trim" aria-label="Tune by ear" role="group">
        {picked.length === 0 ? (
          <span className="md-hint">Click a note in the roll to tune it by ear for this clip only.</span>
        ) : (
          <>
            <strong>{picked.length === 1 ? centsName(picked[0]!.cents) : `${picked.length} notes`}</strong>
            <span className="md-pitch-grp">
              Tune by ear
              <span className="md-pitch-end" aria-hidden="true">Lower</span>
              <Slider
                className="md-hbar md-pitch-fmt"
                label="Tune by ear"
                testId="pitch-trim"
                value={trimNow}
                min={-50}
                max={50}
                step={1}
                fine={1}
                neutral={0}
                text={(x) => (mixed && live.trim === undefined ? "mixed" : trimText(x))}
                onPreview={(x) => setLive((o) => ({ ...o, trim: x === null ? undefined : Math.round(x) }))}
                onCommit={(x) => {
                  setLive((o) => ({ ...o, trim: undefined }));
                  setTrim(x);
                }}
              ><i /></Slider>
              <span className="md-pitch-end" aria-hidden="true">Higher</span>
              <span className="md-pitch-fv" data-testid="pitch-trim-value">{mixed && live.trim === undefined ? "mixed" : trimText(trimNow)}</span>
            </span>
            <button type="button" className="md-wb" data-testid="pitch-trim-reset" onClick={() => (picked.some((n) => n.trim !== 0) ? setTrim(0) : no("These notes are not tuned by ear."))}>Reset</button>
            <span className="md-hint" data-testid="pitch-trim-stat">{picked.length === 1 ? noteStatus(picked[0]!, dippedNote(picked[0]!)) : ""} Moves {picked.length > 1 ? "these notes" : "this note"} in this clip only; the melody stays as it is. [ and ] nudge by 1 ¢.</span>
          </>
        )}
      </div>
      <p className={`md-state-line md-${st}`} role="status" data-testid="pitch-state">{STATE_TEXT[st]}</p>
    </div>
  );
}
