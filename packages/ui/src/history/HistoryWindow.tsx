// The History window (Y) (draft pp. 34–35; docs/spec/panels/history.md): a 340 px floating
// window, edits newest first, each with a switch, its label, a category badge, its number and
// how long ago it happened; on hover, a button that goes back to just before it. In order, By
// kind or By channel; category filters; a note line saying what the last switch did.
import { useRef, useState, type PointerEvent as RPointerEvent } from "react";
import type { Category, Entry } from "@md/project";

export interface HistoryWindowProps {
  readonly entries: readonly Entry[];
  readonly isOff: (id: string) => boolean;
  readonly channelName: (id: string) => string;
  readonly note: string;
  readonly now: number;
  onSwitch(id: string, on: boolean): void;
  onSwitchMany(ids: readonly string[], on: boolean): void;
  onBackTo(id: string): void;
  onClose(): void;
}

const CATEGORIES: readonly Category[] = ["Edits", "Timing", "Takes", "Fades & level", "Crossfades", "Groups"];
const BADGE: Record<Category, string> = {
  Edits: "var(--md-blue)",
  Timing: "var(--md-teal)",
  Takes: "var(--md-pink)",
  "Fades & level": "var(--md-orange)",
  Crossfades: "var(--md-purple)",
  Groups: "var(--md-gold)",
};

function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

type Order = "order" | "kind" | "channel";

export function HistoryWindow(props: HistoryWindowProps) {
  const [order, setOrder] = useState<Order>("order");
  const [filter, setFilter] = useState<readonly Category[]>([]);
  const [pos, setPos] = useState<{ top: number; right: number }>({ top: 96, right: 18 });
  const dragFrom = useRef<{ x: number; y: number; top: number; right: number } | null>(null);
  const listed = props.entries.map((e, i) => ({ e, n: i + 1 })).filter((x) => x.e.listed);
  const shown = listed.filter((x) => filter.length === 0 || filter.includes(x.e.category)).reverse();

  const groups: { title: string; rows: typeof shown }[] =
    order === "order"
      ? [{ title: "", rows: shown }]
      : order === "kind"
        ? CATEGORIES.map((c) => ({ title: c, rows: shown.filter((x) => x.e.category === c) })).filter((g) => g.rows.length > 0)
        : [...new Set(shown.flatMap((x) => x.e.channels))].map((ch) => ({ title: props.channelName(ch), rows: shown.filter((x) => x.e.channels.includes(ch)) }));

  function onTitleDown(e: RPointerEvent) {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    dragFrom.current = { x: e.clientX, y: e.clientY, ...pos };
  }
  function onTitleMove(e: RPointerEvent) {
    const d = dragFrom.current;
    if (d) setPos({ top: Math.max(0, d.top + e.clientY - d.y), right: Math.max(0, d.right - (e.clientX - d.x)) });
  }

  return (
    <section
      role="dialog"
      aria-label="History"
      data-guide="history-window"
      data-testid="history"
      className="md-glass"
      style={{ background: "rgba(50, 29, 49, 0.97)", position: "fixed", top: pos.top, right: pos.right, width: 340, maxHeight: "72vh", display: "flex", flexDirection: "column", border: "1px solid var(--md-line)", borderRadius: 12, zIndex: 20, boxShadow: "0 12px 40px rgba(20, 6, 19, 0.6)" }}
    >
      <header onPointerDown={onTitleDown} onPointerMove={onTitleMove} onPointerUp={() => (dragFrom.current = null)} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 10px", cursor: "move", borderBottom: "1px solid var(--md-line)" }}>
        <strong style={{ fontSize: 13 }}>History</strong>
        <span style={{ color: "var(--md-text-3)", fontSize: 11.5 }}>{listed.length} edits</span>
        <button className="md-btn" style={{ marginLeft: "auto", padding: "2px 8px" }} onClick={props.onClose} aria-label="Close History">Close</button>
      </header>
      <div style={{ display: "flex", gap: 4, padding: "6px 10px", flexWrap: "wrap" }} role="group" aria-label="Order">
        {(["order", "kind", "channel"] as const).map((o) => (
          <button key={o} className="md-btn" aria-pressed={order === o} style={{ padding: "2px 8px", background: order === o ? "var(--md-surface-3)" : undefined }} onClick={() => setOrder(o)}>
            {o === "order" ? "In order" : o === "kind" ? "By kind" : "By channel"}
          </button>
        ))}
      </div>
      <div style={{ display: "flex", gap: 4, padding: "0 10px 6px", flexWrap: "wrap" }} role="group" aria-label="Filter by category">
        {CATEGORIES.map((c) => {
          const on = filter.includes(c);
          return (
            <button key={c} aria-pressed={on} onClick={() => setFilter(on ? filter.filter((x) => x !== c) : [...filter, c])} style={{ font: "11px var(--md-sans)", color: "var(--md-text)", background: on ? BADGE[c] : "transparent", border: `1px solid ${BADGE[c]}`, borderRadius: 999, padding: "1px 8px", cursor: "pointer" }}>
              {c}
            </button>
          );
        })}
      </div>
      <div style={{ overflowY: "auto", flex: 1 }}>
        {shown.length === 0 && <p style={{ color: "var(--md-text-3)", padding: "8px 12px", margin: 0 }}>No edits yet.</p>}
        {groups.map((g) => (
          <div key={g.title || "all"}>
            {g.title && (
              <div style={{ display: "flex", alignItems: "center", padding: "6px 10px 2px", color: "var(--md-text-2)", fontSize: 11.5 }}>
                <span>{g.title}</span>
                <button className="md-btn" style={{ marginLeft: "auto", padding: "0 6px", fontSize: 11 }} onClick={() => props.onSwitchMany(g.rows.map((r) => r.e.id), g.rows.every((r) => props.isOff(r.e.id)))}>
                  {g.rows.every((r) => props.isOff(r.e.id)) ? "Switch all on" : "Switch all off"}
                </button>
              </div>
            )}
            <ol style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {g.rows.map(({ e, n }) => {
                const off = props.isOff(e.id);
                return (
                  <li key={e.id} className="md-history-row" data-testid="history-row" style={{ display: "grid", gridTemplateColumns: "auto 1fr auto", alignItems: "center", gap: 8, padding: "4px 10px" }}>
                    <input type="checkbox" role="switch" checked={!off} aria-label={`${off ? "Switch on" : "Switch off"}: ${e.label}`} onChange={() => props.onSwitch(e.id, off)} />
                    <span style={{ minWidth: 0 }}>
                      <span style={{ textDecoration: off ? "line-through" : "none", color: off ? "var(--md-text-3)" : "var(--md-text)" }}>{e.label}</span>
                      <br />
                      <span style={{ fontSize: 10.5, color: "var(--md-text-3)" }}>
                        <span style={{ display: "inline-block", width: 7, height: 7, borderRadius: 4, background: BADGE[e.category], marginRight: 4 }} aria-hidden />
                        {e.category} · #{n} · {ago(props.now - e.time)}
                      </span>
                    </span>
                    <button className="md-btn md-history-back" style={{ padding: "1px 6px", fontSize: 11 }} onClick={() => props.onBackTo(e.id)} aria-label={`Go back to just before ${e.label}`} title="Undo this edit and everything after it. ⇧⌘Z steps forward again.">
                      Back to here
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
      </div>
      <p data-testid="history-note" aria-live="polite" style={{ margin: 0, padding: "6px 10px", borderTop: "1px solid var(--md-line)", color: "var(--md-text-2)", fontSize: 11.5, minHeight: 16 }}>{props.note}</p>
    </section>
  );
}
