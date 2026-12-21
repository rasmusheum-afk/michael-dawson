// Chorus's window (docs/spec/modules/chorus.md; pp. 61–63). A sibling of the Quad Reverb: four
// engine cards in quadrants, the top row adding copies (Doubler, Choir), the bottom row adding
// motion (Chorus, Leslie), the Blend puck where the corners meet, and one Mix. Each card has its
// power switch and a few dials, each saying what it does. The Chorus card draws each voice's delay
// over two cycles, left and right in two shades; the Leslie card has the three-position speed
// switch; the Choir card re-rolls its singers. The status line says what the last render found.
// Every change is one named step; the clip renders again (hatched until it has).
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { auxNode } from "@md/graph";
import { CHORUS_DEFAULTS, CHORUS_SYNC, refuse, rerollSeed, setChorus, switchToQuadChorus, type ChorusModule } from "@md/project";
import type { ChorusView } from "./Desk.tsx";
import { rove } from "./BloomBody.tsx";
import { NumberField, STATE_TEXT, type WinProps } from "./windows.tsx";

type Patch = Parameters<typeof setChorus>[3];
const ENGINES = [
  { name: "Doubler", role: "one copy, a second tape machine", h: 36 },
  { name: "Choir", role: "many copies, singers drifting apart", h: 290 },
  { name: "Chorus", role: "a swept delay", h: 200 },
  { name: "Leslie", role: "a spinning speaker", h: 148 },
] as const;

/** The equal-power weights the puck gives the engines that are on (the demo's). */
export function blendWeights(x: number, y: number, power: readonly boolean[]): number[] {
  const raw = [Math.sqrt((1 - x) * (1 - y)), Math.sqrt(x * (1 - y)), Math.sqrt((1 - x) * y), Math.sqrt(x * y)];
  let e = 0;
  raw.forEach((v, m) => { if (power[m]) e += v * v; });
  const on = power.filter(Boolean).length;
  return raw.map((v, m) => (power[m] ? (e > 1e-6 ? v / Math.sqrt(e) : 1 / Math.sqrt(on)) : 0));
}

export function ChorusBody(p: WinProps & { m: ChorusModule }) {
  const t = p.track;
  const m = p.m;
  const v: ChorusView | null = p.chorusView?.(t.id, m.id) ?? null;
  const st = p.renderState(auxNode(t.id));
  const set = (label: string, patch: Patch) => p.onEdit(`${label} · ${t.name}`, (q) => setChorus(q, t.id, m.id, patch));
  const [puck, setPuck] = useState<{ x: number; y: number } | null>(null);
  const pad = useRef<HTMLDivElement>(null);
  const bx = puck?.x ?? m.blendX;
  const by = puck?.y ?? m.blendY;
  const w = blendWeights(bx, by, m.power);
  const body = useRef<HTMLDivElement>(null);
  // R re-rolls the Choir inside this window (p. 63), never reaching the Deck or the Desk.
  const reroll = () => set("Re-roll the Choir", { choir: { seed: rerollSeed(m.choir.seed) } });
  const keyRef = useRef<(e: globalThis.KeyboardEvent) => void>(() => undefined);
  keyRef.current = (e) => {
    const el = e.target as HTMLElement;
    if ((el instanceof HTMLInputElement && el.type !== "range") || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    if (e.key === "r" || e.key === "R") {
      e.preventDefault();
      e.stopPropagation();
      if (m.power[1]) reroll();
      else p.onEdit(`Re-roll the Choir · ${t.name}`, () => refuse("The Choir is off: switch it on to re-roll its singers."));
    }
  };
  useEffect(() => {
    const dlg = body.current?.closest<HTMLElement>('[role="dialog"]');
    if (!dlg) return;
    const on = (e: globalThis.KeyboardEvent) => keyRef.current(e);
    dlg.addEventListener("keydown", on);
    return () => dlg.removeEventListener("keydown", on);
  }, []);

  const padAt = (e: { clientX: number; clientY: number }) => {
    const r = pad.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const commitPuck = (q: { x: number; y: number }) => {
    setPuck(null);
    if (q.x !== m.blendX || q.y !== m.blendY) set("Chorus blend", { blendX: Math.round(q.x * 1000) / 1000, blendY: Math.round(q.y * 1000) / 1000 });
  };
  const padKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const s = e.shiftKey ? 0.1 : 0.02;
    let { x, y } = { x: m.blendX, y: m.blendY };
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

  const power = (k: number) => {
    const next = m.power.map((b, i) => (i === k ? !b : b)) as unknown as ChorusModule["power"];
    if (!next.some(Boolean)) {
      p.onEdit(`${ENGINES[k]!.name} off · ${t.name}`, () => refuse("One engine stays on. To hear none of them, turn Mix down or bypass Chorus."));
      return;
    }
    set(`${ENGINES[k]!.name} ${next[k] ? "on" : "off"}`, { power: next });
  };

  const card = (k: number, dials: React.ReactNode, visual?: React.ReactNode) => (
    <section key={k} className="md-panel" data-guide={`chorus-${ENGINES[k]!.name.toLowerCase()}`} aria-label={ENGINES[k]!.name} data-testid={`chorus-card-${k}`}
      style={{ flexDirection: "column", alignItems: "stretch", gap: 6, opacity: m.power[k] ? 1 : 0.55, borderTop: `3px solid hsl(${ENGINES[k]!.h} 60% 62%)` }}>
      <header style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <button className="md-wb" role="switch" aria-checked={m.power[k]} aria-label={`${ENGINES[k]!.name} power`} data-testid={`chorus-power-${k}`} onClick={() => power(k)}>{m.power[k] ? "On" : "Off"}</button>
        <b>{ENGINES[k]!.name}</b>
        <small className="md-dim" style={{ flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={ENGINES[k]!.role}>{ENGINES[k]!.role}</small>
        <small className="md-dim" style={{ whiteSpace: "nowrap" }} data-testid={`chorus-weight-${k}`}>{m.power[k] ? `${Math.round(w[k]! * w[k]! * 100)}% of the wet` : "off"}</small>
      </header>
      {visual}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>{dials}</div>
    </section>
  );

  const d = m.doubler, c = m.choir, s = m.sweep, l = m.leslie;
  const sync = CHORUS_SYNC.find((x) => x.beats === s.syncBeats);
  return (
    <div className="md-chorus" ref={body}>
      <div className="md-panel" data-guide="chorus-mix" style={{ alignItems: "center", gap: 12 }}>
        <NumberField label="Mix" unit="%" value={m.mix * 100} min={0} max={100} refuse onCommit={(x) => set("Chorus mix", { mix: x / 100 })} />
        <span role="status" data-testid="chorus-state" style={{ fontSize: "calc(12px * var(--md-type, 1))", color: st === "solid" ? "var(--md-text-2)" : "var(--md-amber)" }}>{st ? STATE_TEXT[st] : ""}</span>
        <span className="md-dim" data-testid="chorus-report" style={{ fontSize: "calc(12px * var(--md-type, 1))" }}>
          {v?.stats ? `Last render: the wet sits ${v.stats.wetDb >= 0 ? "+" : "−"}${Math.abs(v.stats.wetDb).toFixed(1)} dB against the clip` : ""}
        </span>
        <span style={{ flex: 1 }} />
        <button className="md-wb" data-testid="chorus-use-quad" data-guide="chorus-use-quad" title="Switch this Chorus to the Quad Chorus: its window and its sound, keeping its own wobble and singers. ⌘Z gives this one back." onClick={() => p.onEdit(`Use the Quad Chorus · ${t.name}`, (q) => switchToQuadChorus(q, t.id, m.id))}>Use the Quad Chorus</button>
        <button className="md-wb" data-testid="chorus-reset" onClick={() => set("Reset Chorus", { ...CHORUS_DEFAULTS, power: [...CHORUS_DEFAULTS.power] as unknown as ChorusModule["power"], doubler: { ...CHORUS_DEFAULTS.doubler, seed: d.seed }, choir: { ...CHORUS_DEFAULTS.choir, seed: c.seed } })}>Reset all</button>
      </div>
      <details className="md-panel" data-guide="chorus-detail" style={{ display: "block", marginTop: 6 }}>
        <summary>Detail</summary>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 6 }}>
          <NumberField label="Feedback" unit="%" value={s.feedback * 100} min={-90} max={90} refuse onCommit={(x) => set("Chorus feedback", { sweep: { feedback: x / 100 } })} />
          <NumberField label="Crossover" unit="Hz" value={l.crossoverHz} min={200} max={3000} refuse onCommit={(x) => set("Leslie crossover", { leslie: { crossoverHz: x } })} />
        </div>
      </details>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 120px 1fr", gap: 8, marginTop: 8, alignItems: "stretch" }}>
        {card(0, <>
          <NumberField label="Delay" unit="ms" value={d.delayMs} min={-20} max={60} refuse onCommit={(x) => set("Doubler delay", { doubler: { delayMs: x } })} />
          <NumberField label="Wow" unit="¢" name="Wow" value={d.wow} min={0} max={40} refuse onCommit={(x) => set("Doubler wow", { doubler: { wow: x } })} />
          <NumberField label="Wow rate" unit="Hz" value={d.wowRate} min={0.1} max={4} refuse onCommit={(x) => set("Doubler wow rate", { doubler: { wowRate: x } })} />
          <NumberField label="Flutter" unit="¢" name="Flutter" value={d.flutter} min={0} max={10} refuse onCommit={(x) => set("Doubler flutter", { doubler: { flutter: x } })} />
          <NumberField label="Tape age" unit="%" value={d.age * 100} min={0} max={100} refuse onCommit={(x) => set("Doubler tape age", { doubler: { age: x / 100 } })} />
          <NumberField label="Pan" unit="" name="Doubler pan, −100 left to 100 right" value={d.pan * 100} min={-100} max={100} refuse onCommit={(x) => set("Doubler pan", { doubler: { pan: x / 100 } })} />
        </>, <small className="md-dim">Tape mode: speed and pitch move together, so the double wanders {d.wow.toFixed(0)}¢ slowly and {d.flutter.toFixed(0)}¢ fast around {d.delayMs.toFixed(0)} ms late.</small>)}
        <div
          ref={pad}
          role="slider"
          tabIndex={0}
          aria-label="Blend puck: across Doubler and Chorus to Choir and Leslie, down copies to motion"
          aria-valuetext={ENGINES.map((e, k) => `${e.name} ${m.power[k] ? Math.round(w[k]! * w[k]! * 100) : 0}%`).join(", ")}
          data-guide="chorus-blend"
          data-testid="chorus-puck"
          style={{ position: "relative", gridColumn: 2, gridRow: "1 / 3", alignSelf: "center", width: 120, height: 120, borderRadius: 8, background: "var(--md-bg)", border: "1px solid var(--md-line)", cursor: "crosshair", touchAction: "none" }}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setPuck(padAt(e)); }}
          onPointerMove={(e) => { if (puck) setPuck(padAt(e)); }}
          onPointerUp={(e) => commitPuck(padAt(e))}
          onDoubleClick={() => commitPuck({ x: 0.5, y: 0.5 })}
          onKeyDown={padKey}
        >
          {ENGINES.map((e, k) => (
            <span key={k} aria-hidden="true" style={{ position: "absolute", fontSize: "calc(10px * var(--md-type, 1))", color: `hsl(${e.h} 60% 70%)`, ...(k % 2 ? { right: 4 } : { left: 4 }), ...(k < 2 ? { top: 3 } : { bottom: 3 }) }}>{e.name}</span>
          ))}
          <span aria-hidden="true" style={{ position: "absolute", left: `calc(${bx * 100}% - 7px)`, top: `calc(${by * 100}% - 7px)`, width: 14, height: 14, borderRadius: "50%", background: "var(--md-text)", boxShadow: "0 0 0 2px var(--md-bg)" }} />
        </div>
        {card(1, <>
          <NumberField label="Voices" unit="" name="Choir voices" value={c.voices} min={2} max={32} refuse onCommit={(x) => set("Choir voices", { choir: { voices: x } })} />
          <NumberField label="Detune" unit="¢" name="Detune" value={c.detune} min={0} max={40} refuse onCommit={(x) => set("Choir detune", { choir: { detune: x } })} />
          <NumberField label="Scatter" unit="ms" value={c.scatterMs} min={0} max={60} refuse onCommit={(x) => set("Choir scatter", { choir: { scatterMs: x } })} />
          <NumberField label="Vibrato" unit="¢" name="Vibrato" value={c.vib} min={0} max={40} refuse onCommit={(x) => set("Choir vibrato", { choir: { vib: x } })} />
          <NumberField label="Vibrato rate" unit="Hz" value={c.vibRate} min={3} max={8} refuse onCommit={(x) => set("Choir vibrato rate", { choir: { vibRate: x } })} />
          <NumberField label="Width" unit="%" name="Choir width" value={c.width * 100} min={0} max={100} refuse onCommit={(x) => set("Choir width", { choir: { width: x / 100 } })} />
        </>, <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button className="md-wb" data-testid="chorus-reroll" title="New singers from a new seed (R)" disabled={!m.power[1]} onClick={reroll}>Re-roll singers</button>
          <small className="md-dim" data-testid="chorus-seed">Singers from seed {c.seed}</small>
        </div>)}
        {card(2, <>
          <span role="radiogroup" aria-label="Rate follows" style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>
            {[{ name: "Hz", beats: 0 }, ...CHORUS_SYNC].map((x, i, all) => (
              <button key={x.name} role="radio" aria-checked={s.syncBeats === x.beats} tabIndex={s.syncBeats === x.beats ? 0 : -1} className="md-wb" data-testid={`chorus-sync-${i}`}
                onKeyDown={(e) => rove(e, all, i, (y) => set("Chorus rate follows", { sweep: { syncBeats: y.beats } }))}
                onClick={() => s.syncBeats !== x.beats && set("Chorus rate follows", { sweep: { syncBeats: x.beats } })}>{x.name}</button>
            ))}
          </span>
          {s.syncBeats === 0 && <NumberField label="Rate" unit="Hz" value={s.rateHz} min={0.05} max={10} refuse onCommit={(x) => set("Chorus rate", { sweep: { rateHz: x } })} />}
          <NumberField label="Depth" unit="ms" value={s.depthMs} min={0} max={10} refuse onCommit={(x) => set("Chorus depth", { sweep: { depthMs: x } })} />
          <NumberField label="Delay" unit="ms" name="Chorus delay" value={s.delayMs} min={3} max={40} refuse onCommit={(x) => set("Chorus delay", { sweep: { delayMs: x } })} />
          <NumberField label="Voices" unit="" name="Chorus voices" value={s.voices} min={1} max={4} refuse onCommit={(x) => set("Chorus voices", { sweep: { voices: x } })} />
          <NumberField label="Stereo phase" unit="%" value={s.stereo * 100} min={0} max={100} refuse onCommit={(x) => set("Chorus stereo phase", { sweep: { stereo: x / 100 } })} />
          <NumberField label="Character" unit="%" name="Character, Clean 0 to BBD 100" value={s.character * 100} min={0} max={100} refuse onCommit={(x) => set("Chorus character", { sweep: { character: x / 100 } })} />
        </>, <SweepTrace m={m} label={sync ? `one cycle every ${sync.name}, following the tempo` : `${s.rateHz.toFixed(2)} Hz`} />)}
        {card(3, <>
          <span role="radiogroup" aria-label="Leslie speed" style={{ display: "inline-flex", gap: 4 }}>
            {(["stop", "slow", "fast"] as const).map((x, i, all) => (
              <button key={x} role="radio" aria-checked={l.speed === x} tabIndex={l.speed === x ? 0 : -1} className="md-wb" data-testid={`chorus-speed-${x}`}
                onKeyDown={(e) => rove(e, all, i, (y) => set("Leslie speed", { leslie: { speed: y } }))}
                onClick={() => l.speed !== x && set("Leslie speed", { leslie: { speed: x } })}>{x === "stop" ? "Stop" : x === "slow" ? "Slow" : "Fast"}</button>
            ))}
          </span>
          <NumberField label="Horn / drum" unit="" name="Horn and drum balance, −100 drum to 100 horn" value={l.balance * 100} min={-100} max={100} refuse onCommit={(x) => set("Leslie balance", { leslie: { balance: x / 100 } })} />
          <NumberField label="Drive" unit="%" value={l.drive * 100} min={0} max={100} refuse onCommit={(x) => set("Leslie drive", { leslie: { drive: x / 100 } })} />
        </>, <small className="md-dim">{l.speed === "stop" ? "The rotors stand still." : l.speed === "slow" ? "Horn about 48 rpm, drum about 40 rpm." : "Horn about 400 rpm, drum about 340 rpm."} The rotors turn on song time, so moving the clip never restarts them.</small>)}
      </div>
    </div>
  );
}

/** The Chorus card's visual: each voice's delay over two cycles, left solid and right dashed. */
function SweepTrace({ m, label }: { m: ChorusModule; label: string }) {
  const s = m.sweep;
  const W = 300, H = 64;
  const lo = Math.max(1.2, s.delayMs * 0.91 - s.depthMs), hi = s.delayMs * 1.09 + s.depthMs;
  // The legend has its own band at the top; the curves sit below it.
  const Y = (ms: number) => H - 4 - ((ms - lo) / Math.max(0.1, hi - lo)) * (H - 20);
  const lfo = (th: number) => {
    const u = ((th / (2 * Math.PI)) % 1 + 1) % 1;
    const tri = u < 0.25 ? 4 * u : u < 0.75 ? 2 - 4 * u : 4 * u - 4;
    return 0.75 * Math.sin(th) + 0.25 * tri;
  };
  const lines: { d: string; right: boolean; v: number }[] = [];
  for (let v = 0; v < s.voices; v++) {
    const center = s.delayMs * (s.voices > 1 ? 1 + 0.18 * (v / (s.voices - 1) - 0.5) : 1);
    for (const right of [false, true]) {
      const pts: string[] = [];
      for (let i = 0; i <= 120; i++) {
        const th = (4 * Math.PI * i) / 120 + (2 * Math.PI * v) / s.voices + (right ? Math.PI * s.stereo : 0);
        pts.push(`${((i / 120) * W).toFixed(1)},${Y(Math.max(1.2, center + s.depthMs * lfo(th))).toFixed(1)}`);
      }
      lines.push({ d: pts.join(" "), right, v });
    }
  }
  return (
    <svg width={W} height={H} role="img" data-testid="chorus-trace" aria-label={`Chorus delay over two cycles: ${s.voices} voice${s.voices > 1 ? "s" : ""}, ${(s.delayMs - s.depthMs).toFixed(1)} to ${(s.delayMs + s.depthMs).toFixed(1)} ms, ${label}`} style={{ background: "var(--md-bg)", borderRadius: 6 }}>
      {lines.map((x, k) => <polyline key={k} points={x.d} fill="none" stroke="hsl(200 60% 70%)" strokeOpacity={x.right ? 0.6 : 1} strokeDasharray={x.right ? "4 3" : undefined} strokeWidth={1.5} />)}
      <text x={4} y={10} fontSize={9.5} fill="var(--md-text-2)">delay, left solid, right dashed · {label}</text>
    </svg>
  );
}
