// The Guide, as Michael Dawson has it: H shows a card by the pointer, or beside what has the focus;
// ⇧H opens Help and FAQ, on the article that goes deeper into the card; ? lists every key.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStore, Window } from "../view/kit.tsx";
import { ENTRIES, SHORTCUTS, type Entry } from "./entries.ts";
import { articleFor, FAQ, search, TOPICS, type Article } from "./faq.ts";

const GAP = 18;
const EDGE = 8;
/** Where the card goes for a pointer: below and to the right of it, or the other way where the window
 *  ends, so that it never covers what is pointed at. */
export function cardPlace(x: number, y: number, w: number, h: number, vw: number, vh: number): { left: number; top: number } {
  const left = x + GAP + w > vw - EDGE ? x - GAP - w : x + GAP;
  const top = y + GAP + h > vh - EDGE ? y - GAP - h : y + GAP;
  return { left: Math.max(EDGE, left), top: Math.max(EDGE, top) };
}
export const keyAt = (el: Element | null): string | null => el?.closest<HTMLElement>("[data-guide]")?.dataset.guide ?? null;

/** What the card showed last: ⇧H opens there. */
let last: string | null = null;

export function Guide() {
  const st = useStore();
  const [key, setKey] = useState<string | null>(null);
  const card = useRef<HTMLElement>(null);
  const at = useRef<readonly [number, number]>([innerWidth - 40, 90]);
  const place = () => {
    const el = card.current;
    if (!el) return;
    const p = cardPlace(...at.current, el.offsetWidth, el.offsetHeight, innerWidth, innerHeight);
    el.style.left = `${p.left}px`;
    el.style.top = `${p.top}px`;
  };
  useLayoutEffect(place);
  useEffect(() => {
    const look = (el: Element | null) => {
      if (el?.closest(".guidebar")) return;
      const k = keyAt(el);
      last = k;
      setKey(k);
    };
    const move = (e: PointerEvent) => {
      at.current = [e.clientX, e.clientY];
      place();
      look(document.elementFromPoint(e.clientX, e.clientY));
    };
    const focus = (e: FocusEvent) => {
      const el = e.target as Element;
      if (!el.matches(":focus-visible")) return;
      const b = el.getBoundingClientRect();
      at.current = [Math.min(b.right, innerWidth - 40), b.top];
      look(el);
    };
    addEventListener("pointermove", move, { passive: true });
    addEventListener("focusin", focus);
    // What is under the pointer or has the focus as the Guide opens.
    const over = [...document.querySelectorAll(":hover")].pop() ?? null;
    if (keyAt(over)) {
      const b = over!.getBoundingClientRect();
      at.current = [(b.left + b.right) / 2, b.bottom - GAP];
      look(over);
    } else if (keyAt(document.activeElement)) focus({ target: document.activeElement } as unknown as FocusEvent);
    return () => {
      removeEventListener("pointermove", move);
      removeEventListener("focusin", focus);
    };
  }, []);
  const e = key === null ? null : ENTRIES[key];
  const more = articleFor(key);
  return (
    <>
      <div className="guidebar glass" role="toolbar" aria-label="Guide">
        <span>Point at anything</span>
        <button type="button" className="btn small" onClick={() => st.show({ guide: "faq" })}>Help and FAQ <kbd>⇧H</kbd></button>
        <button type="button" className="btn small" onClick={() => st.show({ guide: "keys" })}>All keys <kbd>?</kbd></button>
      </div>
      <aside ref={card} className="card glass" role="note" aria-live="polite" aria-label="Guide card" data-testid="card" data-key={key ?? ""}>
        {e ? <>
          <h2>{e.name}</h2>
          <Text e={e} />
          {more && <p className="dim">More: “{more.q}” <kbd>⇧H</kbd></p>}
        </> : <p>Point at anything, or move the keyboard's focus to it, to read what it is.</p>}
      </aside>
    </>
  );
}

const Keys = ({ list }: { list: readonly string[] | undefined }) => (list?.length ? <ul className="keylist" aria-label="Keys">{list.map((k) => <li key={k}>{k}</li>)}</ul> : null);
const Text = ({ e }: { e: Entry }) => <><p>{e.does}</p>{e.tip && <p className="dim">{e.tip}</p>}<Keys list={e.keys} /></>;

type Pick = { readonly a: Article } | { readonly k: string };
const same = (x: Pick, y: Pick) => ("a" in x ? "a" in y && x.a === y.a : "k" in y && x.k === y.k);

export function Faq({ build }: { build: string }) {
  const st = useStore();
  const [q, setQ] = useState("");
  const [pick, setPick] = useState<Pick>(() => ({ a: articleFor(last) ?? FAQ[0]! }));
  const field = useRef<HTMLInputElement>(null);
  const pane = useRef<HTMLElement>(null);
  useEffect(() => field.current?.focus(), []);
  const found = useMemo(() => {
    const articles = search(q, FAQ, (a) => ({ title: a.q, tags: (a.tags ?? []).join(" "), body: [...a.a, ...(a.steps ?? []), ...(a.keys ?? [])].join(" ") }));
    const cards = search(q, Object.entries(ENTRIES), ([, e]) => ({ title: e.name, body: `${e.does} ${e.tip ?? ""} ${(e.keys ?? []).join(" ")}` })).slice(0, 12);
    return { articles, cards };
  }, [q]);
  const list: Pick[] = q.trim() ? [...found.articles.map((a) => ({ a })), ...found.cards.map(([k]) => ({ k }))] : FAQ.map((a) => ({ a }));
  const show = (p: Pick) => {
    setPick(p);
    pane.current?.scrollTo(0, 0);
  };
  const row = (p: Pick, name: string) => <li key={"a" in p ? p.a.id : p.k}><button type="button" aria-current={same(p, pick) || undefined} onClick={() => show(p)}>{name}</button></li>;
  const a = "a" in pick ? pick.a : null;
  const e = "k" in pick ? ENTRIES[pick.k]! : null;
  return (
    <Window title="Help and FAQ" className="faq" guide="faq" onClose={() => st.show({ guide: "" })} actions={
      <input ref={field} type="search" aria-label="Search help" placeholder="Search: gate, splice, no sound…" value={q} onChange={(ev) => setQ(ev.target.value)}
        onKeyDown={(ev) => {
          const d = { ArrowDown: 1, ArrowUp: -1 }[ev.key];
          if (d && list.length) {
            ev.preventDefault();
            const i = list.findIndex((p) => same(p, pick));
            show(list[i < 0 ? 0 : (i + d + list.length) % list.length]!);
          } else if (ev.key === "Enter" && list.length) {
            if (!list.some((p) => same(p, pick))) show(list[0]!);
            pane.current?.focus();
          } else if (ev.key === "Escape" && q) {
            ev.stopPropagation();
            setQ("");
          }
        }} />}>
      <div className="faq-body">
        <nav aria-label={q.trim() ? "Search results" : "Articles by topic"}>
          {q.trim() ? <>
            <p role="status">{list.length ? `${found.articles.length} ${found.articles.length === 1 ? "answer" : "answers"} and ${found.cards.length} ${found.cards.length === 1 ? "card" : "cards"}` : "Nothing found. Try fewer or other words, or press H and point at the control."}</p>
            <ul>{found.articles.map((x) => row({ a: x }, x.q))}</ul>
            {found.cards.length > 0 && <><h3>Cards</h3><ul>{found.cards.map(([k, x]) => row({ k }, x.name))}</ul></>}
          </> : TOPICS.map((t) => <section key={t}><h3>{t}</h3><ul>{FAQ.filter((x) => x.topic === t).map((x) => row({ a: x }, x.q))}</ul></section>)}
          <p className="dim">Build {build}</p>
        </nav>
        <article ref={pane} tabIndex={-1} data-testid="article">
          {a && <>
            <p className="dim">{a.topic}</p>
            <h2>{a.q}</h2>
            {a.a.map((x) => <p key={x}>{x}</p>)}
            {a.steps && <><h3>Step by step</h3><ol>{a.steps.map((x) => <li key={x}>{x}</li>)}</ol></>}
            {a.keys && <><h3>Keys</h3><Keys list={a.keys} /></>}
            {a.see && <><h3>Related</h3><ul className="see">{a.see.map((id) => FAQ.find((x) => x.id === id)!).map((x) => <li key={x.id}><button type="button" onClick={() => show({ a: x })}>{x.q}</button></li>)}</ul></>}
          </>}
          {e && <>
            <p className="dim">Card</p>
            <h2>{e.name}</h2>
            <Text e={e} />
            {"k" in pick && articleFor(pick.k) && <ul className="see"><li><button type="button" onClick={() => show({ a: articleFor(pick.k)! })}>{articleFor(pick.k)!.q}</button></li></ul>}
          </>}
        </article>
      </div>
    </Window>
  );
}

export function Shortcuts() {
  const st = useStore();
  return (
    <Window title="All keys" className="keysheet" guide="guide" onClose={() => st.show({ guide: "" })}>
      <div className="keygroups">{SHORTCUTS.map((g) => <section key={g.group}><h3>{g.group}</h3><dl>{g.keys.map(([k, what]) => <div key={k + what}><dt>{k}</dt><dd>{what}</dd></div>)}</dl></section>)}</div>
      <p className="dim">On Windows, Ctrl stands for ⌘ and Alt for ⌥.</p>
    </Window>
  );
}
