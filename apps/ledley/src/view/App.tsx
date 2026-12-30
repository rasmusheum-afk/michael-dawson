import { useEffect, useState } from "react";
import { BG, CODA_BARS, CODA_D, CODA_VIEWBOX, GOLD } from "../brand.ts";
import { db } from "../work/db.ts";
import { ROOMS, type Room } from "../work/store.ts";
import { Chain } from "./Chain.tsx";
import { Export } from "./Export.tsx";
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
      if (e.key === "Escape") return st.view.guide ? st.show({ guide: false }) : void closeTop();
      if (typing(e) || cmd(e)) return;
      const button = (e.target as HTMLElement).closest?.("button, input");
      if (e.key === " " && (!button || button === clicked)) {
        e.preventDefault();
        dispatchEvent(new Event("kl-play"));
      } else if (e.key === "@") st.show({ room: ROOMS[(ROOMS.indexOf(st.view.room) + 1) % ROOMS.length]!, lead: null });
      else if (e.key.toLowerCase() === "h") st.show({ guide: !st.view.guide });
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
      <header className="top">
        <Coda size={24} />
        <h1>King Ledley</h1>
        <Name value={st.s.name} label="Session name" onChange={(name) => st.edit({ ok: true, name: "Rename session", session: { ...st.s, name } })} />
        <button type="button" className="btn quiet" aria-expanded={menu} onClick={() => setMenu(!menu)}>Session</button>
        <nav aria-label="Rooms">{ROOMS.map((r) => <button key={r} type="button" aria-current={view.room === r ? "page" : undefined} onClick={() => st.show({ room: r, lead: null })}>{ROOM_NAMES[r]}</button>)}</nav>
        <span className="grow" />
        {task && (
          <div className="task" role="status">
            <progress aria-label={task.name} value={task.done} max={Math.max(1, task.total)} />
            <span>{task.name} {task.done.toLocaleString("en")} of {task.total.toLocaleString("en")}{eta !== null && !task.stopping && `, ${left(eta)}`}</span>
            <button type="button" className="btn small" disabled={task.stopping} onClick={() => st.stop()}>{task.stopping ? "Stopping" : "Stop"}</button>
          </div>
        )}
        <button type="button" className="btn quiet" aria-label="Undo" title="Undo (⌘Z)" onClick={() => st.undo()}>↺</button>
        <button type="button" className="btn quiet" aria-label="Redo" title="Redo (⇧⌘Z)" onClick={() => st.undo(true)}>↻</button>
        <button type="button" className="btn quiet" aria-pressed={view.guide} onClick={() => st.show({ guide: !view.guide })}>Guide <kbd>H</kbd></button>
      </header>
      <main inert={!!lead}>
        {view.room === "songs" ? <Songs /> : view.room === "sort" ? <Sort /> : view.room === "chain" ? <Chain /> : <Export />}
      </main>
      {lead && <Lead key={lead.id} c={lead} />}
      {menu && <Sessions onClose={() => setMenu(false)} />}
      {view.guide && <Guide room={lead ? "lead" : view.room} />}
      {drop && <div className="drop" aria-hidden="true"><p>Drop recordings, folders or MIDI files</p></div>}
      <div className="toasts" role="status" aria-live="polite">{toast && <p key={toast.at} className={`glass${toast.refusal ? " refused" : ""}`}>{toast.text}</p>}</div>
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
    <Window title="Sessions" className="sessions" onClose={onClose}>
      <p>Everything is kept in this browser as you work. Save to a file to move it or back it up.</p>
      <div className="row">
        <button type="button" className="btn" onClick={() => go(() => st.create())}>New</button>
        <button type="button" className="btn" onClick={() => go(() => st.openFile())}>Open file</button>
        <button type="button" className="btn" onClick={() => go(() => st.saveFile())}>Save to file</button>
      </div>
      <ul className="list">{list.map((x) => <li key={x.id} aria-current={x.id === st.s.id}><button type="button" onClick={() => go(() => st.openKept(x.id))}><b>{x.name}</b><span>{new Date(x.at).toLocaleString()}</span></button></li>)}</ul>
    </Window>
  );
}

const TEXT: Record<Room | "lead", readonly [string, readonly string[]]> = {
  songs: ["Songs", [
    "A song is a piece, and its parts are its MIDI tracks. Each part's kind decides how recordings of it are read: a single line, polyphonic, chords, or percussion.",
    "Notes opens a part. Drag a note to move it, and its ends to stretch it. ⇧ adds to the choice, ⌥ copies, ⌘ turns the grid off. Double-click adds a note.",
    "Drag a part sideways to move its whole MIDI file by beats. ⇧ moves only that part, ⌘ turns the magnet off, and Part starts at takes a time. Recordings follow without being read again.",
    "Time sets what the ruler counts, the tempo, the signature, the swing of the grid and the key. A typed tempo moves the notes with the bars.",
    "Q moves the chosen notes to the grid as it swings; with none chosen, all of the part whose notes are open, or of every part. ⇧Q goes halfway. Straight notes swing when the grid does.",
    "Groove follows says whose playing the grid, the MIDI and every recording go with. Where the first lead is silent for more than a beat, the next one tells the time. The notes stay as written; they are shown, played and used where the groove has them.",
    "Double-click the chord lane, or press its +, to type chords, one to a bar. Drag them or their ends, type over one, or read them all from a part.",
    "Cents and the ratios of Just tune the part. Pitch correction later follows exactly these notes, with their glides.",
    "⌥ ↑ and ⌥ ↓ fine-tune by a cent. ⌘ ← and ⌘ → go from note to note. ⌘ and the wheel zoom.",
  ]],
  sort: ["Sort", [
    "Analyse finds each recording's song, part and place by comparing it with the MIDI. It has to play at the MIDI's tempo.",
    "A part splits when more than a tenth of its recordings play only its upper or lower notes, one stretch of the song, or some of the drums, or carry another instrument's name.",
    "Tiers rank within a category: the best 5 % are tier 1, then 10, 15, 15, 15 and 40 %. The sliders set what counts.",
    "To check lists what needs your ears, such as pauses quieter than a microphone gives. Nothing is ever left out by itself.",
    "↑ and ↓ choose, Space plays. Move to… sends the chosen ones to another part.",
  ]],
  lead: ["Lead", [
    "Space plays. M or a double-click sets a splice line; drag it, or double-click it to take it away. Drag at its foot for the crossfade.",
    "Click a stretch to highlight it, ⇧ adds more, Enter does the same under the playhead. Highlighted ones go round until L. ↑ and ↓ go through the tier 1 takes there, ⌥ ↑ and ⌥ ↓ through the other tiers, tier 2 first.",
    "Every take is brought to one loudness within its stretch, so takes and neighbours match. Two fingers up or down over it, its pill, or + and − change the gain from there. 0 sets it back.",
    "← and → go from line to line, ⌥ ← and ⌥ → move the nearest one by 10 ms, Delete removes it, . and , make its crossfade longer and shorter. With the ruler focused, ← and → go beat by beat.",
    "The backing track, the faders and their EQ are for listening only. Drag the track or type its start to line it up.",
    "The result is the category's master lead unless you choose another in Chain, and has its own box in Export.",
  ]],
  chain: ["Chain", [
    "Each strip is a category, and its steps run from top to bottom. The switch turns a step off, its name opens its settings.",
    "The first strip sets all categories. A gold dot marks a step with settings of its own.",
    "Every recording is shaped and lined up toward the master lead. Which one that is, you choose at the foot of the strip.",
  ]],
  export: ["Export", [
    "Tick any boxes: together they become one stem, without the rest. Split by category or by tier makes several. Each is levelled again to the loudness you set.",
    "Every song has its own boxes; choose it above them. Export all songs appears when others have ticks too.",
    "All stems of a song start together and are equally long, so they line up when dropped into a mixer at the start.",
    "Nothing in the folder is written over: a second export of the same boxes gets a 2 after its name.",
    "Recordings already rendered are not rendered again. Changing the chain, the notes or the master lead makes new ones.",
    "Panned sets how many files leave the middle. Each gets a number from −1 to 1, and the exponent says how far out it goes: at 1 they spread evenly, at 0.01 they sit hard left or right. Draw again gives another spread.",
  ]],
};

function Guide({ room }: { room: Room | "lead" }) {
  const [title, text] = TEXT[room];
  return (
    <aside className={`guide glass${room === "lead" ? " high" : ""}`} aria-label="Guide">
      <h2>{title}</h2>
      {text.map((t) => <p key={t}>{t}</p>)}
      <p className="dim">{room !== "chain" && room !== "export" && "Space plays, "}@ goes to the next room, ⌘Z undoes, ⌘S saves to a file, H closes this. Ctrl stands for ⌘ and Alt for ⌥ on Windows.</p>
      <p className="dim">Build {BUILD}</p>
    </aside>
  );
}
