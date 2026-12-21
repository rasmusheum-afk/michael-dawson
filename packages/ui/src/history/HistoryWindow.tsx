// The History window (Y) (draft pp. 34–35; docs/spec/panels/history.md): a large floating
// window, one menu at a time (owner's notes, 2026-12-10), moved by its header; edits newest first, each with a switch, its label, a category badge, its number and
// how long ago it happened; on hover, a button that goes back to just before it. In order, By
// kind or By channel; category filters; a note line saying what the last switch did.
import { useEffect, useRef, useState } from "react";
import type { Category, Entry } from "@md/project";
import { frameFor, useMovable } from "../desk/movable.ts";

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
  const [frame] = useState(() => frameFor("history"));
  const mv = useMovable(() => ({ x: frame.x, y: frame.y }));
  const box = useRef<HTMLElement>(null);
  // Focus moves into the window as it opens, so Esc closes it and the arrows move it; closing it
  // from inside gives focus back to the History button.
  useEffect(() => box.current?.focus(), []);
  const close = () => {
    const inside = box.current?.contains(document.activeElement) ?? false;
    props.onClose();
    if (inside) requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-guide="history"]')?.focus());
  };
  const listed = props.entries.map((e, i) => ({ e, n: i + 1 })).filter((x) => x.e.listed);
  const shown = listed.filter((x) => filter.length === 0 || filter.includes(x.e.category)).reverse();

  const groups: { title: string; rows: typeof shown }[] =
    order === "order"
      ? [{ title: "", rows: shown }]
      : order === "kind"
        ? CATEGORIES.map((c) => ({ title: c, rows: shown.filter((x) => x.e.category === c) })).filter((g) => g.rows.length > 0)
        : [...new Set(shown.flatMap((x) => x.e.channels))].map((ch) => ({ title: props.channelName(ch), rows: shown.filter((x) => x.e.channels.includes(ch)) }));

  return (
    <section
      role="dialog"
      aria-label="History"
      data-guide="history-window"
      data-testid="history"
      ref={box}
      className="md-glass md-history"
      tabIndex={-1}
      onKeyDownCapture={mv.moveKey}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          close();
        }
      }}
      style={{ background: "rgba(50, 29, 49, 0.97)", position: "fixed", left: mv.pos.x, top: mv.pos.y, width: frame.w, maxWidth: "calc(100vw - 16px)", height: "min(80vh, 760px)", maxHeight: `calc(100vh - ${Math.max(8, Math.round(mv.pos.y) + 8)}px)`, display: "flex", flexDirection: "column", border: "1px solid var(--md-line)", borderRadius: 14, zIndex: 30, boxShadow: "0 24px 60px rgba(20, 6, 19, 0.6)", outline: "none" }}
    >
      <header {...mv.header} title="Drag to move the window (⌥⇧ and the arrows move it too)" data-guide="window" style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 14px", cursor: "grab", touchAction: "none", userSelect: "none", borderBottom: "1px solid var(--md-line)" }}>
        <strong style={{ font: "400 calc(20px * var(--md-type, 1))/1 var(--md-serif)" }}>History</strong>
        <span style={{ color: "var(--md-text-3)", fontSize: "calc(11.5px * var(--md-type, 1))" }}>{listed.length} edits</span>
        <button className="md-btn" style={{ marginLeft: "auto", padding: "2px 8px" }} onClick={close} aria-label="Close History">Close</button>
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
            <button key={c} aria-pressed={on} onClick={() => setFilter(on ? filter.filter((x) => x !== c) : [...filter, c])} style={{ font: "calc(11px * var(--md-type, 1)) var(--md-sans)", color: "var(--md-text)", background: on ? BADGE[c] : "transparent", border: `1px solid ${BADGE[c]}`, borderRadius: 999, padding: "1px 8px", cursor: "pointer" }}>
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
              <div style={{ display: "flex", alignItems: "center", padding: "6px 10px 2px", color: "var(--md-text-2)", fontSize: "calc(11.5px * var(--md-type, 1))" }}>
                <span>{g.title}</span>
                <button className="md-btn" style={{ marginLeft: "auto", padding: "0 6px", fontSize: "calc(11px * var(--md-type, 1))" }} onClick={() => props.onSwitchMany(g.rows.map((r) => r.e.id), g.rows.every((r) => props.isOff(r.e.id)))}>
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
                      <span style={{ fontSize: "calc(10.5px * var(--md-type, 1))", color: "var(--md-text-3)" }}>
                        <span style={{ display: "inline-block", width: 7, height: 7, borderRadius: 4, background: BADGE[e.category], marginRight: 4 }} aria-hidden />
                        {e.category} · #{n} · {ago(props.now - e.time)}
                      </span>
                    </span>
                    <button className="md-btn md-history-back" style={{ padding: "1px 6px", fontSize: "calc(11px * var(--md-type, 1))" }} onClick={() => props.onBackTo(e.id)} aria-label={`Go back to just before ${e.label}`} title="Undo this edit and everything after it. ⇧⌘Z steps forward again.">
                      Back to here
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
      </div>
      <p data-testid="history-note" aria-live="polite" style={{ margin: 0, padding: "6px 10px", borderTop: "1px solid var(--md-line)", color: "var(--md-text-2)", fontSize: "calc(11.5px * var(--md-type, 1))", minHeight: 16 }}>{props.note}</p>
    </section>
  );
}
