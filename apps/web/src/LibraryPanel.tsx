// The Audio Library panel, the clip manager (draft pp. 10–12; docs/spec/panels/audio-library.md).
// The folder tree is AudioLibrary/ as it is on disk; files are listed once each, with their uses
// in the open project. Edits never make library entries: they are recorded on the uses.
import { useMemo, useState, type DragEvent, type KeyboardEvent } from "react";
import { countText, folderTotal, libraryList, libraryUses, takeOwner, type LibraryFilter, type LibrarySort } from "@md/project";
import { frameFor, useMovable } from "@md/ui";
import type { Session } from "./session/session.ts";
import { usePanelFocus } from "./Studio.tsx";

/** The drag type a library file carries onto the Deck or onto a folder. */
export const LIBRARY_DRAG = "application/x-md-library";

const base = (path: string) => path.split("/").pop()!;
const depth = (path: string) => path.split("/").length;

export function LibraryPanel({ s }: { s: Session }) {
  const ref = usePanelFocus<HTMLDivElement>();
  // One menu at a time, large and movable (owner's notes, 2026-12-10).
  const [frame] = useState(() => frameFor("wide"));
  const mv = useMovable(() => ({ x: frame.x, y: frame.y }));
  const p = s.project;
  const tree = s.libraryTree;
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [sort, setSort] = useState<LibrarySort>("name");
  const [naming, setNaming] = useState<null | "new" | "rename">(null);
  const [name, setName] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [useAt, setUseAt] = useState(0);
  const files = tree?.files ?? [];
  const list = useMemo(() => libraryList(p, files, { folder: s.libraryFolder, deep: false, search, filter, sort }), [p, files, s.libraryFolder, search, filter, sort]);
  const folders = ["", ...(tree?.folders ?? [])];
  const pick = s.libraryPick;
  const track = s.view.selectedTrack ? p.tracks.find((t) => t.id === s.view.selectedTrack) ?? null : null;
  const secs = (fp: string) => {
    const src = p.pool.find((x) => x.fingerprint === fp);
    return src ? `${(src.length / p.rate).toFixed(1)} s` : "";
  };

  const dropOnFolder = (folder: string) => (e: DragEvent) => {
    const path = e.dataTransfer.getData(LIBRARY_DRAG);
    if (!path) return;
    e.preventDefault();
    e.stopPropagation();
    void s.moveLibraryFile(path, folder);
  };

  /** Two shortcuts step to the next and previous use of the picked file (p. 11): ] and [. */
  const stepUse = (d: 1 | -1) => {
    const f = files.find((x) => x.name === pick);
    if (!f) return s.say("Pick a file first: [ and ] step through its uses.", true);
    const uses = libraryUses(p, f.fingerprint);
    if (uses.length === 0) return s.say(`${base(f.name)} is unused in this project.`, true);
    const i = (((useAt + d) % uses.length) + uses.length) % uses.length;
    setUseAt(i);
    s.goToUse(uses[i]!.clip);
  };

  const onListKey = (e: KeyboardEvent) => {
    // The list's keys are the list's: they never reach the Deck (↑ ↓ there step takes).
    if (["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Enter", "[", "]", " "].includes(e.key)) e.stopPropagation();
    const i = list.findIndex((f) => f.name === pick);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = list[Math.min(list.length - 1, Math.max(0, i + (e.key === "ArrowDown" ? 1 : -1)))];
      if (next) {
        s.pickLibraryFile(next.name);
        setUseAt(-1);
      }
    } else if (e.key === "Enter" && pick) {
      e.preventDefault();
      void s.placeFromLibrary(pick, track?.id ?? null, track ? s.view.playhead : undefined);
    } else if (e.key === "]" || e.key === "[") {
      e.preventDefault();
      stepUse(e.key === "]" ? 1 : -1);
    } else if (e.key === "ArrowRight" && pick) {
      setOpen(pick);
    } else if (e.key === "ArrowLeft") {
      setOpen(null);
    }
  };

  const commitName = async () => {
    const ok = naming === "new" ? await s.newLibraryFolder(name) : await s.renameLibraryFolder(s.libraryFolder, name);
    if (ok) setNaming(null);
  };

  const picked = files.find((f) => f.name === pick) ?? null;
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="md-win md-glass md-library"
      role="dialog"
      aria-label="Audio Library"
      data-guide="library"
      data-testid="library"
      style={{ left: mv.pos.x, top: mv.pos.y, width: frame.w, height: frame.h ?? undefined, maxHeight: `calc(100vh - ${Math.max(8, Math.round(mv.pos.y) + 8)}px)` }}
      onKeyDownCapture={mv.moveKey}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          if (naming) setNaming(null);
          else s.toggleLibrary(false);
        }
      }}
    >
      <header {...mv.header} title="Drag to move the window (⌥⇧ and the arrows move it too)" data-guide="window" style={{ ["--plate" as string]: "var(--md-surface-2)", ["--edge" as string]: "var(--md-line)" }}>
        <b>Audio Library</b>
        <span className="md-lib-where">{s.workspace?.kind === "folder" ? `${s.workspace.name}/AudioLibrary` : "AudioLibrary, in this browser"}</span>
        <span style={{ flex: 1 }} />
        <button className="md-wb" aria-label="Close Audio Library" title="Close (Esc)" onClick={() => s.toggleLibrary(false)}>×</button>
      </header>
      <div className="md-lib-body">
        <nav className="md-lib-tree" aria-label="Folders">
          <ul role="tree" aria-label="AudioLibrary folders" onKeyDown={(e) => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            e.preventDefault();
            e.stopPropagation();
            const i = folders.indexOf(s.libraryFolder);
            const next = folders[Math.min(folders.length - 1, Math.max(0, i + (e.key === "ArrowDown" ? 1 : -1)))]!;
            s.openLibraryFolder(next);
            (e.currentTarget.querySelector(`[data-testid="lib-folder-${next || "root"}"]`) as HTMLElement | null)?.focus();
          }}>
            {folders.map((f) => {
              const t = folderTotal(p, files, f);
              const here = f === s.libraryFolder;
              return (
                <li key={f || "(root)"} role="treeitem" aria-selected={here} aria-level={f ? depth(f) + 1 : 1} style={{ paddingLeft: f ? depth(f) * 12 : 0 }} onDragOver={(e) => e.dataTransfer.types.includes(LIBRARY_DRAG) && e.preventDefault()} onDrop={dropOnFolder(f)}>
                  <button className={here ? "md-lib-folder md-on" : "md-lib-folder"} tabIndex={here ? 0 : -1} aria-current={here ? "true" : undefined} data-testid={`lib-folder-${f || "root"}`} onClick={() => s.openLibraryFolder(f)} aria-label={`${f ? base(f) : "AudioLibrary"}, ${countText(t.files, "file", "files")} · ${countText(t.uses, "use", "uses")}`}>
                    <span className="md-lib-fname">{here && <span className="md-lib-mark" aria-hidden>›</span>}{f ? base(f) : "AudioLibrary"}</span>
                    <span className="md-lib-count">{countText(t.files, "file", "files")} · {countText(t.uses, "use", "uses")}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {naming ? (
            <form className="md-lib-name" onSubmit={(e) => { e.preventDefault(); void commitName(); }}>
              <input autoFocus aria-label={naming === "new" ? "Name of the new folder" : "New name of the folder"} data-testid="lib-folder-name" value={name} onChange={(e) => setName(e.target.value)} />
              <button className="md-wb" type="submit">{naming === "new" ? "Make" : "Rename"}</button>
            </form>
          ) : (
            <div className="md-lib-actions">
              <button className="md-wb" data-testid="lib-new-folder" onClick={() => { setName(""); setNaming("new"); }} title="A folder inside the open one, made on disk">New folder</button>
              <button className="md-wb" data-testid="lib-rename-folder" disabled={!s.libraryFolder} onClick={() => { setName(base(s.libraryFolder)); setNaming("rename"); }}>Rename</button>
            </div>
          )}
        </nav>
        <section className="md-lib-files" aria-label="Files">
          <div className="md-lib-tools">
            <input type="search" placeholder="Search the library" aria-label="Search the whole library" data-testid="lib-search" value={search} onChange={(e) => setSearch(e.target.value)} />
            <div role="radiogroup" aria-label="Show" className="md-seg" onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              e.preventDefault();
              e.stopPropagation();
              const ks = ["all", "used", "unused"] as const;
              const next = ks[(ks.indexOf(filter) + (e.key === "ArrowRight" ? 1 : 2)) % 3]!;
              setFilter(next);
              (e.currentTarget.querySelector(`[data-testid=lib-filter-${next}]`) as HTMLElement | null)?.focus();
            }}>
              {(["all", "used", "unused"] as const).map((k) => (
                <button key={k} role="radio" aria-checked={filter === k} tabIndex={filter === k ? 0 : -1} className={filter === k ? "md-on" : ""} data-testid={`lib-filter-${k}`} onClick={() => setFilter(k)}>{k === "all" ? "All files" : k === "used" ? "Used here" : "Unused"}</button>
              ))}
            </div>
            <label className="md-lib-sort">Sort <select aria-label="Sort by" data-testid="lib-sort" value={sort} onChange={(e) => setSort(e.target.value as LibrarySort)}>
              <option value="name">name</option><option value="date">date</option><option value="length">length</option><option value="uses">uses</option>
            </select></label>
          </div>
          <ul className="md-lib-list" aria-label={`Files in ${s.libraryFolder || "AudioLibrary"}${search ? `, search ${search}` : ""}`} tabIndex={0} data-testid="lib-list" aria-keyshortcuts="ArrowUp ArrowDown Enter [ ]" onKeyDown={onListKey}>
            {!tree && <li className="md-lib-empty">Reading the library…</li>}
            {tree && list.length === 0 && <li className="md-lib-empty">{search ? "Nothing in the library matches." : filter === "all" ? "No audio in this folder. Import puts files here while it is open, or drag files onto it." : "Nothing here under this filter."}</li>}
            {list.map((f) => {
              const uses = libraryUses(p, f.fingerprint);
              const owner = takeOwner(p, f.fingerprint);
              const on = f.name === pick;
              const shown = open === f.name;
              return (
                <li key={f.name} id={`lib-${f.name}`} aria-current={on ? "true" : undefined} aria-label={`${base(f.name)}${on ? ", picked" : ""}, ${uses.length ? countText(uses.length, "use", "uses") : "unused"}${owner ? `, a take of ${owner}` : ""}`} className={on ? "md-lib-file md-on" : "md-lib-file"} data-testid={`lib-file-${base(f.name)}`}
                  draggable
                  onDragStart={(e) => { e.dataTransfer.setData(LIBRARY_DRAG, f.name); e.dataTransfer.effectAllowed = "copyMove"; }}
                  onClick={() => { s.pickLibraryFile(f.name); setUseAt(-1); }}
                  onDoubleClick={() => setOpen(shown ? null : f.name)}
                >
                  <div className="md-lib-row">
                    <button className="md-lib-twist" aria-expanded={shown} aria-label={`${shown ? "Hide" : "Show"} the uses of ${base(f.name)}`} onClick={(e) => { e.stopPropagation(); setOpen(shown ? null : f.name); }}>{shown ? "▾" : "▸"}</button>
                    <span className="md-lib-fname">{on && <span className="md-lib-mark" aria-hidden>●</span>}{search ? f.name : base(f.name)}</span>
                    {owner ? <span className="md-lib-badge" title={`One of ${owner}'s takes: ↑ ↓ on a stretch of ${owner} tries it`}>take · {owner}</span> : <span />}
                    <span className="md-lib-len">{secs(f.fingerprint)}</span>
                    <span className={uses.length ? "md-lib-count" : "md-lib-count md-dim"} data-testid={`lib-uses-${base(f.name)}`}>{uses.length ? countText(uses.length, "use", "uses") : "unused"}</span>
                  </div>
                  {shown && (
                    <ul className="md-lib-uses" aria-label={`Uses of ${base(f.name)}`}>
                      {uses.length === 0 && <li className="md-dim">Not used in this project.</li>}
                      {uses.map((u, i) => (
                        <li key={u.clip}>
                          <span>{u.trackName}{u.kind === "take" ? " (take)" : ""} · {(u.start / p.rate).toFixed(2)} s · {(u.length / p.rate).toFixed(2)} s{u.edits.length ? ` · ${u.edits.join(", ")}` : ""}</span>
                          <button className="md-wb" data-testid={`lib-go-${i}`} aria-label={`Go to use ${i + 1} of ${uses.length}, on ${u.trackName}`} onClick={(e) => { e.stopPropagation(); setUseAt(i); s.goToUse(u.clip); }}>Go →</button>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="md-lib-foot">
            <button className="md-btn" data-testid="lib-place" disabled={!picked} title="Enter. Or drag the file onto a channel on the Deck." onClick={() => picked && void s.placeFromLibrary(picked.name, track?.id ?? null, track ? s.view.playhead : undefined)}>{track ? `Place on ${track.name}` : "Place on a new channel"}</button>
            <button className="md-btn" data-testid="lib-take" disabled={!picked || !track} title={track ? `Make it one of ${track.name}'s takes, lined up with its original` : "Select a channel first: click its name"} onClick={() => picked && track && void s.libraryAsTake(picked.name, track.id)}>{track ? `Take of ${track.name}` : "Take of a channel"}</button>
            <label className="md-lib-move">Move to <select aria-label="Move the picked file to a folder" data-testid="lib-move" disabled={!picked} value="" onChange={(e) => picked && void s.moveLibraryFile(picked.name, e.target.value === "(root)" ? "" : e.target.value)}>
              <option value="" disabled>folder…</option>
              {folders.map((f) => <option key={f || "(root)"} value={f || "(root)"}>{f || "AudioLibrary"}</option>)}
            </select></label>
          </div>
        </section>
      </div>
    </div>
  );
}
