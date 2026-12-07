// The Guide's card, its bar, the shortcut sheet and the tour card (draft p. 37; build prompt §9).
import { useEffect, useState } from "react";
import { SHORTCUTS, TOUR } from "./entries.ts";
import type { Help } from "./resolve.ts";

export interface GuideCardProps {
  readonly help: Help | null;
  /** At the top when the pointer is in the lower 45% of the window, else at the bottom. */
  readonly top: boolean;
  readonly tourOpen: boolean;
  onSheet(): void;
  onTour(): void;
  onClose(): void;
}

/** The Guide bar (under the transport) and the card at the right edge. */
export function GuideCard(p: GuideCardProps) {
  const h = p.help;
  return (
    <>
      <div className="md-guide-bar md-glass" role="toolbar" aria-label="Guide" data-guide="guide-bar">
        <span>Guide is on: point at anything.</span>
        <button className="md-btn" onClick={p.onSheet} aria-keyshortcuts="?">Shortcuts</button>
        <button className="md-btn" onClick={p.onTour} aria-pressed={p.tourOpen}>Tour</button>
        <button className="md-btn" onClick={p.onClose} aria-keyshortcuts="H">Close</button>
      </div>
      <aside className={`md-guide-card md-glass ${p.top ? "md-top" : "md-bottom"}`} role="note" aria-live="polite" aria-label="Guide card" data-testid="guide-card" data-entry={h ? (h.key ?? "label") : ""}>
        {h ? (
          <>
            <h2>{h.entry.name}</h2>
            {h.label && <p className="md-guide-label">{h.label}</p>}
            <p>{h.entry.does}</p>
            {h.entry.keys && h.entry.keys.length > 0 && (
              <ul className="md-guide-keys" aria-label="Keys">{h.entry.keys.map((k) => <li key={k}>{k}</li>)}</ul>
            )}
            {h.entry.tip && <p className="md-guide-tip">{h.entry.tip}</p>}
          </>
        ) : (
          <p>Point at anything, or move the keyboard focus to it, to see what it is and what it does.</p>
        )}
      </aside>
    </>
  );
}

export interface ShortcutSheetProps {
  onClose(): void;
}

/** ?: the keys, in groups, with a search field that filters by key or word. */
export function ShortcutSheet(p: ShortcutSheetProps) {
  const [q, setQ] = useState("");
  // Where focus was before the sheet opened (read before the search field takes it).
  const [back] = useState<Element | null>(() => document.activeElement);
  useEffect(() => {
    return () => {
      const el = back as HTMLElement | null;
      if (el && el.isConnected && typeof el.focus === "function") el.focus();
    };
  }, []);
  const needle = q.trim().toLowerCase();
  const groups = SHORTCUTS.map((g) => ({ ...g, keys: g.keys.filter(([k, d]) => !needle || k.toLowerCase().includes(needle) || d.toLowerCase().includes(needle) || g.group.toLowerCase().includes(needle)) })).filter((g) => g.keys.length > 0);
  return (
    <div className="md-sheet-back" onPointerDown={(e) => { if (e.target === e.currentTarget) p.onClose(); }}>
      <div
        className="md-sheet md-glass"
        role="dialog"
        aria-modal="true"
        aria-label="Shortcut sheet"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            p.onClose();
          }
        }}
      >
        <header>
          <b>Shortcuts</b>
          <input autoFocus type="search" aria-label="Search shortcuts" placeholder="Search by key or word" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="md-wb" aria-label="Close shortcut sheet" onClick={p.onClose}>×</button>
        </header>
        <div className="md-sheet-body">
          {groups.length === 0 && <p>No key matches “{q}”.</p>}
          {groups.map((g) => (
            <section key={g.group} aria-label={g.group}>
              <h3>{g.group}</h3>
              <dl>
                {g.keys.map(([k, d]) => (
                  <div key={k + d}><dt><kbd>{k}</kbd></dt><dd>{d}</dd></div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

export interface TourCardProps {
  readonly done: ReadonlySet<number>;
  readonly current: number;
  onStep(n: number): void;
  onSetUp(n: number): void;
  onClose(): void;
}

/** The tour card under the transport: one step at a time, marked done by the feature itself. */
export function TourCard(p: TourCardProps) {
  const [all, setAll] = useState(false);
  const step = TOUR.find((s) => s.n === p.current) ?? TOUR[0]!;
  const available = TOUR.filter((s) => s.available);
  const finished = available.every((s) => p.done.has(s.n));
  const next = () => {
    const later = TOUR.filter((s) => s.n > step.n && s.available);
    p.onStep((later[0] ?? available[0] ?? step).n);
  };
  return (
    <section className="md-tour md-glass" aria-label="Tour" data-guide="tour">
      <header>
        <b>Tour</b>
        <span className="md-state" data-testid="tour-count">{available.filter((s) => p.done.has(s.n)).length} of {available.length} built steps done</span>
        <span style={{ flex: 1 }} />
        <button className="md-btn" onClick={() => setAll(!all)} aria-pressed={all}>All steps</button>
        <button className="md-wb" aria-label="Close tour" onClick={p.onClose}>×</button>
      </header>
      {all ? (
        <ol className="md-tour-list">
          {TOUR.map((s) => (
            <li key={s.n} className={p.done.has(s.n) ? "md-done" : s.available ? "" : "md-later"}>
              <button className="md-linkish" disabled={!s.available} onClick={() => { p.onStep(s.n); setAll(false); }}>
                {s.n}. {s.step}
              </button>
              <span className="md-state">{p.done.has(s.n) ? " done" : s.available ? "" : " arrives with its feature"}</span>
            </li>
          ))}
        </ol>
      ) : (
        <div data-testid="tour-step">
          <p><b>{step.n}. {step.step}</b>{p.done.has(step.n) ? <span className="md-state"> · done</span> : null}</p>
          <p className="md-guide-label">Sets up: {step.setsUp}. Teaches: {step.teaches}.</p>
          {finished && <p role="status">Every step built so far is done.</p>}
          <div style={{ display: "flex", gap: 8 }}>
            <button className="md-btn" disabled={!step.available} onClick={() => p.onSetUp(step.n)}>Set it up</button>
            <button className="md-btn" onClick={next}>Skip</button>
          </div>
        </div>
      )}
    </section>
  );
}
