// Reverb's window (docs/spec/modules/reverb.md; draft pp. 63–67; design chat pp. 55–63, demo
// reference/demos/quad-reverb.html). The owner's Simple view (chat p. 62) is what shows: the four
// tiles (a picture of each engine, with Mute and Solo), the puck that blends them, and Mix,
// Pre-delay, Size and Tone. Each engine's dials sit behind the one Detail control. A Reverb from
// an older project is the Hall alone and keeps its four fields. Every change is one named step;
// the aux renders again (hatched until it has).
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { auxNode } from "@md/graph";
import { QUAD_ENGINES, QUAD_PREDELAY_MIN, QUAD_SPACES, setReverb, setReverbQuad, switchToQuadReverb, type ReverbModule, type ReverbQuad, type ReverbSpace } from "@md/project";
import { NumberField, STATE_TEXT, type WinProps } from "./windows.tsx";

const ROLE = ["early reflections from a room's walls", "a dense late tail", "a metal plate or a spring", "a modelled space, shaped noise rather than a recording"] as const;
const HUE = [36, 200, 290, 148] as const;
const SPACE_NAME: Readonly<Record<ReverbSpace, string>> = { stairwell: "Stairwell", church: "Church", tunnel: "Tunnel", tiled: "Tiled room", cave: "Cave" };

/** Each engine's share of the wet from the puck, as the engine weighs it: equal-power, with muted
 *  engines (and, while any is soloed, the others) left out. */
export function quadWeights(q: Pick<ReverbQuad, "x" | "y" | "mute" | "solo">): number[] {
  const { x, y } = q;
  const w = [Math.sqrt((1 - x) * (1 - y)), Math.sqrt(x * (1 - y)), Math.sqrt((1 - x) * y), Math.sqrt(x * y)];
  const any = q.solo.some(Boolean);
  return w.map((v, e) => (q.mute[e] || (any && !q.solo[e]) ? 0 : v));
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
type Four<T> = readonly [T, T, T, T];
const flip = (a: Four<boolean>, k: number): Four<boolean> => a.map((b, i) => (i === k ? !b : b)) as unknown as Four<boolean>;

/** An older Reverb (the Hall alone, or the four engines with a puck) keeps its sound until the
 *  owner switches it to the Quad Reverb (owner's notes, 2026-12-10). */
function UseQuadReverb(p: WinProps & { m: ReverbModule }) {
  const t = p.track;
  return (
    <button className="md-wb" data-testid="reverb-use-quad" data-guide="reverb-use-quad" title="Switch this Reverb to the Quad Reverb: its window and its sound, starting from the Warm hall at this Reverb's mix. ⌘Z gives this one back." onClick={() => p.onEdit(`Use the Quad Reverb · ${t.name}`, (q) => switchToQuadReverb(q, t.id, p.m.id))}>Use the Quad Reverb</button>
  );
}

export function ReverbBody(p: WinProps & { m: ReverbModule }) {
  return p.m.quad ? <QuadBody {...p} m={p.m} q={p.m.quad} /> : <HallBody {...p} />;
}

/** A Reverb from before the four engines: the Hall alone, as it was. */
function HallBody(p: WinProps & { m: ReverbModule }) {
  const t = p.track;
  const st = p.renderState(auxNode(t.id));
  const field = (label: string, key: "decayS" | "density" | "predelayMs" | "mix", unit: string, min: number, max: number, scale = 1) => (
    <NumberField label={label} unit={unit} value={p.m[key] * scale} min={min * scale} max={max * scale} refuse onCommit={(v) => p.onEdit(`Reverb ${label.toLowerCase()} · ${t.name}`, (q) => setReverb(q, t.id, p.m.id, { [key]: v / scale }))} />
  );
  return (
    <div className="md-reverb" data-guide="reverb-hall-only">
      <div className="md-panel">
        {field("Decay", "decayS", "s", 0.3, 20)}
        {field("Density", "density", "%", 0, 1, 100)}
        {field("Pre-delay", "predelayMs", "ms", 0, 500)}
        {field("Mix", "mix", "%", 0, 1, 100)}
        <span style={{ flex: 1 }} />
        <UseQuadReverb {...p} />
      </div>
      <p className={`md-state-line md-${st}`} role="status" data-testid="reverb-state">{STATE_TEXT[st]}</p>
      <p className="md-hint" data-testid="reverb-hall-only">This Reverb comes from an older project and is the Hall alone, so it sounds as it did. A new Reverb is the Quad Reverb.</p>
    </div>
  );
}

function QuadBody(p: WinProps & { m: ReverbModule; q: ReverbQuad }) {
  const t = p.track;
  const { m, q } = p;
  const st = p.renderState(auxNode(t.id));
  const setQ = (label: string, next: ReverbQuad) => p.onEdit(`${label} · ${t.name}`, (x) => setReverbQuad(x, t.id, m.id, next));
  const setM = (label: string, patch: Parameters<typeof setReverb>[3]) => p.onEdit(`${label} · ${t.name}`, (x) => setReverb(x, t.id, m.id, patch));
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const down = useRef<{ x: number; y: number } | null>(null);
  const click = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(click.current), []);
  const bx = drag?.x ?? q.x;
  const by = drag?.y ?? q.y;
  const w = quadWeights({ ...q, x: bx, y: by });
  const heard = w.some((v) => v > 1e-6);

  const padAt = (e: { clientX: number; clientY: number; currentTarget: Element }) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const commitPuck = (to: { x: number; y: number }) => {
    setDrag(null);
    const x = Math.round(to.x * 1000) / 1000, y = Math.round(to.y * 1000) / 1000;
    if (x !== q.x || y !== q.y) setQ("Reverb blend", { ...q, x, y });
  };
  const padKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const s = e.altKey ? 0.005 : e.shiftKey ? 0.1 : 0.02;
    let { x, y } = q;
    if (e.key === "ArrowLeft") x -= s;
    else if (e.key === "ArrowRight") x += s;
    else if (e.key === "ArrowUp") y -= s;
    else if (e.key === "ArrowDown") y += s;
    else if (e.key === "Home") { x = 0.5; y = 0.5; }
    else return;
    e.preventDefault();
    e.stopPropagation();
    commitPuck({ x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) });
  };

  const tile = (k: number, visual: ReactNode) => {
    const name = QUAD_ENGINES[k]!;
    return (
      <section key={k} className="md-panel" aria-label={name} data-testid={`reverb-tile-${k}`} data-guide={`reverb-${name.toLowerCase()}`}
        style={{ minWidth: 0, flexWrap: "nowrap", flexDirection: "column", alignItems: "stretch", gap: 6, opacity: w[k]! > 1e-6 ? 1 : 0.55, borderTop: `3px solid hsl(${HUE[k]} 60% 62%)` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <b>{name}</b>
          <small className="md-dim" style={{ flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={ROLE[k]}>{ROLE[k]}</small>
          <button className="md-wb" aria-pressed={q.mute[k]} aria-label={`Mute ${name}`} title={`Mute ${name}`} data-testid={`reverb-mute-${k}`} onClick={() => setQ(`${name} ${q.mute[k] ? "unmuted" : "muted"}`, { ...q, mute: flip(q.mute, k) })}>M</button>
          <button className="md-wb" aria-pressed={q.solo[k]} aria-label={`Solo ${name}`} title={`Solo ${name}`} data-testid={`reverb-solo-${k}`} onClick={() => setQ(`${name} ${q.solo[k] ? "unsoloed" : "soloed"}`, { ...q, solo: flip(q.solo, k) })}>S</button>
        </div>
        {visual}
        <small className="md-dim" data-testid={`reverb-weight-${k}`}>{q.mute[k] ? "muted" : w[k]! > 1e-6 ? `${pct(w[k]! * w[k]!)} of the wet` : q.solo.some(Boolean) ? "not soloed" : "not in the blend"}</small>
      </section>
    );
  };

  const r = q.room, pl = q.plate, sp = q.space;
  const pre = m.predelayMs;
  return (
    <div className="md-reverb" style={{ width: 620 }}>
      <div className="md-panel" data-guide="reverb-macros" style={{ alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <NumberField label="Mix" unit="%" value={m.mix * 100} min={0} max={100} refuse onCommit={(v) => setM("Reverb mix", { mix: v / 100 })} />
        <NumberField label="Pre-delay" unit="ms" value={pre} min={QUAD_PREDELAY_MIN} max={500} refuse onCommit={(v) => setM("Reverb pre-delay", { predelayMs: v })} />
        <NumberField label="Size" unit="%" name="Size, −100 smaller to 100 larger" value={q.size * 100} min={-100} max={100} refuse onCommit={(v) => setQ("Reverb size", { ...q, size: v / 100 })} />
        <NumberField label="Tone" unit="%" name="Tone, −100 darker to 100 brighter" value={q.tone * 100} min={-100} max={100} refuse onCommit={(v) => setQ("Reverb tone", { ...q, tone: v / 100 })} />
        <span style={{ flex: 1 }} />
        <UseQuadReverb {...p} />
      </div>
      <p className="md-hint" data-testid="reverb-predelay-note" data-guide="reverb-macros" style={{ margin: "4px 0" }}>
        {pre < 0 ? `The reverb starts ${Math.abs(pre).toFixed(0)} ms before the note.` : pre > 0 ? `The reverb starts ${pre.toFixed(0)} ms after the note.` : "The reverb starts with the note."}
        {!heard ? " No engine is heard: unmute one or move the puck." : ""}
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 132px minmax(0, 1fr)", gridTemplateRows: "auto auto", gap: 8, alignItems: "stretch" }}>
        {tile(0, <RoomPlan r={r} />)}
        <div
          role="slider"
          tabIndex={0}
          aria-label="Blend puck: left Room and Plate, right Hall and Space; up Room and Hall, down Plate and Space"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(bx * 100)}
          aria-valuetext={QUAD_ENGINES.map((e, k) => `${e} ${Math.round(w[k]! * w[k]! * 100)}%`).join(", ")}
          data-guide="reverb-puck"
          data-testid="reverb-puck"
          style={{ position: "relative", gridColumn: 2, gridRow: "1 / 3", alignSelf: "center", width: 132, height: 132, borderRadius: 8, background: "var(--md-bg)", border: "1px solid var(--md-line)", cursor: "crosshair", touchAction: "none" }}
          onPointerDown={(e) => {
            if (e.detail >= 2) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            down.current = { x: e.clientX, y: e.clientY };
            setDrag(padAt(e));
          }}
          onPointerMove={(e) => { if (drag) setDrag(padAt(e)); }}
          onPointerUp={(e) => {
            if (!drag || e.detail >= 2) return;
            window.clearTimeout(click.current);
            const to = padAt(e);
            const moved = down.current && Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) > 3;
            // A click waits out a double-click, so centring is one step, not two.
            if (moved) commitPuck(to);
            else click.current = window.setTimeout(() => commitPuck(to), 250);
          }}
          onDoubleClick={() => {
            window.clearTimeout(click.current);
            commitPuck({ x: 0.5, y: 0.5 });
          }}
          onKeyDown={padKey}
        >
          {QUAD_ENGINES.map((e, k) => (
            <span key={k} aria-hidden="true" style={{ position: "absolute", fontSize: "calc(10px * var(--md-type, 1))", color: `hsl(${HUE[k]} 60% 72%)`, ...(k % 2 ? { right: 4 } : { left: 4 }), ...(k < 2 ? { top: 3 } : { bottom: 3 }) }}>{e}</span>
          ))}
          <span aria-hidden="true" style={{ position: "absolute", left: `calc(${bx * 100}% - 7px)`, top: `calc(${by * 100}% - 7px)`, width: 14, height: 14, borderRadius: "50%", background: "var(--md-text)", boxShadow: "0 0 0 2px var(--md-bg)" }} />
        </div>
        {tile(1, <HallCurve decayS={m.decayS} />)}
        {tile(2, <PlatePicture pl={pl} />)}
        {tile(3, <SpaceEnvelope sp={sp} />)}
      </div>
      <p className={`md-state-line md-${st}`} role="status" data-testid="reverb-state" data-guide="reverb-state">{STATE_TEXT[st]}</p>
      <details className="md-panel" data-guide="reverb-detail" style={{ display: "block", marginTop: 6 }}>
        <summary>Detail</summary>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 6 }}>
          <fieldset className="md-fieldset" data-testid="reverb-detail-room" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <legend>Room</legend>
            <NumberField label="Size" unit="%" name="Room size, 5 to 40 m wide" value={r.size * 100} min={0} max={100} refuse onCommit={(v) => setQ("Room size", { ...q, room: { ...r, size: v / 100 } })} />
            <NumberField label="Absorb" unit="%" value={r.absorb} min={0} max={100} refuse onCommit={(v) => setQ("Room absorb", { ...q, room: { ...r, absorb: v } })} />
            <NumberField label="Spread" unit="%" value={r.spread} min={0} max={100} refuse onCommit={(v) => setQ("Room spread", { ...q, room: { ...r, spread: v } })} />
            <NumberField label="Source across" unit="%" value={r.sx * 100} min={0} max={100} refuse onCommit={(v) => setQ("Room source", { ...q, room: { ...r, sx: v / 100 } })} />
            <NumberField label="Source depth" unit="%" value={r.sy * 100} min={0} max={100} refuse onCommit={(v) => setQ("Room source", { ...q, room: { ...r, sy: v / 100 } })} />
            <NumberField label="Listener across" unit="%" value={r.lx * 100} min={0} max={100} refuse onCommit={(v) => setQ("Room listener", { ...q, room: { ...r, lx: v / 100 } })} />
            <NumberField label="Listener depth" unit="%" value={r.ly * 100} min={0} max={100} refuse onCommit={(v) => setQ("Room listener", { ...q, room: { ...r, ly: v / 100 } })} />
          </fieldset>
          <fieldset className="md-fieldset" data-testid="reverb-detail-hall" style={{ display: "flex", flexWrap: "wrap", gap: 8, alignContent: "flex-start" }}>
            <legend>Hall</legend>
            <NumberField label="Decay" unit="s" name="Hall decay" value={m.decayS} min={0.3} max={20} refuse onCommit={(v) => setM("Hall decay", { decayS: v })} />
            <NumberField label="Density" unit="%" name="Hall density" value={m.density * 100} min={0} max={100} refuse onCommit={(v) => setM("Hall density", { density: v / 100 })} />
          </fieldset>
          <fieldset className="md-fieldset" data-testid="reverb-detail-plate" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <legend>Plate</legend>
            <span role="radiogroup" aria-label="Plate or spring" style={{ display: "inline-flex", gap: 4 }}>
              {[false, true].map((spring) => (
                <button key={String(spring)} role="radio" aria-checked={pl.spring === spring} tabIndex={pl.spring === spring ? 0 : -1} className="md-wb" data-testid={`reverb-${spring ? "spring" : "plate"}`}
                  onKeyDown={(e) => {
                    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                    e.preventDefault();
                    const group = e.currentTarget.parentElement;
                    setQ(pl.spring ? "Plate" : "Spring", { ...q, plate: { ...pl, spring: !pl.spring } });
                    requestAnimationFrame(() => group?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus());
                  }}
                  onClick={() => pl.spring !== spring && setQ(spring ? "Spring" : "Plate", { ...q, plate: { ...pl, spring } })}>{spring ? "Spring" : "Plate"}</button>
              ))}
            </span>
            <NumberField label="Decay" unit="s" name="Plate decay" value={pl.decayS} min={0.3} max={8} refuse onCommit={(v) => setQ("Plate decay", { ...q, plate: { ...pl, decayS: v } })} />
            <NumberField label="Tone" unit="%" name="Plate tone, −100 dark to 100 bright" value={pl.tone * 100} min={-100} max={100} refuse onCommit={(v) => setQ("Plate tone", { ...q, plate: { ...pl, tone: v / 100 } })} />
            <NumberField label="Splash" unit="%" value={pl.splash * 100} min={0} max={100} refuse onCommit={(v) => setQ("Plate splash", { ...q, plate: { ...pl, splash: v / 100 } })} />
            <NumberField label="Colour" unit="%" value={pl.colour * 100} min={0} max={100} refuse onCommit={(v) => setQ("Plate colour", { ...q, plate: { ...pl, colour: v / 100 } })} />
            <NumberField label="Drive across" unit="%" value={pl.dx * 100} min={0} max={100} refuse onCommit={(v) => setQ("Plate drive", { ...q, plate: { ...pl, dx: v / 100 } })} />
            <NumberField label="Drive down" unit="%" value={pl.dy * 100} min={0} max={100} refuse onCommit={(v) => setQ("Plate drive", { ...q, plate: { ...pl, dy: v / 100 } })} />
            <NumberField label="Pickup across" unit="%" value={pl.px * 100} min={0} max={100} refuse onCommit={(v) => setQ("Plate pickup", { ...q, plate: { ...pl, px: v / 100 } })} />
            <NumberField label="Pickup down" unit="%" value={pl.py * 100} min={0} max={100} refuse onCommit={(v) => setQ("Plate pickup", { ...q, plate: { ...pl, py: v / 100 } })} />
          </fieldset>
          <fieldset className="md-fieldset" data-testid="reverb-detail-space" style={{ display: "flex", flexWrap: "wrap", gap: 8, alignContent: "flex-start" }}>
            <legend>Space</legend>
            <label>Space{" "}
              <select aria-label="Modelled space" data-testid="reverb-space-lib" style={{ width: "auto" }} value={sp.lib} onChange={(e) => setQ("Modelled space", { ...q, space: { ...sp, lib: e.target.value as ReverbSpace } })}>
                {QUAD_SPACES.map((s) => <option key={s} value={s}>{SPACE_NAME[s]}</option>)}
              </select>
            </label>
            <NumberField label="Stretch" unit="×" name="Stretch, 0.5 to 2 times" value={sp.stretch} min={0.5} max={2} refuse onCommit={(v) => setQ("Space stretch", { ...q, space: { ...sp, stretch: v } })} />
            <NumberField label="Tone" unit="%" name="Space tone, −100 dark to 100 bright" value={sp.tone * 100} min={-100} max={100} refuse onCommit={(v) => setQ("Space tone", { ...q, space: { ...sp, tone: v / 100 } })} />
            <NumberField label="Swell" unit="%" name="Swell, 0 natural to 100 reversed" value={sp.swell * 100} min={0} max={100} refuse onCommit={(v) => setQ("Space swell", { ...q, space: { ...sp, swell: v / 100 } })} />
          </fieldset>
        </div>
      </details>
    </div>
  );
}

const VW = 150, VH = 52;
const box = { background: "var(--md-bg)", borderRadius: 6 } as const;

/** Room's plan: the walls, the source (S) and the listener (L). */
function RoomPlan({ r }: { r: ReverbQuad["room"] }) {
  const wide = 5 + 35 * r.size;
  const h = Math.min(VH - 10, (VW - 10) * 0.68), w = h / 0.68;
  const x0 = (VW - w) / 2, y0 = 5;
  const dot = (x: number, y: number, t: string) => (
    <g>
      <circle cx={x0 + x * w} cy={y0 + y * h} r={6} fill="var(--md-bg)" stroke="var(--md-text)" />
      <text x={x0 + x * w} y={y0 + y * h + 3} fontSize={8} textAnchor="middle" fill="var(--md-text)">{t}</text>
    </g>
  );
  return (
    <svg width={VW} height={VH} role="img" data-testid="reverb-room-plan" aria-label={`Room plan, ${wide.toFixed(0)} m wide, absorb ${r.absorb.toFixed(0)}%: source and listener`} style={box}>
      <rect x={x0} y={y0} width={w} height={h} fill="none" stroke="hsl(36 60% 62%)" strokeWidth={1 + (1 - r.absorb / 100) * 2} />
      {dot(r.sx, r.sy, "S")}
      {dot(r.lx, r.ly, "L")}
    </svg>
  );
}

/** Hall's decay: level falling 60 dB over the decay time. */
function HallCurve({ decayS }: { decayS: number }) {
  const span = Math.max(4, Math.ceil(decayS * 1.2));
  const pts: string[] = [];
  for (let i = 0; i <= 60; i++) {
    const s = (i / 60) * span;
    const db = Math.max(-60, (-60 * s) / decayS);
    pts.push(`${(4 + (i / 60) * (VW - 8)).toFixed(1)},${(6 + (-db / 60) * (VH - 24)).toFixed(1)}`);
  }
  return (
    <svg width={VW} height={VH} role="img" data-testid="reverb-hall-curve" aria-label={`Hall decay: falls 60 dB in ${decayS.toFixed(1)} s`} style={box}>
      <polyline points={pts.join(" ")} fill="none" stroke="hsl(200 60% 70%)" strokeWidth={1.5} />
      <text x={VW - 4} y={VH - 3} fontSize={9} textAnchor="end" fill="var(--md-text-2)">−60 dB at {decayS.toFixed(1)} s</text>
    </svg>
  );
}

/** Plate: the sheet (or the spring) with its drive (D) and pickup (P). */
function PlatePicture({ pl }: { pl: ReverbQuad["plate"] }) {
  const x0 = 8, y0 = 5, w = VW - 16, h = VH - 10;
  const dot = (x: number, y: number, t: string) => (
    <g>
      <circle cx={x0 + x * w} cy={y0 + y * h} r={6} fill="var(--md-bg)" stroke="var(--md-text)" />
      <text x={x0 + x * w} y={y0 + y * h + 3} fontSize={8} textAnchor="middle" fill="var(--md-text)">{t}</text>
    </g>
  );
  const coil: string[] = [];
  for (let i = 0; i <= 80; i++) coil.push(`${(x0 + (i / 80) * w).toFixed(1)},${(VH / 2 + 8 * Math.sin((i / 80) * 2 * Math.PI * 10)).toFixed(1)}`);
  return (
    <svg width={VW} height={VH} role="img" data-testid="reverb-plate-picture" aria-label={pl.spring ? `Spring, decay ${pl.decayS.toFixed(1)} s` : `Plate, decay ${pl.decayS.toFixed(1)} s, drive and pickup points`} style={box}>
      {pl.spring
        ? <polyline points={coil.join(" ")} fill="none" stroke="hsl(290 60% 72%)" strokeWidth={1.5} />
        : <><rect x={x0} y={y0} width={w} height={h} fill="hsl(290 30% 40% / 0.25)" stroke="hsl(290 60% 72%)" />{dot(pl.dx, pl.dy, "D")}{dot(pl.px, pl.py, "P")}</>}
    </svg>
  );
}

/** Space: the captured space's envelope; Swell turns it round so it builds toward the note. */
function SpaceEnvelope({ sp }: { sp: ReverbQuad["space"] }) {
  const pts: string[] = [];
  for (let i = 0; i <= 60; i++) {
    const u = i / 60;
    const fall = Math.exp(-4 * u);
    const rise = Math.exp(-4 * (1 - u));
    const v = (1 - sp.swell) * fall + sp.swell * rise;
    pts.push(`${(4 + u * (VW - 8)).toFixed(1)},${(VH - 14 - v * (VH - 20)).toFixed(1)}`);
  }
  return (
    <svg width={VW} height={VH} role="img" data-testid="reverb-space-envelope" aria-label={`${SPACE_NAME[sp.lib]}, stretched ${sp.stretch.toFixed(2)} times${sp.swell > 0 ? `, swell ${Math.round(sp.swell * 100)}%` : ""}`} style={box}>
      <polyline points={pts.join(" ")} fill="none" stroke="hsl(148 60% 66%)" strokeWidth={1.5} />
      <text x={VW - 4} y={VH - 3} fontSize={9} textAnchor="end" fill="var(--md-text-2)">{SPACE_NAME[sp.lib]} ×{sp.stretch.toFixed(2)}</text>
    </svg>
  );
}
