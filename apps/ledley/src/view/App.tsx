import { useEffect, useState } from "react";
import { BG, CODA_BARS, CODA_D, CODA_VIEWBOX, GOLD } from "../brand.ts";
import { db } from "../work/db.ts";
import { ROOMS, type Room } from "../work/store.ts";
import { Chain } from "./Chain.tsx";
import { Export } from "./Export.tsx";
import { Faq, Guide, Shortcuts } from "../guide/Guide.tsx";
import { closeTop, cmd, Name, typing, useStore, Window } from "./kit.tsx";
import { Lead } from "./Lead.tsx";
import { Songs } from "./Songs.tsx";
import { Sort } from "./Sort.tsx";

const ROOM_NAMES: Record<Room, string> = { songs: "Songs", sort: "Sort", chain: "Chain", export: "Export" };
const BUILD = document.querySelector<HTMLMetaElement>('meta[name="md-build"]')?.content ?? "development";

function Coda({ size }: { size: number }) {
  return <svg viewBox={CODA_VIEWBOX} height={size} width={(size * 300) / 420} aria-hidden="true" fill={GOLD} fillRule="evenodd"><path d={CODA_D} /><path d={CODA_BARS} /></svg>;
}

/** Two seconds at the start, as Michael Dawson opens; it takes no click and no key. */
function Opening() {
  const [phase, setPhase] = useState("on");
  useEffect(() => {
    const [a, b] = [setTimeout(() => setPhase("fading"), 1600), setTimeout(() => setPhase("gone"), 2000)];
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, []);
  return phase === "gone" ? null : <div className="opening" data-phase={phase} aria-hidden="true" style={{ background: BG }}><Coda size={124} /><p>King Ledley</p></div>;
}

export function App() {
  const st = useStore();
  const { view, task, toast } = st;
  const [menu, setMenu] = useState(false);
  const [drop, setDrop] = useState(false);
  const lead = view.lead ? st.category(view.lead) : null;
  useEffect(() => {
    // Space plays, also right after a click on a button; one reached by keys is pressed by it.
    let clicked: Element | null = null;
    const press = (e: Event) => (clicked = (e.target as Element).closest?.("button, input") ?? null);
    const f = (e: KeyboardEvent) => {
      if (e.key === "Tab") clicked = null;
      if (cmd(e) && e.key.toLowerCase() === "z") {
        // A field being typed in undoes its own typing; one left as it was does not hold the key.
        const el = e.target as HTMLInputElement;
        if (typing(e) && el.tagName !== "SELECT" && el.value !== "" && !el.dataset.clean) return;
        e.preventDefault();
        return st.undo(e.shiftKey);
      }
      if (cmd(e) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        return void st.saveFile();
      }
      // The cards lie over everything, so they go first; the answers and the keys are windows of their own.
      if (e.key === "Escape") return st.view.guide === "cards" || !closeTop() ? st.show({ guide: "" }) : undefined;
      if (typing(e) || cmd(e)) return;
      const button = (e.target as HTMLElement).closest?.("button, input");
      if (e.key === " " && (!button || button === clicked)) {
        e.preventDefault();
        dispatchEvent(new Event("kl-play"));
      } else if (e.key === "@") st.show({ room: ROOMS[(ROOMS.indexOf(st.view.room) + 1) % ROOMS.length]!, lead: null });
      else if (e.key === "?") st.show({ guide: st.view.guide === "keys" ? "" : "keys" });
      else if (e.key.toLowerCase() === "h") {
        // The search that opens would have the letter typed into it.
        e.preventDefault();
        const want = e.shiftKey ? "faq" : "cards";
        st.show({ guide: st.view.guide === want || (!e.shiftKey && st.view.guide) ? "" : want });
      }
    };
    addEventListener("keydown", f);
    addEventListener("pointerdown", press, true);
    return () => {
      removeEventListener("keydown", f);
      removeEventListener("pointerdown", press, true);
    };
  }, []);
  useEffect(() => {
    // A run is lost when the page closes; what it has rendered is not.
    const f = (e: BeforeUnloadEvent) => st.task && e.preventDefault();
    addEventListener("beforeunload", f);
    return () => removeEventListener("beforeunload", f);
  }, []);
  const eta = task && task.done > 2 ? ((Date.now() - task.started) / task.done) * (task.total - task.done) : null;
  return (
    <div className="app" onDragOver={(e) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      setDrop(true);
    }} onDragLeave={(e) => e.currentTarget === e.target && setDrop(false)} onDrop={(e) => {
      e.preventDefault();
      setDrop(false);
      const items = [...e.dataTransfer.items].map((i) => (i as unknown as { getAsFileSystemHandle(): Promise<FileSystemDirectoryHandle | FileSystemFileHandle | null> }).getAsFileSystemHandle());
      void Promise.all(items).then((h) => st.addHandles(h.filter((x) => x !== null)));
    }}>
      <Opening />
      <header className="top" data-guide="app">
        <Coda size={24} />
        <h1>King Ledley</h1>
        <Name guide="session-name" value={st.s.name} label="Session name" onChange={(name) => st.edit({ ok: true, name: "Rename session", session: { ...st.s, name } })} />
        <button type="button" className="btn quiet" data-guide="sessions" aria-expanded={menu} onClick={() => setMenu(!menu)}>Session</button>
        <nav aria-label="Rooms" data-guide="rooms">{ROOMS.map((r) => <button key={r} type="button" aria-current={view.room === r ? "page" : undefined} onClick={() => st.show({ room: r, lead: null })}>{ROOM_NAMES[r]}</button>)}</nav>
        <span className="grow" />
        {task && (
          <div className="task" role="status" data-guide="task">
            <progress aria-label={task.name} value={task.done} max={Math.max(1, task.total)} />
            <span>{task.name} {task.done.toLocaleString("en")} of {task.total.toLocaleString("en")}{eta !== null && !task.stopping && `, ${left(eta)}`}</span>
            <button type="button" className="btn small" disabled={task.stopping} onClick={() => st.stop()}>{task.stopping ? "Stopping" : "Stop"}</button>
          </div>
        )}
        <button type="button" className="btn quiet" data-guide="undo" aria-label="Undo" title="Undo (⌘Z)" onClick={() => st.undo()}>↺</button>
        <button type="button" className="btn quiet" data-guide="redo" aria-label="Redo" title="Redo (⇧⌘Z)" onClick={() => st.undo(true)}>↻</button>
        <button type="button" className="btn quiet" data-guide="guide" aria-pressed={!!view.guide} onClick={() => st.show({ guide: view.guide ? "" : "cards" })}>Guide <kbd>H</kbd></button>
      </header>
      <main inert={!!lead || view.guide === "faq" || view.guide === "keys"}>
        {view.room === "songs" ? <Songs /> : view.room === "sort" ? <Sort /> : view.room === "chain" ? <Chain /> : <Export />}
      </main>
      {lead && <Lead key={lead.id} c={lead} />}
      {menu && <Sessions onClose={() => setMenu(false)} />}
      {view.guide === "cards" && <Guide />}
      {view.guide === "faq" && <Faq build={BUILD} />}
      {view.guide === "keys" && <Shortcuts />}
      {drop && <div className="drop" aria-hidden="true"><p>Drop recordings, folders or MIDI files</p></div>}
      <div className="toasts" data-guide="message" role="status" aria-live="polite">{toast && <p key={toast.at} className={`glass${toast.refusal ? " refused" : ""}`}>{toast.text}</p>}</div>
    </div>
  );
}

function left(ms: number): string {
  const m = ms / 60_000;
  return m < 1 ? "under a minute left" : m < 90 ? `about ${Math.round(m)} min left` : `about ${(m / 60).toFixed(1)} h left`;
}

function Sessions({ onClose }: { onClose: () => void }) {
  const st = useStore();
  const [list, setList] = useState<Awaited<ReturnType<typeof db.sessions>>>([]);
  useEffect(() => void db.sessions().then(setList), []);
  const go = (f: () => Promise<void>) => {
    onClose();
    void f();
  };
  return (
    <Window title="Sessions" className="sessions" guide="sessions" onClose={onClose}>
      <p>Everything is kept in this browser as you work. Save to a file to move it or back it up.</p>
      <div className="row">
        <button type="button" className="btn" data-guide="session-new" onClick={() => go(() => st.create())}>New</button>
        <button type="button" className="btn" data-guide="session-open" onClick={() => go(() => st.openFile())}>Open file</button>
        <button type="button" className="btn" data-guide="session-save" onClick={() => go(() => st.saveFile())}>Save to file</button>
      </div>
      <ul className="list">{list.map((x) => <li key={x.id} aria-current={x.id === st.s.id}><button type="button" data-guide="session-item" onClick={() => go(() => st.openKept(x.id))}><b>{x.name}</b><span>{new Date(x.at).toLocaleString()}</span></button></li>)}</ul>
    </Window>
  );
}
