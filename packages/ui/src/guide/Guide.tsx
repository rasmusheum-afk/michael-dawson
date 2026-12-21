// The Guide's card, its bar, the shortcut sheet and the tour card (draft p. 37; build prompt §9).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { EXAMPLE_TOUR, GUIDE, SHORTCUTS, TOUR, type GuideEntry } from "./entries.ts";
import { FAQ, FAQ_TOPICS, faqFor, searchFaq, type FaqArticle } from "./faq.ts";
import { brief, hasMore, type Help } from "./resolve.ts";
import { searchPlaces, type Found, type SearchPlace } from "./search.ts";
import { termOf, termsIn, type Term } from "./terms.ts";

export interface GuideCardProps {
  readonly help: Help | null;
  /** Where the card opens: by the pointer, or (x null) beside the control with the focus at y. */
  readonly anchor: { readonly x: number | null; readonly y: number } | null;
  readonly tourOpen: boolean;
  onSheet(): void;
  onTour(): void;
  onFaq(): void;
  onClose(): void;
}

/** How far the card keeps from the pointer, and from the window's edges, in px. */
const CARD_GAP = 18;
const CARD_EDGE = 8;

/** Where the card goes for a pointer at (x, y): below and to the right of it, or to the left or
 *  above where the window ends, so it never covers the pointer (owner's notes, 2026-12-19: H
 *  brings up the text where the cursor is). With no x (the keyboard focus) it keeps to the right
 *  edge, beside the control's height. */
export function cardPlace(x: number | null, y: number, w: number, h: number, vw: number, vh: number): { left: number; top: number; above: boolean } {
  let left = x === null ? vw - w - 16 : x + CARD_GAP;
  if (x !== null && left + w > vw - CARD_EDGE) left = x - CARD_GAP - w;
  left = Math.max(CARD_EDGE, left);
  let top = y + CARD_GAP;
  let above = false;
  if (top + h > vh - CARD_EDGE) {
    top = y - CARD_GAP - h;
    above = true;
  }
  return { left, top: Math.max(CARD_EDGE, top), above };
}

/** The Guide bar (at the top right) and the card by the pointer. */
export function GuideCard(p: GuideCardProps) {
  const h = p.help;
  const card = useRef<HTMLElement>(null);
  const last = useRef(p.anchor);
  const place = (x: number | null, y: number) => {
    const el = card.current;
    if (!el) return;
    const q = cardPlace(x, y, el.offsetWidth, el.offsetHeight, window.innerWidth, window.innerHeight);
    el.style.left = `${q.left}px`;
    el.style.top = `${q.top}px`;
    el.classList.toggle("md-top", q.above);
    el.classList.toggle("md-bottom", !q.above);
  };
  // Placed as it opens and whenever its text changes (its size does too)…
  useLayoutEffect(() => {
    if (p.anchor) last.current = p.anchor;
    const a = last.current;
    place(a ? a.x : null, a ? a.y : window.innerHeight);
  });
  // …and it follows the pointer, without drawing the page again.
  useEffect(() => {
    const move = (e: PointerEvent) => {
      last.current = { x: e.clientX, y: e.clientY };
      place(e.clientX, e.clientY);
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => window.removeEventListener("pointermove", move);
  }, []);
  // An entry with more keys than the card shows opens on its whole entry, where every key is.
  const more = h && (h.entry.keys?.length ?? 0) > cardKeys() ? null : faqFor(h?.key ?? null);
  return (
    <>
      <div className="md-guide-bar md-glass" role="toolbar" aria-label="Guide" data-guide="guide-bar">
        <span>Guide is on: point at anything.</span>
        <button className="md-btn" onClick={p.onFaq} aria-keyshortcuts="Shift+H" data-testid="guide-faq">Help and FAQ</button>
        <button className="md-btn" onClick={p.onSheet} aria-keyshortcuts="?">Shortcuts</button>
        <button className="md-btn" onClick={p.onTour} aria-pressed={p.tourOpen}>Tour</button>
        <button className="md-btn" onClick={p.onClose} aria-keyshortcuts="H">Close</button>
      </div>
      <aside ref={card} className="md-guide-card md-glass md-bottom" role="note" aria-live="polite" aria-label="Guide card" data-testid="guide-card" data-entry={h ? (h.key ?? "label") : ""}>
        {h ? (
          <>
            <h2>{h.entry.name}</h2>
            {h.label && <p className="md-guide-label">{h.label}</p>}
            {/* Short by design (owner's list, 2026-12-20): one line on what it is; the whole
                entry is one key away in Help. */}
            <p data-testid="guide-brief">{brief(h.entry)}</p>
            {cardTerm(h.entry) && <p className="md-guide-term" data-testid="guide-term"><b>{cardTerm(h.entry)!.term}</b> in Michael Dawson: {cardTerm(h.entry)!.lead}</p>}
            {h.entry.keys && h.entry.keys.length > 0 && (
              // The keys (owner's list for version 8: "Always detail relevant short-cuts in H"): the
              // first six here, every one in Help, one key away. The card cannot scroll.
              <ul className="md-guide-keys" aria-label="Keys">
                {h.entry.keys.slice(0, cardKeys()).map((k) => <li key={k}>{k}</li>)}
                {h.entry.keys.length > cardKeys() && <li className="md-guide-keys-more" data-testid="guide-more-keys">{h.entry.keys.length - cardKeys()} more keys: ⇧H</li>}
              </ul>
            )}
            {h.section && <p className="md-guide-label" data-testid="guide-section">In {h.section.name}: {h.section.brief}</p>}
            {more ? <p className="md-guide-more" data-testid="guide-more">More in Help: “{more.q}” <kbd>⇧H</kbd></p> : hasMore(h.entry) ? <p className="md-guide-more">The full entry in Help <kbd>⇧H</kbd></p> : null}
          </>
        ) : (
          <p>Point at anything, or move the keyboard focus to it, to see what it is and what it does. <kbd>⇧H</kbd> opens Help and FAQ.</p>
        )}
      </aside>
    </>
  );
}

export interface FaqWindowProps {
  /** The article to open on (from the Guide card under the pointer), or null for the first. */
  readonly start: string | null;
  onClose(): void;
}

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9♯#+]+/).filter(Boolean);

/** The Guide's own entries that match a search: every word in the name or the text. */
function searchGuide(query: string): { key: string; entry: GuideEntry }[] {
  const q = words(query);
  if (q.length === 0) return [];
  const out: { key: string; entry: GuideEntry; s: number }[] = [];
  for (const [key, entry] of Object.entries(GUIDE)) {
    const name = entry.name.toLowerCase();
    const text = `${entry.does} ${(entry.keys ?? []).join(" ")} ${entry.tip ?? ""}`.toLowerCase();
    let s = 0;
    let all = true;
    for (const w of q) {
      if (name.includes(w)) s += 3;
      else if (text.includes(w)) s += 1;
      else all = false;
    }
    if (all) out.push({ key, entry, s });
  }
  // One card per name: several zones share a name (the lower half of a clip).
  const seen = new Set<string>();
  return out.sort((a, b) => b.s - a.s).filter((x) => (seen.has(x.entry.name) ? false : (seen.add(x.entry.name), true))).slice(0, 8);
}

/** Help and FAQ (⇧H): a search field over every article and every Guide card, the articles by
 *  topic, and the one picked. Esc closes it and the focus goes back where it was. */
export function FaqWindow(p: FaqWindowProps) {
  const [q, setQ] = useState("");
  // `start` names an article, or "guide:<key>" for a Guide card's whole entry (⇧H from the card).
  const [pick, setPick] = useState<{ kind: "faq"; id: string } | { kind: "guide"; key: string }>(() => (p.start?.startsWith("guide:") && GUIDE[p.start.slice(6)] ? { kind: "guide", key: p.start.slice(6) } : { kind: "faq", id: p.start && FAQ.some((a) => a.id === p.start) ? p.start : FAQ[0]!.id }));
  const [back] = useState<Element | null>(() => document.activeElement);
  const field = useRef<HTMLInputElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  useEffect(() => {
    field.current?.focus();
    return () => {
      const el = back as HTMLElement | null;
      if (el && el.isConnected && typeof el.focus === "function") el.focus();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const found = useMemo(() => searchFaq(q), [q]);
  const cards = useMemo(() => searchGuide(q), [q]);
  const searching = q.trim() !== "";
  // What ↑ ↓ step through: the articles found, then the cards.
  const list: ({ kind: "faq"; id: string } | { kind: "guide"; key: string })[] = searching ? [...found.map((a) => ({ kind: "faq" as const, id: a.id })), ...cards.map((c) => ({ kind: "guide" as const, key: c.key }))] : FAQ.map((a) => ({ kind: "faq" as const, id: a.id }));
  const at = list.findIndex((x) => (x.kind === "faq" && pick.kind === "faq" ? x.id === pick.id : x.kind === "guide" && pick.kind === "guide" ? x.key === pick.key : false));
  const open = (x: (typeof list)[number]) => {
    setPick(x);
    pane.current?.scrollTo?.({ top: 0 });
  };
  const art = pick.kind === "faq" ? (FAQ.find((a) => a.id === pick.id) ?? null) : null;
  const card = pick.kind === "guide" ? (GUIDE[pick.key] ?? null) : null;
  const item = (x: (typeof list)[number], label: string, sub?: string) => {
    const on = pick.kind === x.kind && (x.kind === "faq" ? pick.kind === "faq" && pick.id === x.id : pick.kind === "guide" && pick.key === x.key);
    return (
      <li key={x.kind === "faq" ? x.id : `g:${x.key}`}>
        <button type="button" className={`md-faq-item${on ? " md-on" : ""}`} aria-current={on ? "true" : undefined} data-testid={x.kind === "faq" ? `faq-item-${x.id}` : `faq-card-${x.key}`} onClick={() => open(x)}>
          {label}{sub && <span className="md-faq-sub">{sub}</span>}
        </button>
      </li>
    );
  };
  return (
    <div className="md-sheet-back" onPointerDown={(e) => { if (e.target === e.currentTarget) p.onClose(); }}>
      <div
        className="md-sheet md-faq md-glass"
        role="dialog"
        aria-modal="true"
        aria-label="Help and FAQ"
        data-guide="faq"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            if (q && e.target === field.current) setQ("");
            else p.onClose();
          }
        }}
      >
        <header>
          <b>Help and FAQ</b>
          <input
            ref={field}
            type="search"
            aria-label="Search help"
            data-testid="faq-search"
            placeholder="Search: fade, glide, binaural, undo…"
            value={q}
            onChange={(e) => {
              const v = e.target.value;
              setQ(v);
              const first = searchFaq(v)[0];
              const firstCard = searchGuide(v)[0];
              if (v.trim() && first) setPick({ kind: "faq", id: first.id });
              else if (v.trim() && firstCard) setPick({ kind: "guide", key: firstCard.key });
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                if (list.length === 0) return;
                const j = at < 0 ? 0 : (at + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length;
                open(list[j]!);
              } else if (e.key === "Enter") {
                e.preventDefault();
                pane.current?.focus();
              }
            }}
          />
          <button className="md-wb" aria-label="Close Help and FAQ" onClick={p.onClose}>×</button>
        </header>
        <div className="md-faq-body">
          <nav className="md-faq-nav" aria-label={searching ? "Search results" : "Articles by topic"}>
            {searching ? (
              <>
                <p className="md-faq-count" role="status" data-testid="faq-count">{found.length + cards.length === 0 ? `Nothing matches “${q.trim()}”. Try fewer or other words, or press H and point at the control.` : `${found.length} article${found.length === 1 ? "" : "s"}${cards.length ? ` and ${cards.length} control${cards.length === 1 ? "" : "s"}` : ""} for “${q.trim()}”`}</p>
                {found.length > 0 && <ul>{found.map((a) => item({ kind: "faq", id: a.id }, a.q, a.topic))}</ul>}
                {cards.length > 0 && (
                  <>
                    <h3>Controls</h3>
                    <ul>{cards.map((c) => item({ kind: "guide", key: c.key }, c.entry.name))}</ul>
                  </>
                )}
              </>
            ) : (
              FAQ_TOPICS.map((t) => (
                <section key={t} aria-label={t}>
                  <h3>{t}</h3>
                  <ul>{FAQ.filter((a) => a.topic === t).map((a) => item({ kind: "faq", id: a.id }, a.q))}</ul>
                </section>
              ))
            )}
          </nav>
          <div className="md-faq-pane" ref={pane} tabIndex={-1} data-testid="faq-article" aria-live="polite">
            {art && <Article a={art} onOpen={(id) => open({ kind: "faq", id })} />}
            {card && (
              <article>
                <p className="md-faq-topic">Control</p>
                <h2>{card.name}</h2>
                {hasMore(card) && <p className="md-faq-lead" data-testid="faq-lead">{brief(card)}</p>}
                <p className={hasMore(card) ? undefined : "md-faq-lead"}>{card.does}</p>
                {card.keys && card.keys.length > 0 && <ul className="md-guide-keys" aria-label="Keys">{card.keys.map((k) => <li key={k}>{k}</li>)}</ul>}
                {card.tip && <p className="md-guide-tip">{card.tip}</p>}
                <WordsHere terms={termOf(card.name) ? [termOf(card.name)!, ...termsIn(`${card.name}. ${card.does}`, 2, termOf(card.name)!.id)] : termsIn(`${card.name}. ${card.does} ${card.tip ?? ""}`, 3)} />
                {pick.kind === "guide" && faqFor(pick.key) && (
                  <p>More: <button type="button" className="md-linkish" onClick={() => open({ kind: "faq", id: faqFor(pick.key)!.id })}>{faqFor(pick.key)!.q}</button></p>
                )}
              </article>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Article({ a, onOpen }: { a: FaqArticle; onOpen(id: string): void }) {
  return (
    <article>
      <p className="md-faq-topic">{a.topic}</p>
      <h2>{a.q}</h2>
      {/* A lead paragraph, then the body (owner's list for version 8). */}
      {a.a.map((x, i) => <p key={i} className={i === 0 ? "md-faq-lead" : undefined}>{x}</p>)}
      {a.steps && a.steps.length > 0 && (
        <>
          <h3>Step by step</h3>
          <ol>{a.steps.map((x) => <li key={x}>{x}</li>)}</ol>
        </>
      )}
      {a.keys && a.keys.length > 0 && (
        <>
          <h3>Keys</h3>
          <ul className="md-guide-keys" aria-label="Keys">{a.keys.map((k) => <li key={k}>{k}</li>)}</ul>
        </>
      )}
      {a.see && a.see.length > 0 && (
        <>
          <h3>Related</h3>
          <ul className="md-faq-see">
            {a.see.map((id) => {
              const r = FAQ.find((x) => x.id === id);
              return r ? <li key={id}><button type="button" className="md-linkish" onClick={() => onOpen(id)}>{r.q}</button></li> : null;
            })}
          </ul>
        </>
      )}
    </article>
  );
}

export interface ShortcutSheetProps {
  onClose(): void;
  /** Version 8: one search for everything: channels, lanes, module settings and actions. */
  readonly index?: readonly Found[];
  onGo?(place: SearchPlace): void;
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
  const places = useMemo(() => (p.index ? searchPlaces(p.index, q) : []), [p.index, q]);
  const go = (f: Found) => {
    p.onClose();
    p.onGo?.(f.place);
  };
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
          <input autoFocus type="search" aria-label="Search everything" data-testid="sheet-search" placeholder="Search keys, channels, settings, actions" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && places[0]) { e.preventDefault(); go(places[0]); } }} />
          <button className="md-wb" aria-label="Close shortcut sheet" onClick={p.onClose}>×</button>
        </header>
        <div className="md-sheet-body">
          {places.length > 0 && (
            <section aria-label="Places" data-testid="sheet-places" data-guide="sheet-places">
              <h3>Go to <span className="md-dim" style={{ fontWeight: 400 }}>(Enter takes the first)</span></h3>
              <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {places.map((f, i) => (
                  <li key={`${f.label}${i}`}><button type="button" className="md-linkish" onClick={() => go(f)}>{f.label}</button> <span className="md-dim">{f.detail}</span></li>
                ))}
              </ul>
            </section>
          )}
          {groups.length === 0 && places.length === 0 && <p>Nothing matches “{q}”.</p>}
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

/** The tour card under the transport: one step at a time, marked done by the feature itself.
 *  Only the steps whose feature is built are shown, counted from 1 (Nielsen review of revision
 *  4, H10: the tour opened at "13" of two built steps). */
export function TourCard(p: TourCardProps) {
  const [all, setAll] = useState(false);
  const available = TOUR.filter((s) => s.available);
  const step = available.find((s) => s.n === p.current) ?? available[0] ?? TOUR[0]!;
  const at = available.indexOf(step) + 1;
  const finished = available.every((s) => p.done.has(s.n));
  const next = () => {
    const later = available.filter((s) => s.n > step.n);
    p.onStep((later[0] ?? available[0] ?? step).n);
  };
  return (
    <section className="md-tour md-glass" aria-label="Tour" data-guide="tour">
      <header>
        <b>Tour</b>
        <span className="md-state" data-testid="tour-count">{available.filter((s) => p.done.has(s.n)).length} of {available.length} steps done</span>
        <span style={{ flex: 1 }} />
        <button className="md-btn" onClick={() => setAll(!all)} aria-pressed={all}>All steps</button>
        <button className="md-wb" aria-label="Close tour" onClick={p.onClose}>×</button>
      </header>
      {all ? (
        <ol className="md-tour-list">
          {available.map((s) => (
            <li key={s.n} className={p.done.has(s.n) ? "md-done" : ""}>
              <button className="md-linkish" onClick={() => { p.onStep(s.n); setAll(false); }}>
                {s.step}
              </button>
              <span className="md-state">{p.done.has(s.n) ? " done" : ""}</span>
            </li>
          ))}
        </ol>
      ) : (
        <div data-testid="tour-step">
          <p><b>Step {at} of {available.length}: {step.step}</b>{p.done.has(step.n) ? <span className="md-state"> · done</span> : null}</p>
          <p className="md-guide-label">Sets up: {step.setsUp}. Teaches: {step.teaches}.</p>
          {finished && <p role="status">Every step is done.</p>}
          <div style={{ display: "flex", gap: 8 }}>
            <button className="md-btn" onClick={() => p.onSetUp(step.n)}>Set it up</button>
            <button className="md-btn" onClick={next}>Skip</button>
          </div>
        </div>
      )}
    </section>
  );
}

export interface ExampleTourProps {
  readonly step: number;
  onStep(n: number): void;
  onClose(): void;
}

/** The example song's tour, room by room (version 8). Each step opens its room; ← and → or the
 *  buttons move, Esc closes. View only: the tour never changes the project. */
export function ExampleTourCard(p: ExampleTourProps) {
  const n = Math.max(0, Math.min(EXAMPLE_TOUR.length - 1, p.step));
  // The keys work at once: the card takes the focus when it opens (browser check of revision 8).
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    box.current?.focus();
  }, []);
  const s = EXAMPLE_TOUR[n]!;
  const last = n === EXAMPLE_TOUR.length - 1;
  const room = s.room === "deck" ? "Deck" : s.room === "desk" ? "Desk" : "Automation";
  return (
    <section
      ref={box}
      className="md-tour md-glass md-example-tour"
      role="dialog"
      aria-label="Example song tour"
      data-guide="example-tour"
      data-testid="example-tour"
      data-room={s.room}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === "Escape") { e.stopPropagation(); p.onClose(); }
        else if (e.key === "ArrowRight" && !last) { e.stopPropagation(); p.onStep(n + 1); }
        else if (e.key === "ArrowLeft" && n > 0) { e.stopPropagation(); p.onStep(n - 1); }
      }}
    >
      <header>
        <b>Example song tour</b>
        <span className="md-state" data-testid="example-tour-count">{room} · step {n + 1} of {EXAMPLE_TOUR.length}</span>
        <span style={{ flex: 1 }} />
        <button className="md-wb" aria-label="Close the tour" onClick={p.onClose}>×</button>
      </header>
      <p><b data-testid="example-tour-title">{s.title}</b></p>
      <p>{s.lead}</p>
      <p className="md-guide-label"><b>Try it:</b> {s.tryIt}</p>
      <div style={{ display: "flex", gap: 8 }}>
        <button className="md-btn" disabled={n === 0} onClick={() => p.onStep(n - 1)}>Back</button>
        {last ? <button className="md-btn" onClick={p.onClose}>Finish</button> : <button className="md-btn" data-testid="example-tour-next" onClick={() => p.onStep(n + 1)}>Next: {EXAMPLE_TOUR[n + 1]!.title.split(":")[0]}</button>}
      </div>
    </section>
  );
}

/** Keys a card shows before pointing to Help for the rest. */
const CARD_KEYS = 6;

/** Keys on a card at the chosen text size: fewer as the text grows, so the card never runs past
 *  the window (it cannot scroll). */
function cardKeys(): number {
  const t = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--md-type")) || 1;
  return t >= 1.3 ? 4 : CARD_KEYS;
}

/** Where ⇧H opens from a card: the article that explains it, or the control's whole entry when
 *  the card could not show all its keys (or no article explains it). */
export function helpStart(key: string | null): string | null {
  if (!key) return null;
  if ((GUIDE[key]?.keys?.length ?? 0) > cardKeys()) return `guide:${key}`;
  return faqFor(key)?.id ?? (GUIDE[key] ? `guide:${key}` : null);
}

/** The term a Guide card explains beside its own text: the one the entry is about, else the most
 *  particular one its text uses. */
function cardTerm(e: GuideEntry): Term | null {
  return termOf(e.name) ?? termsIn(`${e.name}. ${e.does}`, 1)[0] ?? null;
}

/** "Words used here" under a control's whole entry in Help: each term's lead and body. */
function WordsHere({ terms }: { terms: readonly Term[] }) {
  if (terms.length === 0) return null;
  return (
    <section aria-label="Words used here" data-testid="words-here">
      <h3>Words used here</h3>
      {terms.map((t) => (
        <div key={t.id} className="md-faq-term">
          <p className="md-faq-lead"><b>{t.term}.</b> {t.lead}</p>
          {t.body.map((x, i) => <p key={i}>{x}</p>)}
          {t.keys.length > 0 && <ul className="md-guide-keys" aria-label={`Keys for ${t.term}`}>{t.keys.map((k) => <li key={k}>{k}</li>)}</ul>}
        </div>
      ))}
    </section>
  );
}
