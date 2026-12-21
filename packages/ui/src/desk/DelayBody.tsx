// Delay's window (docs/spec/modules/delay.md; build prompt §13; the draft has none, so the layout
// is provisional). Top: Mono, Stereo or Ping-pong and Mix. The hero view draws the repeats over
// time, left above the line and right below, each as tall as its level, so feedback and the cuts'
// reach can be read at a glance. Each side then has its time: in ms, or a tempo note that follows
// the tempo map at the clip. Feedback, Low cut and High cut sit together, the cuts acting inside
// the loop. Every change is one named step; the clip renders again (hatched until it has).
import { auxNode } from "@md/graph";
import { DELAY_DEFAULTS, DELAY_MAX_MS, DELAY_NOTES, setDelay, type DelayModule } from "@md/project";
import type { DelayView } from "./Desk.tsx";
import { rove } from "./BloomBody.tsx";
import { NumberField, STATE_TEXT, type WinProps } from "./windows.tsx";

type Patch = Parameters<typeof setDelay>[3];
const MODES = [
  { id: "mono", name: "Mono" },
  { id: "stereo", name: "Stereo" },
  { id: "pingpong", name: "Ping-pong" },
] as const;

/** The repeats a Delay makes, in order: when (samples), which side, and level (1 is the first),
 *  down to −60 dB. Mono puts every repeat on both sides; Ping-pong alternates from the left. */
export function repeats(mode: DelayModule["mode"], left: number, right: number, feedback: number, until: number): { at: number; side: "both" | "left" | "right"; level: number }[] {
  const out: { at: number; side: "both" | "left" | "right"; level: number }[] = [];
  const keep = (at: number, side: "both" | "left" | "right", level: number) => at <= until && level >= 1e-3 && out.push({ at, side, level });
  if (mode === "mono") for (let k = 0, g = 1; k < 200 && g >= 1e-3; k++, g *= feedback) keep(left * (k + 1), "both", g);
  else if (mode === "stereo") {
    for (let k = 0, g = 1; k < 200 && g >= 1e-3; k++, g *= feedback) {
      keep(left * (k + 1), "left", g);
      keep(right * (k + 1), "right", g);
    }
  } else {
    let at = left;
    for (let k = 0, g = 1; k < 200 && g >= 1e-3; k++, g *= feedback) {
      keep(at, k % 2 === 0 ? "left" : "right", g);
      at += k % 2 === 0 ? right : left;
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

const msWords = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`);

export function DelayBody(p: WinProps & { m: DelayModule }) {
  const t = p.track;
  const m = p.m;
  const v: DelayView | null = p.delayView?.(t.id, m.id) ?? null;
  const st = p.renderState(auxNode(t.id));
  const set = (label: string, patch: Patch) => p.onEdit(`${label} · ${t.name}`, (q) => setDelay(q, t.id, m.id, patch));
  const rate = v?.rate ?? 48_000;
  const ls = v?.left ?? Math.round((m.left.ms * rate) / 1000);
  const rs = v?.right ?? Math.round((m.right.ms * rate) / 1000);
  const W = 560, H = 120, L = 8, R = 8, mid = H / 2 - 6;
  const span = Math.max(rate * 2, Math.min(rate * 8, (m.mode === "mono" ? ls : Math.max(ls, rs)) * 6));
  const reps = repeats(m.mode, ls, rs, m.feedback, span);
  const X = (s: number) => L + (s / span) * (W - L - R);
  const hgt = (g: number) => Math.max(2, (mid - 22) * (1 + (20 * Math.log10(g)) / 60));
  // Each repeat after the first loses a little more to the cuts: drawn as a fading stem.
  const cutWords = [m.lowCutHz ? `below ${m.lowCutHz} Hz` : "", m.highCutHz ? `above ${m.highCutHz >= 1000 ? `${m.highCutHz / 1000} kHz` : `${m.highCutHz} Hz`}` : ""].filter(Boolean).join(" and ");
  const sec = Array.from({ length: Math.floor(span / rate) + 1 }, (_, i) => i);

  const side = (k: "left" | "right") => {
    const s = m[k];
    const label = k === "left" ? (m.mode === "mono" ? "Time" : "Left") : "Right";
    const sideName = k === "left" ? "Left" : "Right";
    const off = k === "right" && m.mode === "mono";
    const samples = k === "left" ? ls : rs;
    const notes = [{ name: "ms", beats: 0 }, ...DELAY_NOTES];
    return (
      <div className="md-panel" data-guide="delay-time" style={{ alignItems: "center", gap: 8, flexWrap: "wrap", opacity: k === "right" && m.mode === "mono" ? 0.5 : 1 }}>
        <b>{label}</b>
        <select aria-label={`${sideName} time follows`} data-testid={`delay-${k}-note`} style={{ minWidth: "10em" }} disabled={off}
          // A digit picks an option here (type-ahead); it never reaches the Deck's set tiers.
          onKeyDown={(e) => { if (!e.metaKey && !e.ctrlKey && e.key !== "Escape") e.stopPropagation(); }} value={notes.findIndex((x) => x.beats === s.beats)}
          onChange={(e) => set(`Delay ${k} time`, { [k]: { beats: notes[Number(e.currentTarget.value)]!.beats } })}>
          {notes.map((x, i) => <option key={x.name} value={i}>{i === 0 ? "in ms" : `${x.name} note`}</option>)}
        </select>
        {s.beats === 0 && !off && <NumberField label="" unit="ms" name={`${sideName} time`} value={s.ms} min={1} max={DELAY_MAX_MS} refuse onCommit={(x) => set(`Delay ${k} time`, { [k]: { ms: x } })} />}
        <small className="md-dim" data-testid={`delay-${k}-words`} style={{ flexBasis: "100%" }}>{msWords((samples / rate) * 1000)}{s.beats > 0 ? `, ${DELAY_NOTES.find((x) => x.beats === s.beats)?.name} at the clip's tempo` : ""}{k === "right" && m.mode === "mono" ? " (Mono uses the left time)" : ""}</small>
      </div>
    );
  };

  return (
    <div className="md-delay">
      <div className="md-panel" style={{ alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <span role="radiogroup" aria-label="Delay mode" data-guide="delay-mode" style={{ display: "inline-flex", gap: 4 }}>
          {MODES.map((x, i, all) => (
            <button key={x.id} role="radio" aria-checked={m.mode === x.id} tabIndex={m.mode === x.id ? 0 : -1} className="md-wb" data-testid={`delay-mode-${x.id}`}
              onKeyDown={(e) => rove(e, all, i, (y) => set("Delay mode", { mode: y.id }))}
              onClick={() => m.mode !== x.id && set("Delay mode", { mode: x.id })}>{x.name}</button>
          ))}
        </span>
        <span data-guide="delay-mix"><NumberField label="Mix" unit="%" name="Delay mix" value={m.mix * 100} min={0} max={100} refuse onCommit={(x) => set("Delay mix", { mix: x / 100 })} /></span>
        <span role="status" data-testid="delay-state" style={{ fontSize: "calc(12px * var(--md-type, 1))", minWidth: 220, color: st === "solid" ? "var(--md-text-2)" : "var(--md-amber)" }}>{st ? STATE_TEXT[st] : ""}</span>
        <span style={{ flex: 1 }} />
        <button className="md-wb" data-testid="delay-reset" onClick={() => set("Reset Delay", { ...DELAY_DEFAULTS, left: { ...DELAY_DEFAULTS.left }, right: { ...DELAY_DEFAULTS.right } })}>Reset all</button>
      </div>
      <figure data-guide="delay-view" style={{ margin: "8px 0 0" }}>
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" data-testid="delay-view" style={{ background: "var(--md-bg)", borderRadius: 6, maxWidth: "100%" }}
          aria-label={`Repeats over time: ${reps.length} down to −60 dB, the first ${msWords((reps[0]?.at ?? 0) / rate * 1000)} after the sound${m.mode === "pingpong" ? ", bouncing left and right" : m.mode === "mono" ? ", the same on both sides" : ""}, each ${Math.round(m.feedback * 100)}% of the last${cutWords ? `, losing what lies ${cutWords} on every pass` : ""}.`}>
          <line x1={L} x2={W - R} y1={mid} y2={mid} stroke="var(--md-line)" />
          {sec.map((s) => (
            <g key={s}>
              <line x1={X(s * rate)} x2={X(s * rate)} y1={8} y2={H - 20} stroke="var(--md-line)" strokeOpacity={0.4} />
              <text x={X(s * rate) + (s === 0 ? 2 : 0)} y={H - 6} fontSize={9.5} textAnchor={s === 0 ? "start" : "middle"} fill="var(--md-text-3)">{s} s</text>
            </g>
          ))}
          <text x={W - R} y={16} fontSize={9.5} textAnchor="end" fill="var(--md-text-3)">repeats: left above, right below, 60 dB tall</text>
          <line x1={X(0)} x2={X(0)} y1={mid - (mid - 12)} y2={mid + (mid - 12)} stroke="var(--md-text-3)" strokeWidth={2} strokeDasharray="2 2" />
          {reps.map((r, i) => {
            const h = hgt(r.level);
            const fade = cutWords ? Math.max(0.35, 1 - i * 0.06) : 1;
            return (
              <g key={i} data-testid="delay-repeat" opacity={fade}>
                {r.side !== "right" && <line x1={X(r.at)} x2={X(r.at)} y1={mid} y2={mid - h} stroke="hsl(262 60% 72%)" strokeWidth={3} />}
                {r.side !== "left" && <line x1={X(r.at)} x2={X(r.at)} y1={mid} y2={mid + h} stroke="hsl(262 40% 60%)" strokeWidth={3} strokeDasharray={r.side === "right" ? "3 2" : undefined} />}
              </g>
            );
          })}
        </svg>
      </figure>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 8 }}>
        {side("left")}
        {side("right")}
      </div>
      <div className="md-panel" data-guide="delay-feedback" style={{ gap: 12, alignItems: "center", marginTop: 8, flexWrap: "wrap" }}>
        <NumberField label="Feedback" unit="%" value={m.feedback * 100} min={0} max={90} refuse onCommit={(x) => set("Delay feedback", { feedback: x / 100 })} />
        <NumberField label="Low cut" unit="Hz" name="Low cut, 0 is off" value={m.lowCutHz} min={0} max={2000} refuse onCommit={(x) => set("Delay low cut", { lowCutHz: x })} />
        <NumberField label="High cut" unit="Hz" name="High cut, 0 is off" value={m.highCutHz} min={0} max={20000} refuse onCommit={(x) => set("Delay high cut", { highCutHz: x })} />
        <small className="md-dim">The cuts act inside the loop: the first echo is whole, each repeat after it loses a little more{cutWords ? ` ${cutWords}` : ""}. 0 turns a cut off.</small>
      </div>
    </div>
  );
}
