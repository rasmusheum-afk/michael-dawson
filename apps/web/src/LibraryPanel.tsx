// The Audio Library panel, the clip manager (draft pp. 10–12; docs/spec/panels/audio-library.md).
// Owner's notes, 2026-12-10: each channel on the Deck has one folder here, with its name and
// colour, holding the files on the channel and its takes; files added here go into no channel
// unless added to a channel's folder; a file opens large to be synced (SyncWindow.tsx); a file can
// be deleted. Below the channels the folders on disk stay as AudioLibrary/ is (the draft's tree),
// and Deleted holds what Delete put aside. Edits never make library entries: they are recorded on
// the uses.
import { useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { channelFolders, countText, folderTotal, libraryList, libraryUses, looseFiles, placeName, sourceZero, takeOwner, type LibraryEntry, type LibraryFilter, type LibrarySort, type Source } from "@md/project";
import { frameFor, useMovable } from "@md/ui";
import type { LibraryPlace, Session } from "./session/session.ts";
import { usePanelFocus } from "./Studio.tsx";

/** The drag type a library file carries onto the Deck or onto a folder. */
export const LIBRARY_DRAG = "application/x-md-library";

const base = (path: string) => path.split("/").pop()!;
const depth = (path: string) => path.split("/").length;
const AUDIO_ACCEPT = "audio/*,.wav,.wave,.aif,.aiff,.flac,.mp3,.m4a,.ogg,.opus";

/** One row of the list: a file, what it is in the open place, and the project's source for it. */
interface Row {
  readonly file: LibraryEntry;
  readonly role: "original" | "take" | "loose" | "disk" | "deleted";
  readonly src: Source | null;
}

const samePlace = (a: LibraryPlace, b: LibraryPlace) => a.kind === b.kind && (a.kind !== "channel" || (b.kind === "channel" && a.track === b.track));

export function LibraryPanel({ s }: { s: Session }) {
  const ref = usePanelFocus<HTMLDivElement>();
  // One menu at a time, large and movable (owner's notes, 2026-12-10).
  const [frame] = useState(() => frameFor("wide"));
  const mv = useMovable(() => ({ x: frame.x, y: frame.y }));
  const p = s.project;
  const tree = s.libraryTree;
  const place = s.libraryPlace;
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [sort, setSort] = useState<LibrarySort>("name");
  const [naming, setNaming] = useState<null | "new" | "rename">(null);
  const [name, setName] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [useAt, setUseAt] = useState(0);
  const addInput = useRef<HTMLInputElement>(null);
  const files = tree?.files ?? [];
  const deleted = s.libraryDeleted;
  const diskList = useMemo(() => libraryList(p, files, { folder: s.libraryFolder, deep: false, search, filter, sort }), [p, files, s.libraryFolder, search, filter, sort]);
  const chans = useMemo(() => channelFolders(p), [p]);
  const loose = useMemo(() => looseFiles(p, files), [p, files]);
  const folders = ["", ...(tree?.folders ?? [])];
  const pick = s.libraryPick;
  // Place and Enter put a file on the selected channel, else on the channel whose folder is open.
  const selected = s.view.selectedTrack ? p.tracks.find((t) => t.id === s.view.selectedTrack) ?? null : null;
  const track = selected ?? (place.kind === "channel" ? p.tracks.find((t) => t.id === place.track) ?? null : null);
  const fileOf = (src: Source): LibraryEntry | null => files.find((f) => f.fingerprint === src.fingerprint) ?? deleted.find((f) => f.fingerprint === src.fingerprint) ?? null;
  const srcOf = (fp: string) => p.pool.find((x) => x.fingerprint === fp) ?? null;
  const secs = (f: LibraryEntry) => {
    const src = srcOf(f.fingerprint);
    const sec = src ? src.length / p.rate : f.seconds;
    return sec === undefined ? "" : `${sec.toFixed(1)} s`;
  };
  const chan = place.kind === "channel" ? chans.find((c) => c.track.id === place.track) ?? null : null;

  const rows: { title?: string; rows: Row[]; empty: string }[] = useMemo(() => {
    const q = search.trim().toLowerCase();
    const match = (f: LibraryEntry) => !q || f.name.toLowerCase().includes(q);
    if (place.kind === "channel") {
      if (!chan) return [{ rows: [], empty: "That channel is no longer in the project." }];
      const of = (list: readonly Source[], role: "original" | "take") => list.flatMap((src): Row[] => {
        const f = fileOf(src);
        return f && match(f) ? [{ file: f, role, src }] : [];
      });
      return [
        { title: "On the channel", rows: of(chan.originals, "original"), empty: `No clips on ${chan.track.name} yet: drag a file onto its row on the Deck.` },
        { title: "Takes", rows: of(chan.takes, "take"), empty: `No takes yet. Add files here, drag a file onto this folder, or record over ${chan.track.name} with ⇧R.` },
      ];
    }
    if (place.kind === "loose") return [{ rows: loose.filter(match).map((f): Row => ({ file: f, role: "loose", src: srcOf(f.fingerprint) })), empty: "Every file in the library is in a channel's folder. Add files puts new ones here, in no channel." }];
    if (place.kind === "deleted") return [{ rows: deleted.filter(match).map((f): Row => ({ file: f, role: "deleted", src: srcOf(f.fingerprint) })), empty: "Nothing deleted. Delete moves a file here; Put back returns it." }];
    return [{ rows: diskList.map((f): Row => ({ file: f, role: "disk", src: srcOf(f.fingerprint) })), empty: search ? "Nothing in the library matches." : filter === "all" ? "No audio in this folder. Import puts files here while it is open, or drag files onto it." : "Nothing here under this filter." }];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place, chan, loose, deleted, diskList, search, filter, files, p]);
  const list = rows.flatMap((g) => g.rows.map((r) => r.file));
  const picked = list.find((f) => f.name === pick) ?? files.find((f) => f.name === pick) ?? deleted.find((f) => f.name === pick) ?? null;
  const inDeleted = place.kind === "deleted";

  /** Files from outside: added here, into the place they are dropped on (owner's notes,
   *  2026-12-10: added without a channel being made). They never reach the Deck's drop. */
  const addFiles = (to: LibraryPlace | null, list: FileList | readonly File[]) => {
    if (to) s.openLibraryPlace(to);
    void s.addToLibrary([...list]);
  };
  const takesDrop = (e: DragEvent) => e.dataTransfer.types.includes(LIBRARY_DRAG) || e.dataTransfer.types.includes("Files");
  const dropOn = (to: LibraryPlace, folder?: string) => (e: DragEvent) => {
    const path = e.dataTransfer.getData(LIBRARY_DRAG);
    if (!path && e.dataTransfer.files.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (!path) {
      if (to.kind === "disk") s.openLibraryFolder(folder ?? "");
      return addFiles(to.kind === "disk" ? null : to, e.dataTransfer.files);
    }
    if (to.kind === "channel") void s.moveToChannel(path, to.track);
    else if (to.kind === "loose") void s.moveToChannel(path, null);
    else if (to.kind === "deleted") void s.deleteLibraryFile(path);
    else void s.moveLibraryFile(path, folder ?? "");
  };

  /** Two shortcuts step to the next and previous use of the picked file (p. 11): ] and [. */
  const stepUse = (d: 1 | -1) => {
    const f = picked;
    if (!f) return s.say("Pick a file first: [ and ] step through its uses.", true);
    const uses = libraryUses(p, f.fingerprint);
    if (uses.length === 0) return s.say(`${base(f.name)} is unused in this project.`, true);
    const i = (((useAt + d) % uses.length) + uses.length) % uses.length;
    setUseAt(i);
    s.goToUse(uses[i]!.clip);
  };

  const onListKey = (e: KeyboardEvent) => {
    // The list's keys are the list's: they never reach the Deck (↑ ↓ there step takes, Delete
    // removes clips).
    if (["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Enter", "[", "]", " ", "Delete", "Backspace"].includes(e.key)) e.stopPropagation();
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
      if (inDeleted) void s.restoreLibraryFile(pick);
      else void s.placeFromLibrary(pick, track?.id ?? null, track ? s.view.playhead : undefined);
    } else if ((e.key === "Delete" || e.key === "Backspace") && pick) {
      e.preventDefault();
      // In Deleted too, so the refusal says why.
      void s.deleteLibraryFile(pick);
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

  /** ↑ ↓ move through every place in the left column, channels to Deleted. */
  const onTreeKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-place]")];
    const at = all.findIndex((b) => b === document.activeElement);
    if (at < 0) return;
    e.preventDefault();
    e.stopPropagation();
    const next = all[Math.min(all.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)))]!;
    next.click();
    next.focus();
  };

  const placeButton = (key: string, to: LibraryPlace, label: ReactNode, aria: string, count: string, opts: { folder?: string; testid: string; level?: number; hue?: number }) => {
    const here = to.kind === "disk" ? place.kind === "disk" && s.libraryFolder === (opts.folder ?? "") : samePlace(place, to);
    return (
      <li key={key} style={{ paddingLeft: opts.level && opts.level > 1 ? (opts.level - 1) * 12 : 0 }} onDragOver={(e) => takesDrop(e) && e.preventDefault()} onDrop={dropOn(to, opts.folder)}>
        <button className={here ? "md-lib-folder md-on" : "md-lib-folder"} tabIndex={here ? 0 : -1} aria-current={here ? "true" : undefined} aria-keyshortcuts="ArrowUp ArrowDown" data-place={key} data-testid={opts.testid} aria-label={aria}
          style={opts.hue === undefined ? undefined : { borderLeft: `4px solid var(--md-hue-${opts.hue % 8})`, paddingLeft: 6 }}
          onClick={() => (to.kind === "disk" ? s.openLibraryFolder(opts.folder ?? "") : s.openLibraryPlace(to))}>
          <span className="md-lib-fname">{here && <span className="md-lib-mark" aria-hidden>›</span>}{label}</span>
          <span className="md-lib-count">{count}</span>
        </button>
      </li>
    );
  };

  const headline = place.kind === "channel"
    ? chan ? `${chan.track.name}: the files on the channel and its takes. ↑ ↓ on a highlighted stretch of ${chan.track.name} tries its takes there; ⌥↑ ↓ also the other channels' folders.` : ""
    : place.kind === "loose" ? "Files in no channel's folder. Drag one onto a channel's folder to make it a take, or onto the Deck to place it."
      : place.kind === "deleted" ? "Files deleted from the Library. Put back returns one; nothing here is destroyed." : "";

  const rowView = (r: Row) => {
    const f = r.file;
    const uses = libraryUses(p, f.fingerprint);
    const owner = r.role === "disk" ? takeOwner(p, f.fingerprint) : null;
    const on = f.name === pick;
    const shown = open === f.name;
    const synced = r.src?.synced ? r.src : null;
    const where = synced ? (synced.hit !== undefined ? `hit on ${placeName(p, sourceZero(synced) + synced.hit)}` : `starts on ${placeName(p, sourceZero(synced))}`) : "";
    const badge = r.role === "original" ? "on the channel" : r.role === "take" ? (synced ? "take · synced" : "take") : r.role === "deleted" ? (r.src ? "deleted · in project" : "deleted") : owner ? `take · ${owner}` : synced ? "synced" : "";
    const tip = r.role === "original" ? "Played by clips on this channel" : r.role === "take" ? `One of the channel's takes${synced ? `, synced (${where})` : ", lined up with the channel's original"}: ↑ ↓ on a stretch tries it` : owner ? `One of ${owner}'s takes: ↑ ↓ on a stretch of ${owner} tries it` : synced ? `Synced: ${where}` : "";
    return (
      <li key={f.name} aria-current={on ? "true" : undefined} aria-label={`${base(f.name)}${on ? ", picked" : ""}, ${uses.length ? countText(uses.length, "use", "uses") : "unused"}${badge ? `, ${badge}` : ""}${where ? `, ${where}` : ""}`} className={on ? "md-lib-file md-on" : "md-lib-file"} data-testid={`lib-file-${base(f.name)}`}
        draggable={!inDeleted}
        onDragStart={(e) => { e.dataTransfer.setData(LIBRARY_DRAG, f.name); e.dataTransfer.effectAllowed = "copyMove"; }}
        onClick={(e) => { if (e.detail > 1) return; s.pickLibraryFile(f.name); setUseAt(-1); }}
        // Opened large to be synced (owner's notes, 2026-12-10).
        onDoubleClick={() => { if (!inDeleted) void s.openSync(f.name); }}
      >
        <div className="md-lib-row">
          <button className="md-lib-twist" aria-expanded={shown} aria-label={`${shown ? "Hide" : "Show"} the uses of ${base(f.name)}`} onClick={(e) => { e.stopPropagation(); setOpen(shown ? null : f.name); }}>{shown ? "▾" : "▸"}</button>
          <span className="md-lib-fname">{on && <span className="md-lib-mark" aria-hidden>●</span>}{r.role === "deleted" ? base(f.name) : search || r.role !== "disk" ? f.name : base(f.name)}{where && <span className="md-lib-where-in"> · {where}</span>}{s.libPreview === f.name && <span className="md-lib-where-in" data-testid="lib-previewing" data-guide="lib-preview"> · ▶ previewing</span>}</span>
          {badge ? <span className="md-lib-badge" title={tip}>{badge}</span> : <span />}
          <span className="md-lib-len">{secs(f)}</span>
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
  };

  const where = s.workspace?.kind === "folder" ? `${s.workspace.name}/AudioLibrary` : "AudioLibrary, in this browser";
  const pickedSrc = picked ? srcOf(picked.fingerprint) : null;
  const pickedOwner = pickedSrc?.family ? p.tracks.find((t) => t.family === pickedSrc.family) ?? null : null;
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
      // Files from outside dropped anywhere on the panel go into the open place, never a new channel.
      onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
      onDrop={(e) => {
        if (e.dataTransfer.files.length === 0 || e.dataTransfer.types.includes(LIBRARY_DRAG)) return;
        e.preventDefault();
        e.stopPropagation();
        addFiles(null, e.dataTransfer.files);
      }}
    >
      <header {...mv.header} title="Drag to move the window (⌥⇧ and the arrows move it too)" data-guide="window" style={{ ["--plate" as string]: "var(--md-surface-2)", ["--edge" as string]: "var(--md-line)" }}>
        <b>Audio Library</b>
        <span className="md-lib-where">{where}</span>
        <span style={{ flex: 1 }} />
        <button className="md-wb" aria-label="Close Audio Library" title="Close (Esc)" onClick={() => s.toggleLibrary(false)}>×</button>
      </header>
      <div className="md-lib-body">
        <nav className="md-lib-tree" aria-label="Folders" onKeyDown={onTreeKey}>
          <div className="md-lib-group" id="lib-group-channels">Channels</div>
          <ul aria-labelledby="lib-group-channels" data-guide="library-channels">
            {chans.length === 0 && <li className="md-lib-empty">No channels yet.</li>}
            {chans.map((c) => placeButton(`ch:${c.track.id}`, { kind: "channel", track: c.track.id }, c.track.name, `${c.track.name}'s folder, ${countText(c.originals.length, "file", "files")} on the channel · ${countText(c.takes.length, "take", "takes")}`, `${countText(c.originals.length, "file", "files")} · ${countText(c.takes.length, "take", "takes")}`, { testid: `lib-chan-${c.ti}`, hue: c.track.hue }))}
          </ul>
          <ul aria-label="Files in no channel">
            {placeButton("loose", { kind: "loose" }, "Not in a channel", `Not in a channel, ${countText(loose.length, "file", "files")}`, countText(loose.length, "file", "files"), { testid: "lib-loose" })}
          </ul>
          <div className="md-lib-group" id="lib-group-disk">On disk</div>
          <ul aria-labelledby="lib-group-disk">
            {folders.map((f) => {
              const t = folderTotal(p, files, f);
              return placeButton(`disk:${f}`, { kind: "disk" }, f ? base(f) : "AudioLibrary", `${f ? base(f) : "AudioLibrary"}, ${countText(t.files, "file", "files")} · ${countText(t.uses, "use", "uses")}`, `${countText(t.files, "file", "files")} · ${countText(t.uses, "use", "uses")}`, { folder: f, testid: `lib-folder-${f || "root"}`, level: f ? depth(f) + 1 : 1 });
            })}
          </ul>
          {naming ? (
            <form className="md-lib-name" onSubmit={(e) => { e.preventDefault(); void commitName(); }}>
              <input autoFocus aria-label={naming === "new" ? "Name of the new folder" : "New name of the folder"} data-testid="lib-folder-name" value={name} onChange={(e) => setName(e.target.value)} />
              <button className="md-wb" type="submit">{naming === "new" ? "Make" : "Rename"}</button>
            </form>
          ) : (
            <div className="md-lib-actions">
              <button className="md-wb" data-testid="lib-new-folder" onClick={() => { setName(""); setNaming("new"); }} title="A folder on disk, inside the open one">New folder</button>
              <button className="md-wb" data-testid="lib-rename-folder" disabled={place.kind !== "disk" || !s.libraryFolder} onClick={() => { setName(base(s.libraryFolder)); setNaming("rename"); }}>Rename</button>
            </div>
          )}
          <ul aria-label="Deleted files">
            {placeButton("deleted", { kind: "deleted" }, "Deleted", `Deleted, ${countText(deleted.length, "file", "files")}`, countText(deleted.length, "file", "files"), { testid: "lib-deleted" })}
          </ul>
        </nav>
        <section className="md-lib-files" aria-label="Files">
          <div className="md-lib-tools">
            <input type="search" placeholder="Search the library" aria-label="Search the whole library" data-testid="lib-search" value={search} onChange={(e) => setSearch(e.target.value)} />
            {place.kind === "disk" && (
              <>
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
              </>
            )}
          </div>
          {headline && <p className="md-lib-head" data-testid="lib-head">{chan && <span className="md-lib-swatch" aria-hidden style={{ background: `var(--md-hue-${chan.track.hue % 8})` }} />}{headline}</p>}
          <span className="md-sr" aria-live="polite" data-testid="lib-said">{picked ? `${base(picked.name)}${(() => {
            const r = rows.flatMap((g) => g.rows).find((x) => x.file.name === picked.name);
            const role = r?.role === "original" ? ", on the channel" : r?.role === "take" ? ", a take" : r?.role === "deleted" ? ", deleted" : "";
            const n = libraryUses(p, picked.fingerprint).length;
            return `${role}, ${n ? countText(n, "use", "uses") : "unused"}, picked`;
          })()}` : ""}</span>
          <ul className="md-lib-list" aria-label={`Files in ${place.kind === "channel" ? `${chan?.track.name ?? "a channel"}'s folder` : place.kind === "loose" ? "no channel" : place.kind === "deleted" ? "Deleted" : s.libraryFolder || "AudioLibrary"}${search ? `, search ${search}` : ""}`} tabIndex={0} data-testid="lib-list" aria-keyshortcuts="ArrowUp ArrowDown Enter Delete [ ]" onKeyDown={onListKey}>
            {!tree && <li className="md-lib-empty">Reading the library…</li>}
            {tree && rows.map((g, gi) => (
              <li key={g.title ?? gi} className="md-lib-section" role="presentation">
                {g.title && <div className="md-lib-sub" id={`lib-sub-${gi}`}>{g.title}</div>}
                <ul className="md-lib-sublist" aria-labelledby={g.title ? `lib-sub-${gi}` : undefined}>
                  {g.rows.length === 0 ? <li className="md-lib-empty">{search ? "Nothing here matches." : g.empty}</li> : g.rows.map(rowView)}
                </ul>
              </li>
            ))}
          </ul>
          <div className="md-lib-foot">
            <input ref={addInput} type="file" multiple accept={AUDIO_ACCEPT} hidden data-testid="lib-add-input" onChange={(e) => { if (e.target.files) addFiles(null, e.target.files); e.target.value = ""; }} />
            <button className="md-btn" data-testid="lib-add" disabled={inDeleted} title={chan ? `Copies files into the library as ${chan.track.name}'s takes: no channel or clip is made` : "Copies files into the library, in no channel: no channel or clip is made"} onClick={() => addInput.current?.click()}>{chan ? `Add takes to ${chan.track.name}…` : "Add files…"}</button>
            <button className="md-btn" data-testid="lib-sync" disabled={!picked || inDeleted} title="Opens the file large: set its hit on a transient, then where it falls in the song, and nudge it against the mix (double-click a file too)" onClick={() => picked && void s.openSync(picked.name)}>Sync…</button>
            {inDeleted ? (
              <button className="md-btn" data-testid="lib-restore" disabled={!picked} title="Returns the file to the folder it was deleted from (Enter)" onClick={() => picked && void s.restoreLibraryFile(picked.name)}>Put back</button>
            ) : (
              <>
                <button className="md-btn" data-testid="lib-place" disabled={!picked} title="Enter. Or drag the file onto a channel on the Deck; a synced file lands where it was synced." onClick={() => picked && void s.placeFromLibrary(picked.name, track?.id ?? null, track ? s.view.playhead : undefined)}>{track ? `Place on ${track.name}` : "Place on a new channel"}</button>
                <button className="md-btn" data-testid="lib-take" disabled={!picked || !selected} title={selected ? `Make it one of ${selected.name}'s takes, lined up with its original or where it was synced` : "Select a channel first: click its name"} onClick={() => picked && selected && void s.libraryAsTake(picked.name, selected.id)}>{selected ? `Take of ${selected.name}` : "Take of a channel"}</button>
                {place.kind === "disk" ? (
                  <label className="md-lib-move">Move to <select aria-label="Move the picked file to a folder on disk" data-testid="lib-move" disabled={!picked} value="" onChange={(e) => picked && void s.moveLibraryFile(picked.name, e.target.value === "(root)" ? "" : e.target.value)}>
                    <option value="" disabled>folder…</option>
                    {folders.map((f) => <option key={f || "(root)"} value={f || "(root)"}>{f || "AudioLibrary"}</option>)}
                  </select></label>
                ) : (
                  <label className="md-lib-move">Move to <select aria-label="Move the picked file to a channel's folder" data-testid="lib-move-to" disabled={!picked} value="" onChange={(e) => picked && void s.moveToChannel(picked.name, e.target.value === "(none)" ? null : e.target.value)}>
                    <option value="" disabled>folder…</option>
                    {chans.map((c) => <option key={c.track.id} value={c.track.id}>{c.track.name}</option>)}
                    <option value="(none)" disabled={!pickedOwner}>Not in a channel</option>
                  </select></label>
                )}
                <button className="md-btn" data-testid="lib-delete" disabled={!picked} title="Moves the file to Deleted (Delete). Refused while a clip or take plays it." onClick={() => picked && void s.deleteLibraryFile(picked.name)}>Delete</button>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
