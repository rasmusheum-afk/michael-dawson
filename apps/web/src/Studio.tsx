// The app frame for Phase 3 (docs/spec/systems/interface.md): a top bar with the transport, the
// time readout, Undo and Redo and the status pill, then the room. One keydown handler decides
// every key in a fixed order (p. 36): text fields first, then Space, ⌘ combinations, ⌥
// combinations, then plain keys.
import OFL_MANROPE from "./fonts/OFL-Manrope.txt?raw";
import OFL_MONO from "./fonts/OFL-DM-Mono.txt?raw";
import OFL_SERIF from "./fonts/OFL-Instrument-Serif.txt?raw";
import { RIDE_MODES } from "@md/project";
import { stemTargets } from "@md/graph";
import { Mark, Opening } from "./Opening.tsx";
import { LIBRARY_DRAG, LibraryPanel } from "./LibraryPanel.tsx";
import { SyncWindow } from "./SyncWindow.tsx";
import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { allStrips, anyClip, formatOf, laneName, MASTER_ID, parseLaneKey, selectionSet, removeArea, deleteClip, type Edit, type Project } from "@md/project";
import { Automation, Deck, FaqWindow, faqFor, Desk, ExportPanel, MASTER_MS_WHY, menuKeyDown, settleFaders, useDismiss, useMenuFocus, FxCard, FxWindows, GuideCard, helpFor, HistoryWindow, ROW_H, searchIndex, rowAt, ShortcutSheet, helpStart, tAt, timeLabel, TourCard, ZOOM_KEY, zoneAt, zoomStep, type Help } from "@md/ui";
import type { Session } from "./session/session.ts";
import { inputChoices } from "./spike/recorder-client.ts";
import { Workspace } from "./workspace/workspace.ts";

/** What the Desk says when a key needs a strip and none is selected. */
const PICK_STRIP = "Select a strip first: click it, or press ← or →.";

const HEIGHTS = [66, 132, 220];

function deleteSelection(s: Session): void {
  const v = s.view;
  if (v.area) {
    const a = v.area;
    s.edit("Cut area", (p) => removeArea(p, a.first, a.last, a.from, a.to));
    s.setView({ ...s.view, area: null });
    return;
  }
  if (v.selectedClips.length === 0) {
    s.say("Select a clip or highlight an area first.", true);
    return;
  }
  const ids = v.selectedClips;
  const names = ids.map((id) => anyClip(s.project, id)?.name ?? "clip");
  s.edit(`Delete · ${names[0]}${ids.length > 1 ? ` and ${ids.length - 1} more` : ""}`, (p) => ids.reduce<Edit>((r, id) => (r.ok ? deleteClip(r.project, id) : r), { ok: true, project: p } as Edit));
}

export function Studio({ session: s, build, isolated }: { session: Session; build: string; isolated: boolean }) {
  useSyncExternalStore(s.subscribe, s.getVersion);
  const [toast, setToast] = useState<{ text: string; refusal: boolean; n: number } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  /** ⌥-click on Import: the channel the files are filed under. */
  const takesOf = useRef<string | undefined>(undefined);
  const deckBox = useRef<HTMLDivElement>(null);
  /** The Guide's name of the element under the pointer, for the notes card. */
  const pointer = useRef("");
  /** The Guide card's entry now, so ⇧H opens Help and FAQ on its article. */
  const helpKey = useRef<string | null>(null);
  // "Autosaved 12 s ago" counts on by itself.
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => s.saveState === "autosaved" && tick((n) => n + 1), 5_000);
    return () => clearInterval(id);
  }, [s]);
  const [help, setHelp] = useState<{ help: Help | null; anchor: { x: number | null; y: number } | null }>({ help: null, anchor: null });
  /** Shows the card for what was last pointed at or focused, as the Guide opens. */
  const helpNow = useRef<() => void>(() => undefined);
  useEffect(() => {
    let last = "";
    // What the pointer was last over (where it is), or what last took the focus.
    let at: { readonly el: Element; readonly x: number | null; readonly y: number } | null = null;
    // On the timeline the Guide asks the smart tool's zone function at the pointer (p. 37). Other
    // canvases (the meters, the lanes) have entries of their own.
    const resolve = (target: Element | null, x: number | null, y: number | null) =>
      helpFor(target, (canvas) => {
        if (x === null || y === null || canvas.getAttribute("data-guide") !== "timeline") return null;
        const r = canvas.getBoundingClientRect();
        const z = zoneAt(s.project, s.view, x - r.left, y - r.top);
        // A magic crossfade has its own card wherever the pointer is on it.
        if ("clip" in z && typeof z.clip === "string" && anyClip(s.project, z.clip)?.magic) return "magic-crossfade";
        // An empty stretch of a channel is not a clip's upper half (Nielsen review, H10).
        if (z.kind === "select" && z.clip === null) return "zone:empty";
        return `zone:${z.kind}`;
      });
    // The card opens where the pointer is (owner's notes, 2026-12-19), or beside the focus.
    const show = (h: Help | null, x: number | null, y: number) => {
      const sig = `${h?.key ?? ""}|${h?.entry.name ?? ""}|${h?.label ?? ""}`;
      if (sig === last) return;
      last = sig;
      helpKey.current = h?.key ?? null;
      setHelp({ help: h, anchor: { x, y } });
    };
    const onMove = (e: PointerEvent) => {
      const h = resolve(e.target as Element | null, e.clientX, e.clientY);
      pointer.current = h ? (h.label ?? h.entry.name) : "";
      if (e.target instanceof Element) at = { el: e.target, x: e.clientX, y: e.clientY };
      if (s.guideOn) show(h, e.clientX, e.clientY);
    };
    // Keyboard focus triggers the card too.
    const onFocus = (e: FocusEvent) => {
      const el = e.target as Element | null;
      if (!el || !(el instanceof Element)) return;
      const r = el.getBoundingClientRect();
      at = { el, x: null, y: r.top + r.height / 2 };
      if (!s.guideOn) return;
      show(resolve(el, null, null), null, r.top + r.height / 2);
    };
    // H shows the card for what the pointer is over (or what has the focus) at once, not only
    // once the pointer moves again.
    helpNow.current = () => {
      if (!at) return;
      const el = at.x === null ? at.el : document.elementFromPoint(at.x, at.y);
      if (!el || !el.isConnected) return;
      last = "";
      show(resolve(el, at.x, at.x === null ? null : at.y), at.x, at.y);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("focusin", onFocus);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("focusin", onFocus);
    };
  }, [s]);
  const guideOn = s.guideOn;
  useEffect(() => {
    if (guideOn) helpNow.current();
  }, [guideOn]);

  useEffect(() => {
    if (s.status.n === 0) return;
    // A refusal taken down takes its toast with it.
    if (!s.status.text) return setToast(null);
    setToast(s.status);
    const id = setTimeout(() => setToast(null), s.status.ms ?? 4_000);
    return () => clearTimeout(id);
  }, [s.status]);

  useEffect(() => {
    const el = deckBox.current;
    if (!el) return;
    const ro = new ResizeObserver(() => (s.width = Math.max(200, el.clientWidth - 120)  /* the Channels column (118) and the frame's two borders */));
    ro.observe(el);
    return () => ro.disconnect();
  }, [s]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A fader change still waiting (a click that jumped, a run of wheel turns) becomes its step
      // before any key acts, so ⌘Z, 0 or ↑ find the fader where it shows. A modifier alone waits.
      if (!["Shift", "Control", "Alt", "AltGraph", "Meta"].includes(e.key)) settleFaders();
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        // A tick box or a slider takes no typing, so ⌘Z and the other ⌘ commands still reach the
        // project from it, and so do the keys that work everywhere: Y History, I the Library, H
        // the Guide, @ the rooms, and the holds A, B, D, V and X. A slider keeps its arrows.
        const box = target.tagName === "INPUT" && ["checkbox", "radio", "range", "button", "submit", "file", "color"].includes((target as HTMLInputElement).type);
        const everywhere = !e.altKey && !e.metaKey && !e.ctrlKey && (/^Key[ABDXYHIV]$/.test(e.code) || e.key === "@" || e.code === "Space");
        if (!(box && (e.metaKey || e.ctrlKey || everywhere))) {
          if (e.key === "Escape") target.blur();
          return;
        }
      }
      const cmd = e.metaKey || e.ctrlKey;
      const v = s.view;
      // Esc has read the refusal: it goes (and Esc goes on to do what it does here).
      if (e.key === "Escape") s.clearRefusal();
      // The sheet handles its own keys; Esc closes it even when the focus has left it.
      // Help and FAQ keeps its own keys; Esc or ⇧H closes it even when the focus has left it.
      if (s.faqOpen) {
        if (e.key === "Escape" || (e.code === "KeyH" && e.shiftKey && !cmd)) {
          e.preventDefault();
          s.toggleFaq(false);
        }
        return;
      }
      if (s.sheetOpen) {
        if (e.key === "Escape") {
          e.preventDefault();
          s.toggleSheet(false);
        }
        return;
      }
      // The sync window's keys work wherever the focus is (owner's notes, 2026-12-10): Space plays
      // the file over the mix, ← → nudge it (⇧ 10 ms, ⌥ one sample), Esc closes. The Deck's own
      // keys wait until it is closed; ⌘ commands, H, Y and I still work.
      if (s.syncing && !cmd) {
        if (e.key === "Escape") {
          e.preventDefault();
          s.closeSync();
          return;
        }
        if (e.code === "Space") {
          e.preventDefault();
          if (!e.repeat) s.syncPlay();
          return;
        }
        if (e.code === "ArrowLeft" || e.code === "ArrowRight") {
          e.preventDefault();
          const step = e.altKey ? 1 : Math.round(s.project.rate * (e.shiftKey ? 0.01 : 0.001));
          s.syncNudge((e.code === "ArrowRight" ? 1 : -1) * step);
          return;
        }
        if (!/^Key[HYI]$/.test(e.code)) return;
      }
      // While K's marker is up (owner's notes, 2026-12-10): ← → choose the beat, Enter sets the
      // node, Esc cancels. A focused button on ⌘K's card keeps its own Enter.
      if (s.tempoK && s.room === "deck" && !cmd) {
        const onCardButton = !!target?.closest("[data-k-card]") && (target?.tagName === "BUTTON");
        if ((e.code === "ArrowLeft" || e.code === "ArrowRight") && !e.altKey && !e.shiftKey) {
          e.preventDefault();
          s.tempoKStep(e.code === "ArrowRight" ? 1 : -1);
          return;
        }
        if (e.key === "Enter" && !onCardButton) {
          e.preventDefault();
          s.tempoKCommit();
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          s.tempoKCancel();
          return;
        }
      }
      if (e.key === "@" && !cmd) {
        // @ steps through the three rooms: Deck, Desk, Automation (owner's request, 2026-12-09).
        // On Windows and Linux layouts @ is ⇧2 or AltGr-2; e.key is "@" on all of them.
        e.preventDefault();
        s.setRoom(s.room === "deck" ? "desk" : s.room === "desk" ? "automation" : "deck");
        return;
      }
      if (e.code === "KeyH" && e.shiftKey && !cmd && !e.altKey) {
        // ⇧H: Help and FAQ, on the article for the Guide card showing, if any.
        e.preventDefault();
        if (!e.repeat) s.toggleFaq(!s.faqOpen, s.guideOn ? helpStart(helpKey.current) : null);
        return;
      }
      if ((e.code === "KeyH" && !cmd && !e.altKey && !e.shiftKey) || e.key === "F1") {
        // H or F1: the Guide (p. 37).
        e.preventDefault();
        if (!e.repeat) s.toggleGuide();
        return;
      }
      if (e.key === "?" && !cmd) {
        e.preventDefault();
        s.toggleSheet(true);
        return;
      }
      if (e.key === "Escape" && s.guideOn) {
        e.preventDefault();
        s.toggleGuide(false);
        return;
      }
      if (e.code === "KeyN" && e.altKey && cmd) {
        // ⌥⌘N: the notes card (provisional chord; build prompt §13).
        e.preventDefault();
        s.toggleNotes(true);
        return;
      }
      if (s.pendingRide && (e.key === "Enter" || e.key === "Escape")) {
        e.preventDefault();
        if (e.key === "Enter") s.keepRide();
        else s.discardRide();
        return;
      }
      if (e.code === "KeyB" && !cmd && !e.altKey) {
        // B is a hold (version 8): the selected strip without its modules; ⇧B every strip and the
        // master. A module window's own B (its original) takes the key before this sees it.
        e.preventDefault();
        if (!e.repeat) s.setChainHold(true, e.shiftKey);
        return;
      }
      if (e.code === "KeyV" && !cmd && !e.altKey && !e.shiftKey) {
        // V is a hold (version 8, "versus"): the monitor plays the reference in the mix's place.
        // E stays the row-height step it was before version 8 (a bug scan found E had taken it).
        e.preventDefault();
        if (!e.repeat) s.setRefHeld(true);
        return;
      }
      if (e.code === "KeyA" && !cmd && !e.altKey) {
        // A is a hold: with it down, clicking a control arms its lane (pp. 78–79).
        s.setAHeld(true);
        e.preventDefault();
        return;
      }
      if (e.code === "KeyR" && !e.shiftKey && !cmd && !e.altKey && s.room === "deck") {
        // R arms the selected channel, or adds one when there is none; again disarms (owner's
        // list, 2026-12-20). Armed, Space records.
        e.preventDefault();
        if (!e.repeat) void s.armKey();
        return;
      }
      if (e.code === "KeyR" && e.shiftKey && !cmd && !e.altKey && s.room === "deck") {
        // ⇧R: punch in over the area on the armed channel, or stop the punch running (pp. 31–32).
        e.preventDefault();
        if (!e.repeat) void s.punch();
        return;
      }
      // While syncing by tapping, Space taps and Esc cancels (p. 28).
      if (s.tapping && e.code === "Space") {
        e.preventDefault();
        if (!e.repeat) s.tapSpace();
        return;
      }
      if (s.tapping && e.key === "Escape") {
        e.preventDefault();
        s.cancelTapping();
        return;
      }
      if (e.code === "Space") {
        // Space controls playback and playback only, wherever the focus is (owner's list for
        // version 8): it never presses a focused button, ticks a box or opens Detail. Enter does.
        e.preventDefault();
        if (e.repeat) return;
        // Space alone plays on from the pause; ⌘ (or ⇧, where the system keeps ⌘Space) from the
        // last click; ⌃ at half speed; ⌥ one second from the last click. With an effect's window
        // open on the Deck, it plays what the effect processes (owner's notes, 2026-12-21).
        const how = e.altKey ? "second" : e.metaKey || e.shiftKey ? "click" : e.ctrlKey ? "half" : "resume";
        if (s.room === "deck" && s.windows.length > 0) void s.toggleFxPlay(how);
        else void s.togglePlay(how);
        return;
      }
      // ⌥← ⌥→ nudge the selected clips one grid step; ⌥⌘ by 1 ms (the editing research).
      if (s.room === "deck" && e.altKey && !e.shiftKey && (e.code === "ArrowLeft" || e.code === "ArrowRight")) {
        e.preventDefault();
        s.nudge(e.code === "ArrowRight" ? 1 : -1, cmd);
        return;
      }
      // [ and ] move the selected clips to meet the clip before or after them; C splits (owner's
      // notes, 2026-12-21). In a window the brackets stay the window's.
      if (s.room === "deck" && !cmd && !e.altKey && !e.shiftKey && (e.key === "[" || e.key === "]" || e.code === "BracketLeft" || e.code === "BracketRight") && !target?.closest('[role="dialog"]')) {
        e.preventDefault();
        if (!e.repeat) s.meetNeighbour(e.key === "[" || e.code === "BracketLeft" ? -1 : 1);
        return;
      }
      if (s.room === "deck" && !cmd && !e.altKey && !e.shiftKey && e.code === "KeyC" && !target?.closest('[role="dialog"]')) {
        e.preventDefault();
        if (!e.repeat) s.split();
        return;
      }
      // , and . mark an area by ear, while playing or not (the editing research).
      if (s.room === "deck" && !cmd && !e.altKey && !e.shiftKey && (e.code === "Comma" || e.code === "Period") && !target?.closest('[role="dialog"]')) {
        e.preventDefault();
        if (!e.repeat) s.markByEar(e.code === "Comma" ? "start" : "end");
        return;
      }
      if (cmd) {
        // ⌘S, ⇧⌘S, ⌘O, ⌘N: the project file (pp. 2–3, 11).
        if (e.code === "KeyS") {
          e.preventDefault();
          if (e.shiftKey) s.openSaveDialog();
          else void s.save();
          return;
        }
        if (e.code === "KeyO") {
          e.preventDefault();
          void s.toggleProjects(true);
          return;
        }
        if (e.code === "KeyN" && !e.altKey) {
          e.preventDefault();
          void s.newProject();
          return;
        }
        if (e.code === "KeyV" && s.room === "desk" && !e.shiftKey) {
          e.preventDefault();
          s.pasteTileSettings();
          return;
        }
        // ⌘K: a tempo node on the highlighted hit, counted as a subdivision (owner's notes,
        // 2026-12-10).
        if (s.room === "deck" && e.code === "KeyK" && !e.shiftKey && !e.altKey) {
          e.preventDefault();
          if (!e.repeat) s.tempoKey(true);
          return;
        }
        // ⌘J merges clips on the Deck (owner's notes, 2026-12-09). Split is a chip on the context
        // strip, not ⌘E (owner's notes, 2026-12-10).
        if (s.room === "deck" && e.code === "KeyJ" && !e.shiftKey && !e.altKey) {
          e.preventDefault();
          s.merge();
          return;
        }
        // ⌘G makes a set, ⇧⌘G breaks it (p. 33).
        if (e.code === "KeyG" && s.room === "deck") {
          e.preventDefault();
          if (e.shiftKey) s.breakSet();
          else s.makeSet();
          return;
        }
        // ⇧⌘X ripple cut: the area rounded to beats goes from every channel and the grid (p. 32).
        if (s.room === "deck" && e.code === "KeyX" && e.shiftKey && !e.altKey) {
          e.preventDefault();
          s.rippleCut();
          return;
        }
        // ⌘C copy, ⌘X cut (copies first), ⌘V paste at the playhead, ⇧⌘V in place, ⌘D duplicate (p. 32).
        if (s.room === "deck" && !e.altKey && (e.code === "KeyC" || e.code === "KeyV" || e.code === "KeyD" || (e.code === "KeyX" && !e.shiftKey))) {
          e.preventDefault();
          if (e.code === "KeyC" && !e.shiftKey) s.copy();
          else if (e.code === "KeyV") s.paste(e.shiftKey);
          else if (e.code === "KeyD" && !e.shiftKey) s.duplicate();
          else if (e.code === "KeyX" && s.copy()) {
            deleteSelection(s);
            if (!s.status.refusal) s.say(`${s.status.text.replace(/\. ⌘Z undoes\.$/, "")}; copied, ⌘V pastes it. ⌘Z undoes.`);
          }
          return;
        }
        if (e.code === "KeyZ" && !e.shiftKey) s.undo();
        else if ((e.code === "KeyZ" && e.shiftKey) || e.code === "KeyY") s.redo();
        else if (e.code === "KeyX") deleteSelection(s);
        else if (e.code === "KeyA") {
          const end = s.project.tracks.flatMap((t) => t.clips).reduce((m, c) => Math.max(m, c.start + c.length), 0);
          s.setView({ ...v, area: s.project.tracks.length && end ? { from: 0, to: end, first: 0, last: s.project.tracks.length - 1 } : null, selectedClips: [] });
        } else return;
        e.preventDefault();
        return;
      }
      if (s.room === "deck" && e.code === "KeyF" && !cmd && !e.altKey && !e.shiftKey) {
        // F: the FX card for the selection (owner's notes, 2026-12-09).
        e.preventDefault();
        if (!e.repeat) s.fxKey();
        return;
      }
      // On the Desk, a window or a menu keeps its letters and digits: M, S, 0, U and N act on the
      // strips only from outside them.
      const deskLayer = s.room === "desk" ? target?.closest('[role="dialog"], [role="menu"]') ?? null : null;
      if ((s.room === "desk" || s.room === "deck") && (e.code === "KeyM" || e.code === "KeyS") && !e.altKey && !e.shiftKey && !deskLayer) {
        // M mutes and S solos the selected strip (Desk: a channel, group bus or aux) or channel
        // (Deck: its name, or the channel of the selected clip).
        const deckId = v.selectedTrack ?? s.project.tracks.find((t) => t.clips.some((c) => c.id === v.selectedClips[0]))?.id ?? null;
        const id = s.room === "desk" ? s.deskSelected : deckId;
        const t = (s.room === "desk" ? allStrips(s.project) : s.project.tracks).find((x) => x.id === id);
        if (s.room === "desk" && id === MASTER_ID) s.say(MASTER_MS_WHY, true);
        else if (!t) s.say(s.room === "desk" ? PICK_STRIP : "Select a channel first: click its name or one of its clips.", true);
        else s.setTrack(t.id, e.code === "KeyM" ? { mute: !t.mute } : { solo: !t.solo });
        e.preventDefault();
        return;
      }
      if (s.room === "desk" && !cmd && !e.shiftKey) {
        // The Desk's keys (the Desk artifact): ← → select strips, ↑ ↓ move the selected strip's
        // fader (⌥ by 0.1 dB), 0 sets it to 0 dB, U opens its Utility and N adds a channel. In a
        // window or a menu the arrows stay theirs.
        const inLayer = deskLayer;
        if ((e.code === "ArrowLeft" || e.code === "ArrowRight") && !e.altKey && !inLayer) {
          e.preventDefault();
          const id = s.stepStrip(e.code === "ArrowRight" ? 1 : -1);
          const el = id ? document.querySelector<HTMLElement>(`[data-strip="${CSS.escape(id)}"]`) : null;
          el?.scrollIntoView({ block: "nearest", inline: "nearest" });
          // The selected strip's fader takes the focus, so ↑ ↓ work on it and it is announced.
          el?.querySelector<HTMLElement>('[role="slider"][data-guide="fader"]')?.focus({ preventScroll: true });
          return;
        }
        if ((e.code === "ArrowUp" || e.code === "ArrowDown") && !inLayer && s.deskSelected) {
          e.preventDefault();
          s.deskFaderKey((e.code === "ArrowUp" ? 1 : -1) * (e.altKey ? 0.1 : 1));
          return;
        }
        if ((e.code === "Digit0" || e.code === "Numpad0") && !e.altKey && !inLayer) {
          e.preventDefault();
          if (s.deskSelected) s.deskFaderKey(null);
          else s.say(PICK_STRIP, true);
          return;
        }
        if (e.code === "KeyU" && !e.altKey && !inLayer) {
          e.preventDefault();
          if (e.repeat) return;
          const id = s.deskSelected;
          if (!id) s.say(PICK_STRIP, true);
          else if (id === MASTER_ID) s.say("The master has no Utility in this version: its fader sets its level.", true);
          else s.setWindows(s.windows.some((w) => w.strip === id && w.key === "utility") ? [] : [{ strip: id, key: "utility" }]);
          return;
        }
        if (e.code === "KeyN" && !e.altKey && !inLayer) {
          e.preventDefault();
          if (e.repeat) return;
          // The new channel is selected and scrolled into view (the Desk artifact's addStrip).
          const id = s.addStrip("channel");
          if (id) requestAnimationFrame(() => document.querySelector(`[data-strip="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" }));
          return;
        }
      }
      if (s.room !== "deck" && (e.code === "Delete" || e.code === "Backspace")) return;
      // Hold G to see where Snap puts the selection; release applies it. ⇧G earlier, ⌥G later (p. 25).
      if (s.room === "deck" && e.code === "KeyG") {
        e.preventDefault();
        if (!e.repeat) s.snapHold(e.shiftKey ? "earlier" : e.altKey ? "later" : "nearest");
        return;
      }
      if (s.room === "deck" && e.key === "Escape" && s.snapGhost) {
        e.preventDefault();
        s.snapCancel();
        return;
      }
      // L normalizes loudness, ⇧L peak, ⌥ every channel (p. 34).
      // I opens the Audio Library, the clip manager (pp. 10–12).
      if (e.code === "KeyI" && !cmd && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        if (!e.repeat) s.toggleLibrary();
        return;
      }
      if (s.room === "deck" && e.code === "KeyL") {
        e.preventDefault();
        if (!e.repeat) s.normalize(e.shiftKey, e.altKey);
        return;
      }
      // T lines the channel up with the band; ⇧T only the selection; ⌥T by tapping (pp. 26–28).
      if (s.room === "deck" && e.code === "KeyT") {
        e.preventDefault();
        if (e.repeat) return;
        if (e.altKey) s.startTapping(e.shiftKey ? "selection" : "channel");
        else s.sync(e.shiftKey ? "selection" : "channel");
        return;
      }
      // ⌥X joins two takes with a magic crossfade (pp. 28–30).
      if (s.room === "deck" && e.code === "KeyX" && e.altKey && !e.shiftKey) {
        e.preventDefault();
        if (!e.repeat) s.magicCrossfade();
        return;
      }
      // ⌥K: Grid to beat on the selected clips, set or channel (owner's notes, 2026-12-10); K pins
      // a beat of the grid to the highlighted hit; N visits the doubtful beats (p. 25).
      if (s.room === "deck" && e.code === "KeyK" && e.altKey) {
        e.preventDefault();
        if (!e.repeat) s.followMusic();
        return;
      }
      if (s.room === "deck" && e.code === "KeyK" && !e.shiftKey) {
        e.preventDefault();
        if (!e.repeat) s.tempoKey(false);
        return;
      }
      if (s.room === "deck" && e.code === "KeyN" && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        s.nextDoubt();
        return;
      }
      // Q quantizes without stretching; ⇧Q halfway (p. 26).
      if (s.room === "deck" && e.code === "KeyQ" && !e.altKey) {
        e.preventDefault();
        if (!e.repeat) s.quantize(e.shiftKey ? 0.5 : 1);
        return;
      }
      // 1 to 9 switch the set tier (p. 33).
      const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
      if (s.room === "deck" && digit && !e.altKey && !e.shiftKey) {
        s.setTier(Number(digit[1]));
        e.preventDefault();
        return;
      }
      // ↑ ↓ swap another file in for the highlighted stretch or clip; with nothing highlighted
      // they keep scrolling the page (owner's notes, 2026-12-21).
      if (s.room === "deck" && (e.code === "ArrowUp" || e.code === "ArrowDown") && !e.shiftKey) {
        if (s.stepSwap(e.code === "ArrowDown" ? 1 : -1)) e.preventDefault();
        return;
      }
      switch (e.code) {
        case "Delete":
        case "Backspace":
          // On a lane above the channels (its name or its body), Delete belongs to the lane: a
          // focused node or block takes it. Anywhere else on a lane it takes nothing away, and
          // never the clips or the highlight below.
          if (target?.closest("[data-lane-id]")) {
            s.say("Delete takes away a focused node or block on the lane: Tab to one first. Nothing changed.", true);
            break;
          }
          deleteSelection(s);
          break;
        case "KeyY":
          s.toggleHistory();
          break;
        case "Escape":
          // Esc closes the open menu first, wherever the focus is (one menu at a time).
          if (s.windows.length) s.setWindows([]);
          else if (s.historyOpen) s.toggleHistory();
          else if (s.libraryOpen) s.toggleLibrary(false);
          else if (s.fxHost) s.openFx(null);
          else if (s.magicCard) s.openMagicCard(null);
          else if (v.lane) s.setView({ ...v, lane: null });
          else if (s.playing) s.stop();
          else s.setView({ ...v, selectedClips: [], area: null });
          break;
        case "Equal":
        case "NumpadAdd":
          s.setView(zoomStep(s.project, v, ZOOM_KEY, s.width));
          break;
        case "Minus":
        case "NumpadSubtract":
          s.setView(zoomStep(s.project, v, 1 / ZOOM_KEY, s.width));
          break;
        case "Digit0":
        case "Numpad0":
          s.setView({ ...v, t0: 0, pps: -1 });
          break;
        case "KeyE": {
          if (e.shiftKey) s.setView({ ...v, heights: {} });
          else if (v.selectedTrack) {
            const h = v.heights[v.selectedTrack] ?? ROW_H;
            const next = HEIGHTS[(HEIGHTS.indexOf(h) + 1) % HEIGHTS.length] ?? ROW_H;
            s.setView({ ...v, heights: { ...v.heights, [v.selectedTrack]: next } });
          } else s.say("Select a channel first: click its name.", true);
          break;
        }
        default:
          return;
      }
      e.preventDefault();
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.code === "KeyA") s.setAHeld(false);
      if (e.code === "KeyV") s.setRefHeld(false);
      if (e.code === "KeyB") s.setChainHold(false);
      if (e.code === "KeyG" && s.snapGhost) s.snapRelease();
    };
    const onBlur = () => {
      s.setAHeld(false);
      s.setRefHeld(false);
      s.setChainHold(false);
    };
    // Space is caught before anything under the focus sees it, so no button, box, select or
    // window's own handler takes it; only a field you type in keeps it.
    const typing = (t: EventTarget | null) => {
      const el = t instanceof HTMLElement ? t : null;
      if (!el) return false;
      if (el.isContentEditable || el.tagName === "TEXTAREA") return true;
      return el.tagName === "INPUT" && !["checkbox", "radio", "range", "button", "submit", "file", "color"].includes((el as HTMLInputElement).type);
    };
    const onSpace = (e: KeyboardEvent) => {
      // With Space only playing, Return ticks a box or picks a radio, as it presses a button.
      if (e.type === "keydown" && e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.altKey && e.target instanceof HTMLInputElement && (e.target.type === "checkbox" || e.target.type === "radio")) {
        e.preventDefault();
        e.target.click();
        return;
      }
      if (e.code !== "Space" || typing(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.type === "keydown") onKey(e);
    };
    window.addEventListener("keydown", onSpace, true);
    window.addEventListener("keyup", onSpace, true);
    window.addEventListener("keypress", onSpace, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onSpace, true);
      window.removeEventListener("keyup", onSpace, true);
      window.removeEventListener("keypress", onSpace, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [s]);

  // A click anywhere but ⌘K's card sets K's pending tempo node (owner's notes, 2026-12-10:
  // "Before committing to the node by clicking elsewhere").
  const kPending = s.tempoK !== null;
  useEffect(() => {
    if (!kPending) return;
    const onClick = (e: MouseEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest("[data-k-card]")) return;
      if (s.tempoK) s.tempoKCommit();
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [s, kPending]);

  const p: Project = s.project;
  return (
    <div style={{ display: "grid", gridTemplateRows: "auto 1fr", height: "100vh", padding: "10px 14px", boxSizing: "border-box", gap: 10 }}>
      <Opening />
      <header className="md-topbar" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }} aria-label="Top bar">
        <Mark size={18} />
        <h1 className="md-wordmark" style={{ margin: "0 6px 0 0" }} title={`Build ${build}`}>Michael Dawson</h1>
        <button className="md-btn md-project" title={`${s.projectName ?? "Untitled"}${s.versionFile ? ` (${s.versionFile})` : ""}`} data-guide="project" onClick={() => void s.toggleProjects()} aria-pressed={s.projectsOpen} aria-keyshortcuts="Meta+O" data-testid="project">
          <b className="md-project-title">{s.projectName ?? "Untitled"}</b>{s.versionNumber ? ` · v${s.versionNumber}` : ""} · <span data-testid="save-state">{saveWords(s)}</span>
        </button>
        <button className="md-btn" data-guide="projects-button" data-testid="projects-button" onClick={() => void s.toggleProjects()} aria-pressed={s.projectsOpen} aria-keyshortcuts="Meta+O" title="Projects: open, save and start projects (⌘O)">Projects</button>
        <div className="md-room-tabs" data-guide="rooms" role="tablist" aria-label="Rooms">
          {(["deck", "desk", "automation"] as const).map((r) => (
            <button key={r} role="tab" aria-selected={s.room === r} aria-controls="md-room" onClick={() => s.setRoom(r)} {...(r === "automation" ? { "aria-keyshortcuts": "A" } : {})}>{r === "deck" ? "Deck" : r === "desk" ? "Desk" : "Automation"}</button>
          ))}
        </div>
        <button className="md-btn md-primary" data-guide="play" style={{ minWidth: 104 }} onClick={() => void s.togglePlay()} aria-keyshortcuts="Space">{s.playing ? "Stop" : "Play"}</button>
        <button className="md-btn" data-guide="undo" onClick={() => s.undo()} disabled={!s.history.canUndo} aria-label={`Undo ${s.history.undoLabel ?? ""}`} title={s.history.undoLabel ? `Undo ${s.history.undoLabel} (⌘Z)` : "Nothing to undo"}>Undo</button>
        <button className="md-btn" data-guide="redo" onClick={() => s.redo()} disabled={!s.history.canRedo} aria-label={`Redo ${s.history.redoLabel ?? ""}`} title={s.history.redoLabel ? `Redo ${s.history.redoLabel} (⇧⌘Z)` : "Nothing to redo"}>Redo</button>
        <span data-testid="time" data-guide="time" style={{ fontFamily: "var(--md-mono)", fontVariantNumeric: "tabular-nums", minWidth: 120 }}>{timeLabel(p, s.view.playhead)}</span>
        <button className="md-btn" data-guide="history" onClick={() => s.toggleHistory()} aria-pressed={s.historyOpen} aria-keyshortcuts="Y">History</button>
        <button className="md-btn" data-guide="help-button" data-testid="help-button" onClick={() => s.toggleFaq(!s.faqOpen)} aria-pressed={s.faqOpen} aria-keyshortcuts="Shift+H" title="Help and FAQ: every answer, with search (⇧H). H shows what anything is.">Help</button>
        <button className="md-btn" data-guide="import" title="Import audio onto new channels. ⌥-click: into the selected channel's folder, for ↑ ↓ to swap in. Or drop files on a channel's name." onClick={(e) => { takesOf.current = e.altKey ? (s.view.selectedTrack ?? "") : undefined; if (takesOf.current === "") { s.say("Select a channel first: click its name. ⌥-Import files under it, for ↑ ↓ to swap in.", true); return; } file.current?.click(); }}>Import audio</button>
        <button className="md-btn" data-guide="library" data-testid="library-button" onClick={() => s.toggleLibrary()} aria-pressed={s.libraryOpen} aria-keyshortcuts="I" title="The Audio Library: your files in folders and where each is used (I)">Library</button>
        <RefButton s={s} />
        {s.dropouts > 0 && <span className="md-chip" role="status" data-testid="dropouts" data-guide="dropouts" title="Times playback ran short since the app opened: the mix could not be rendered in time" style={{ borderColor: "var(--md-red)", color: "var(--md-red)" }}>Dropouts: {s.dropouts}</span>}
        {s.chainHold && <span className="md-chip" role="status" data-testid="chain-hold" data-guide="chain-hold" style={{ borderColor: "var(--md-amber)", color: "var(--md-amber)" }}>B · bypassed: {s.chainHold.name}</span>}
        <button className="md-btn" data-guide="audio-input" onClick={() => s.toggleInput()} aria-pressed={s.inputOpen}>Record</button>
        <button className="md-btn" data-guide="export" onClick={() => s.toggleExport()} aria-pressed={s.exportOpen}>Export</button>
        <button className="md-btn" data-guide="settings" onClick={() => s.toggleSettings()} aria-pressed={s.settingsOpen}>Settings</button>
        <input ref={file} type="file" accept="audio/*,.wav,.aif,.aiff,.flac,.mp3,.mid,.midi" multiple hidden data-testid="import-input" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; void s.importFiles(f, takesOf.current); takesOf.current = undefined; }} />
        {s.pendingFolder ? (
          <button className="md-btn" data-guide="workspace" onClick={() => void s.allowFolder()}>Allow {s.pendingFolder.name}</button>
        ) : <button className="md-btn" data-guide="workspace" style={{ maxWidth: 190, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} aria-label={s.workspace ? `Folder: ${s.workspace.name}` : "Choose workspace folder"} onClick={() => void Workspace.pick().then((w) => s.useWorkspace(w)).catch(() => s.say("No folder was chosen. Imports stay in the browser's private storage until you choose one."))} title={`${s.workspace ? `Folder: ${s.workspace.name}. ` : ""}Choose the workspace folder where the Audio Library and projects live`}>{s.workspace ? s.workspace.kind === "private" ? "Folder: this browser" : `Folder: ${s.workspace.name}` : "Choose folder"}</button>}
        <output data-testid="status" data-guide="status" role="status" aria-live="polite" title={s.status.text} style={{ marginLeft: "auto", flex: "1 1 200px", minWidth: 0, maxWidth: 420, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", fontFamily: "var(--md-mono)", fontSize: "calc(12px * var(--md-type, 1))", padding: "4px 10px", borderRadius: 999, border: `1px solid ${s.status.refusal ? "var(--md-red)" : "var(--md-line)"}`, background: "var(--md-surface-1)" }}>{s.status.text}</output>
      </header>
      <main
        ref={deckBox}
        style={{ position: "relative", minHeight: 0 }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          // A file dragged from the Audio Library: one more use (p. 12). On a channel's row it
          // lands under the pointer, on the magnet; on a channel's name at the playhead; elsewhere
          // on a new channel.
          const lib = e.dataTransfer.getData(LIBRARY_DRAG);
          if (lib) {
            const cv = document.querySelector<HTMLCanvasElement>("[data-testid='deck-canvas']");
            const r = cv?.getBoundingClientRect();
            const head0 = (e.target as HTMLElement).closest?.("[data-testid^='channel-']");
            const hi = head0 ? Number(head0.getAttribute("data-testid")!.slice(8)) : NaN;
            // A synced file lands where it was synced; ⌘ (the magnet off) drops it at the pointer.
            const free = e.metaKey || e.ctrlKey;
            if (Number.isInteger(hi) && s.project.tracks[hi]) return void s.placeFromLibrary(lib, s.project.tracks[hi]!.id, s.view.playhead, free);
            if (s.room === "deck" && r && e.clientX >= r.left && e.clientY >= r.top) {
              const row = rowAt(s.project, s.view, e.clientY - r.top);
              const t = s.project.tracks[row];
              if (t) return void s.placeFromLibrary(lib, t.id, Math.max(0, tAt(s.project, s.view, e.clientX - r.left)), free);
            }
            return void s.placeFromLibrary(lib, null, undefined, free);
          }
          // Dropped on a channel's name, the files are filed under that channel.
          const head = (e.target as HTMLElement).closest?.("[data-testid^='channel-']");
          const i = head ? Number(head.getAttribute("data-testid")!.slice(8)) : NaN;
          void s.importFiles([...e.dataTransfer.files], Number.isInteger(i) ? s.project.tracks[i]?.id : undefined);
        }}
        id="md-room"
        role="tabpanel"
        aria-label={s.room === "deck" ? "The Deck" : s.room === "desk" ? "The Desk" : "Automation"}
      >
        {s.room === "automation" ? (
          <Automation
            project={p}
            view={s.view}
            playing={s.playing}
            onView={(v) => s.setView(v)}
            onEdit={(label, edit) => s.edit(label, edit)}
            onSay={(t, r) => s.say(t, r)}
            riderView={s.riderView}
            smartView={s.smartView}
          />
        ) : s.room === "desk" ? (
          <Desk
            project={p}
            satView={s.satView}
            shaperView={s.shaperView}
            satScope={s.satScope}
            satLoud={s.satLoud}
            masterState={s.masterState}
            masterReport={s.masterReport}
            masterEqReport={s.masterEqReport}
            bounceStates={s.bounceStates}
            selected={s.deskSelected}
            windows={s.windows}
            meters={s.meters}
            compGain={s.compGain}
            autoGainDb={s.autoGainDb}
            renderState={s.renderState}
            aHeld={s.aHeld}
            armed={s.armed}
            playing={s.playing}
            playhead={s.view.playhead}
            onArm={(id) => s.armFader(id)}
            onArmParam={(strip, mod, label, point) => s.armParam(strip, mod, label, point)}
            onAUsed={(words) => s.useA(words)}
            onRide={(id, db) => s.ride(id, db)}
            onSelect={(id, add) => s.selectStrip(id, add)}
            linked={s.deskLinked}
            onEdit={(label, edit) => s.edit(label, edit)}
            onPreview={(q) => s.preview(q)}
            onWindows={(w) => s.setWindows(w)}
            onTrack={(id, patch) => s.setTrack(id, patch)}
            onCopyTile={(id, k, n) => s.copyTileSettings(id, k, n)}
            presets={s.presets}
            riderView={s.riderView}
            riderLanes={s.riderLanes}
            smartView={s.smartView}
            fitView={s.fitView}
            onFitDials={s.onFitDials}
            onFitBefore={s.onFitBefore}
            onFitFlag={s.onFitFlag}
            onFitSave={(id, what) => void s.onFitSave(id, what)}
            onSmartAgain={s.onSmartAgain}
            onSmartWriteIn={s.onSmartWriteIn}
            onLoopSpan={s.onLoopSpan}
            loopSpan={s.loopSpan}
            compView={s.compView}
            {...(s.compAudition ? { compAudition: s.compAudition } : {})}
            onCompAudition={s.onCompAudition}
            onTogglePlay={() => void s.togglePlay()}
            reverbQuadView={s.reverbQuadView}
            onChooseImpulse={s.onChooseImpulse}
            {...(s.reverbAudition ? { reverbAudition: s.reverbAudition } : {})}
            onReverbAudition={s.onReverbAudition}
            eqSpectrum={s.eqSpectrum}
            panView={s.panView}
            sendCompView={s.sendCompView}
            onMotion={s.onMotion}
            onPanHold={s.panHold}
            {...(s.riderAudition ? { riderAudition: s.riderAudition } : {})}
            onRiderAudition={s.onRiderAudition}
            {...(s.eqSweep ? { eqSweep: s.eqSweep } : {})}
            onEqSweep={s.onEqSweep}
            onEqSweepCommit={s.commitEqSweep}
            eqMoved={s.eqMoved}
            {...(s.eqListen ? { eqListen: s.eqListen } : {})}
            onEqListen={s.onEqListen}
            {...(s.eqSolo ? { eqSolo: s.eqSolo } : {})}
            onEqSolo={s.onEqSolo}
            eqReadout={s.eqReadout}
            eqLevels={s.eqLevels}
            onSeek={s.onSeek}
            meqView={s.meqView}
            onMeqRef={s.onMeqRef}
            onMeqAudition={s.onMeqAudition}
            onMaxAudition={s.onMaxAudition}
            metricsView={s.metricsView}
            onMetricsRef={s.onMetricsRef}
            onMetricsHear={s.onMetricsHear}
            onRefuse={(why) => s.say(why, true)}
            monitor={s.monitor}
            onMonitor={(k) => s.setMonitor(k)}
            onAddStrip={(kind) => s.addStrip(kind)}
          />
        ) : (
        <Deck
          aHeld={s.aHeld}
          onToggleLanes={(id) => s.toggleLanes(id)}
          project={p}
          view={s.view}
          clipTitle={(id) => s.clipTitle(id)}
          peaks={s.peaks}
          peaksVersion={s.peaksVersion}
          onView={(v) => s.setView(v)}
          onLocate={(t) => s.seek(t)}
          onHighlight={(t) => s.highlighted(t)}
          onEdit={(label, edit, select) => s.edit(label, edit, select)}
          onSay={(t, r) => s.say(t, r)}
          onTrack={(id, patch) => s.setTrack(id, patch)}
          recArmed={s.recArmed}
          liveTake={s.liveTake}
          onArmRecord={(id) => void s.armRecord(id)}
          onTier={(n) => s.setTier(n)}
          snap={s.snapGhost}
          anchors={s.anchors}
          onChip={(id, mods) => {
            const sel = s.view.selectedClips;
            if (id === "swap") s.stepSwap(1);
            else if (id === "meet-prev") s.meetNeighbour(-1);
            else if (id === "meet-next") s.meetNeighbour(1);
            else if (id === "normalize") s.normalize(!!mods?.shift, !!mods?.alt);
            else if (id === "snap") {
              s.snapHold("nearest");
              s.snapRelease();
            } else if (id === "quantize") s.quantize(1);
            else if (id === "sync") s.sync("channel");
            else if (id === "set") s.makeSet();
            else if (id === "break") s.breakSet();
            else if (id === "rename") s.startNaming();
            else if (id === "jump") s.jumpToSetTier();
            else if (id === "punch") void s.punch();
            else if (id === "magic") s.magicCrossfade();
            else if (id === "fx") s.fxKey();
            else if (id === "split") s.split();
            else if (id === "trim-start") s.trimToPlayhead("start");
            else if (id === "trim-end") s.trimToPlayhead("end");
            else if (id === "merge") s.merge();
            else if (id === "in-library") s.showInLibrary();
            else if (id === "all-uses") s.selectAllUses();
            else if (id === "how" && sel[0]) s.openMagicCard(sel[0]);
            else if (id === "seam-edge") s.seamEdgeToEdge();
            else if (id === "seam-crossfade") s.seamKeep();
            else if (id === "seam-magic") s.magicCrossfade();
          }}
          seam={s.seam}
          onSeam={(left, right) => s.offerSeam(left, right)}
          shake={s.shake}
          returnAt={s.returnAt}
          markIn={s.markIn}
          loop={s.loopRange}
          fxStale={s.fxStale}
          gainHost={s.fxHost}
          // The FX card steps aside while its effect's window is open: Render and Discard are in
          // the window's header (one menu at a time, owner's notes, 2026-12-10).
          overlay={s.fxHost && !s.windows.some((w) => w.strip === s.fxHost) ? (
            <FxCard project={p} host={s.fxHost} state={s.fxState(s.fxHost)} onAdd={(k) => s.addFx(k)} onOpen={(m) => s.openFxWindow(m)} onPolarity={() => s.togglePolarity(s.fxHost ?? undefined)} onReverse={() => s.removeReverse()} onTape={(e) => s.addTapeFx(e)} onRender={() => void s.renderFx()} onDiscard={() => s.discardFx()} onAutoGain={(on) => s.setFxAutoGain(on)} onClose={() => s.openFx(null)} />
          ) : null}
          sparkle={s.sparkle}
          magicNote={s.magicNote}
          magicCard={s.magicCard ? (s.project.tracks.flatMap((t) => t.clips).find((c) => c.id === s.magicCard) ?? null) : null}
          onMagicStep={(id, change) => (change === null ? s.openMagicCard(null) : s.magicStep(id, change))}
          naming={s.namingSet ? { id: s.namingSet, name: s.project.sets.find((x) => x.id === s.namingSet)?.name ?? "" } : null}
          onName={(n) => (n === null ? s.stopNaming() : s.nameSet(s.namingSet!, n))}
          click={s.click}
          tapping={s.tapping}
          onTapping={(a) => (a === "virtual" ? s.virtualTaps() : s.cancelTapping())}
          onGridEdit={(c) => s.gridEdit(c)}
          onMelodyMidi={(id, f) => void s.importMelody(id, f)}
          tempoK={s.tempoK}
          onTempoK={(a) => (a === "commit" ? s.tempoKCommit() : a === "cancel" ? s.tempoKCancel() : s.tempoKCount(a.count))}
          onGrid={(a) => {
            if (a === "follow") s.followMusic();
            else if (a === "doubt") s.nextDoubt();
            else if (a === "reset") s.resetGrid();
            else s.toggleClick();
          }}
        />
        )}
        {s.room === "deck" && (
          <FxWindows
            project={p}
            windows={s.windows}
            renderState={s.renderState}
            noiseView={s.noiseView}
            noiseStats={s.noiseStats}
            noiseLook={s.noiseLook}
            pitchView={s.pitchView}
            onMidiTrack={(i) => s.useMidiTrack(i)}
            onImportMelody={(id, f) => void s.importMelody(id, f)}
            onMelodyTone={(id) => s.setMelodyTone(id)}
            onBlip={(c) => s.blip(c)}
            bloomView={s.bloomView}
            bloomLoomView={s.bloomLoomView}
            satView={s.satView}
            shaperView={s.shaperView}
            chorusView={s.chorusView}
            chorusQuadView={s.chorusQuadView}
            reverbQuadView={s.reverbQuadView}
            onChooseImpulse={s.onChooseImpulse}
            spectralView={s.spectralView}
            delayView={s.delayView}
            onPanHold={s.panHold}
            onNoiseSeek={s.onNoiseSeek}
            onSeek={s.onSeek}
            onTogglePlay={() => void s.toggleFxPlay()}
            {...(s.noiseAudition ? { noiseAudition: s.noiseAudition } : {})}
            onNoiseAudition={s.onNoiseAudition}
            playing={s.playing}
            playhead={s.view.playhead}
            onEdit={(label, edit) => s.edit(label, edit)}
            onPreview={(q) => s.preview(q)}
            onWindows={(w) => s.setWindows(w)}
            presets={s.presets}
            fx={{ state: (h) => s.fxState(h), onRender: () => void s.renderFx(), onDiscard: () => s.discardFx(), onAutoGain: (on) => s.setFxAutoGain(on) }}
          />
        )}
        {s.historyOpen && (
          <HistoryWindow
            entries={s.history.entries}
            isOff={(id) => s.history.isOff(id)}
            channelName={(id) => s.project.tracks.find((t) => t.id === id)?.name ?? "Removed channel"}
            note={s.historyNote}
            now={Date.now()}
            onSwitch={(id, on) => s.switchEntry(id, on)}
            onSwitchMany={(ids, on) => s.switchMany(ids, on)}
            onBackTo={(id) => s.backTo(id)}
            onClose={() => s.toggleHistory()}
          />
        )}
        {s.notesOpen && (
          <section className="md-notes md-glass" role="dialog" aria-label="Notes" data-guide="notes" data-testid="notes" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); s.toggleNotes(false); } }}>
            <header style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
              <strong style={{ fontSize: "calc(13px * var(--md-type, 1))" }}>Notes</strong>
              <span style={{ color: "var(--md-text-3)", fontSize: "calc(11.5px * var(--md-type, 1))" }}>{s.notes.length} {s.notes.length === 1 ? "note" : "notes"}</span>
              <button type="button" className="md-btn" style={{ marginLeft: "auto", padding: "2px 8px" }} onClick={() => s.toggleNotes(false)} aria-label="Close Notes">Close</button>
            </header>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const input = e.currentTarget.elements.namedItem("note") as HTMLInputElement;
                const text = input.value;
                input.value = "";
                // Cleared at once so the next note can be typed; put back if it was not saved.
                void s.writeNote(text, pointer.current, build).then((ok) => { if (!ok && input.value === "") input.value = text; });
              }}
            >
              <input name="note" autoFocus aria-label="Note" placeholder="A one-line note. Return saves it, Esc closes." />
            </form>
            <ol className="md-notes-list" aria-label="Notes written so far, newest first">
              {s.notes.length === 0 && <li style={{ color: "var(--md-text-3)" }}>No notes yet.</li>}
              {s.notes.map((n, i) => (
                <li key={`${n.when}-${i}`} data-testid="note-row"><span className="md-note-when">{n.when}</span>{n.text}</li>
              ))}
            </ol>
          </section>
        )}
        {s.inputOpen && <InputPanel s={s} />}
        {s.settingsOpen && <SettingsPanel s={s} build={build} isolated={isolated} />}
        {s.libraryOpen && <LibraryPanel s={s} />}
        {s.syncing && <SyncWindow s={s} />}
        {s.saveDialog && <SaveDialog s={s} />}
        {s.projectsOpen && <ProjectsPanel s={s} />}
        {s.restoreOffer && (
          <div className="md-win md-glass md-restore" role="alertdialog" ref={(el) => { if (el && !el.contains(document.activeElement)) el.querySelector<HTMLButtonElement>("button")?.focus(); }} aria-label="Restore autosave" data-guide="restore" style={{ left: "50%", top: 90, transform: "translateX(-50%)" }}>
            <div className="md-wbody">
              <p>An autosave of <b>{s.restoreOffer.name ?? "an untitled project"}</b> from {new Date(s.restoreOffer.modified).toLocaleString()} was not saved as a version. Restore it?</p>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="md-btn md-primary" onClick={() => void s.restoreAutosave()}>Restore</button>
                <button className="md-btn" onClick={() => void s.discardAutosave()}>Discard it</button>
              </div>
            </div>
          </div>
        )}
        {s.guideOn && <GuideCard help={help.help} anchor={help.anchor} tourOpen={s.tourOpen} onSheet={() => s.toggleSheet(true)} onTour={() => s.toggleTour()} onFaq={() => s.toggleFaq(true, helpStart(help.help?.key ?? null))} onClose={() => s.toggleGuide(false)} />}
        {s.faqOpen && <FaqWindow start={s.faqStart} onClose={() => s.toggleFaq(false)} />}
        {s.guideOn && s.tourOpen && <TourCard done={s.tourDone} current={s.tourStep} onStep={(n) => s.setTourStep(n)} onSetUp={(n) => void s.tourSetUp(n)} onClose={() => s.toggleTour(false)} />}
        {s.sheetOpen && <ShortcutSheet onClose={() => s.toggleSheet(false)} index={searchIndex(p)} onGo={(place) => s.goTo(place)} />}
        {s.exportOpen && (
          <ExportPanel
            state={s.exportState}
            results={s.exportResults}
            heard={formatOf(p)}
            rate={p.rate}
            hasSelection={s.view.area !== null}
            now={performance.now()}
            onChoice={(c) => s.setExport(c)}
            onRender={() => s.renderExport()}
            onCancel={() => s.cancelExport()}
            onSave={(m) => void s.saveExport(m)}
            targets={stemTargets(p)}
            stems={s.exportStems}
            onSaveStems={() => void s.saveStems()}
            onSaveBundle={() => void s.saveBundle()}
            onClose={() => s.toggleExport()}
          />
        )}
        {!s.pendingRide && s.armed.size > 0 && (
          // While anything is armed: how the rides write (owner's list for version 8).
          <div className="md-context md-glass" role="toolbar" aria-label="Ride mode" data-testid="ride-mode">
            <span>{s.armed.size === 1 ? "1 lane armed" : `${s.armed.size} lanes armed`}</span>
            <span className="md-lbl">Ride</span>
            {RIDE_MODES.map((m) => (
              <button key={m} className="md-wb" data-testid={`ride-${m}`} aria-pressed={s.rideMode === m} title={m === "touch" ? "Returns to the lane when you let go" : m === "latch" ? "Holds the last value until Stop" : "Moves the lane up or down by as much as you move, instead of replacing it"} onClick={() => s.setRideMode(m)}>{m[0]!.toUpperCase() + m.slice(1)}</button>
            ))}
          </div>
        )}
        {s.pendingRide && (
          <div className="md-context md-glass" role="toolbar" aria-label="Ride" data-testid="ride-strip">
            <span>Ride on {laneName(p, parseLaneKey(s.pendingRide.key).ref)} · {[...p.tracks, ...p.auxes].find((t) => t.id === s.pendingRide!.strip)?.name}</span>
            <span className="md-lbl">Detail</span>
            {(["low", "medium", "high"] as const).map((d) => (
              <button key={d} className="md-wb" aria-pressed={s.detail === d} onClick={() => s.setDetail(d)}>{d[0]!.toUpperCase() + d.slice(1)}</button>
            ))}
            <button className="md-btn md-primary" onClick={() => s.keepRide()} aria-keyshortcuts="Enter">Keep</button>
            <button className="md-btn" onClick={() => s.discardRide()} aria-keyshortcuts="Escape">Discard</button>
          </div>
        )}
        {toast && (
          <div key={toast.n} role="presentation" data-testid="toast" data-refusal={toast.refusal || undefined} className={toast.refusal ? "md-glass md-refused" : "md-glass"} style={{ position: "absolute", zIndex: 40, left: "50%", bottom: 40, transform: "translateX(-50%)", padding: "6px 14px", borderRadius: 999, border: `1px solid ${toast.refusal ? "var(--md-red)" : "var(--md-line)"}`, maxWidth: "70%", pointerEvents: "none" }}>{toast.text}</div>
        )}
      </main>
    </div>
  );
}

/** A panel takes focus when it opens and gives it back where it was when it closes. */
export function usePanelFocus<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T>(null);
  const [back] = useState<Element | null>(() => document.activeElement);
  useEffect(() => {
    if (ref.current && !ref.current.contains(document.activeElement)) ref.current.focus();
    return () => {
      const el = back as HTMLElement | null;
      if (el && el.isConnected && typeof el.focus === "function") el.focus();
    };
  }, [back]);
  return ref;
}

const dbOf = (peak: number) => (peak > 0 ? Math.max(-60, 20 * Math.log10(peak)) : -60);

const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;

/** Settings: what the caches and storage hold, and Clear cache (spec: systems/engine.md). */
/** The text sizes Settings offers (version 8: readable type, apart from zoom). */
const TEXT_SIZES = [1, 1.15, 1.3, 1.5] as const;

function SettingsPanel({ s, build, isolated }: { s: Session; build: string; isolated: boolean }) {
  const ref = usePanelFocus<HTMLDivElement>();
  const c = s.cache;
  return (
    <div ref={ref} tabIndex={-1} className="md-win md-glass md-export" role="dialog" aria-label="Settings" data-guide="settings-panel" style={{ right: 454, top: 112 }} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); s.toggleSettings(false); } }}>
      <header style={{ ["--plate" as string]: "var(--md-surface-2)", ["--edge" as string]: "var(--md-line)", cursor: "default" }}>
        <b>Settings</b>
        <span style={{ flex: 1 }} />
        <button className="md-wb" aria-label="Close Settings" onClick={() => s.toggleSettings(false)}>×</button>
      </header>
      <div className="md-wbody md-export-body">
        <fieldset data-guide="text-size" data-testid="text-size" style={{ marginBottom: 12 }}>
          <legend>Text size</legend>
          {TEXT_SIZES.map((t) => (
            <label key={t} style={{ marginRight: 12 }}><input type="radio" name="md-text-size" checked={s.textSize === t} onChange={() => s.setTextSize(t)} /> {Math.round(t * 100)} %</label>
          ))}
          <p className="md-export-note">Makes every word larger or smaller, apart from the timeline's zoom; it is kept in this browser.</p>
        </fieldset>
        <h3 style={{ margin: "0 0 6px", fontSize: "calc(13px * var(--md-type, 1))" }}>Cache</h3>
        {!c ? (
          <p className="md-export-note">Measuring…</p>
        ) : (
          <dl className="md-input-facts">
            <dt>Renders</dt><dd data-testid="cache-size">{mb(c.pageBytes + c.workerBytes)} of renders kept in memory: processed clips, auxes and bounces. Each can be made again from its recipe.</dd>
            <dt>Engines</dt><dd data-testid="cache-engine">{mb(c.engineBytes)} reserved by the two engines. It does not shrink; freed space is used again.</dd>
            <dt>Storage</dt><dd data-testid="cache-storage">{c.storageBytes === null ? "The browser does not say how much it stores." : `${mb(c.storageBytes)} of the browser's private storage used${c.storageQuota ? ` (it allows ${mb(c.storageQuota)})` : ""}: imported audio and projects, never cleared here.`}</dd>
          </dl>
        )}
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <button className="md-btn" data-guide="clear-cache" onClick={() => void s.clearCache()}>Clear cache</button>
          <button className="md-btn" onClick={() => void s.refreshCache()}>Measure again</button>
        </div>
        {/* The engine's words live here, not in the top bar (Nielsen review of revision 4, H2). */}
        <h3 style={{ margin: "14px 0 6px", fontSize: "calc(13px * var(--md-type, 1))" }}>About</h3>
        <dl className="md-input-facts">
          <dt>Build</dt><dd data-testid="build" data-guide="build">Build {build}</dd>
          <dt>Memory</dt><dd data-testid="isolation" data-guide="isolation">{isolated ? "Shared memory is on." : "Shared memory is off; using message transfer."}</dd>
        </dl>
        <h3 style={{ margin: "14px 0 6px", fontSize: "calc(13px * var(--md-type, 1))" }}>Fonts</h3>
        <p className="md-export-note" data-testid="font-licences">Instrument Serif, Manrope and DM Mono, inlined in this file, each under the SIL Open Font License 1.1. {FONT_COPYRIGHTS.join(" ")}</p>
        <details>
          <summary className="md-export-note" style={{ cursor: "pointer" }}>The licence</summary>
          <pre style={{ whiteSpace: "pre-wrap", font: "calc(11px * var(--md-type, 1))/1.4 var(--md-mono)", maxHeight: 220, overflow: "auto", color: "var(--md-text-2)" }}>{OFL_TEXT}</pre>
        </details>
      </div>
    </div>
  );
}

/** The fonts' copyright lines, from their licence files (each font also keeps them in its names). */
const FONT_COPYRIGHTS = [OFL_SERIF, OFL_MANROPE, OFL_MONO].map((t) => t.split("\n")[0]!.trim() + ".");
/** The SIL Open Font License 1.1, the same text for all three (from its first line after the notice). */
const OFL_TEXT = OFL_MANROPE.slice(OFL_MANROPE.indexOf("This Font Software"));

/** Audio input: what opened, which inputs a take records, the round trip and the input meters. */
function InputPanel({ s }: { s: Session }) {
  const r = s.recorder;
  const ref = usePanelFocus<HTMLDivElement>();
  const onOff = (v: boolean | null) => (v === null ? "unknown" : v ? "on" : "off");
  return (
    <div ref={ref} tabIndex={-1} className="md-win md-glass md-export" role="dialog" aria-label="Record" data-guide="input-panel" style={{ right: 16, top: 60 }} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); s.toggleInput(false); } }}>
      <header style={{ ["--plate" as string]: "var(--md-surface-2)", ["--edge" as string]: "var(--md-line)", cursor: "default" }}>
        <b>Record</b>
        <span style={{ flex: 1 }} />
        <button className="md-wb" aria-label="Close Record" onClick={() => s.toggleInput(false)}>×</button>
      </header>
      <div className="md-wbody md-export-body">
        {!r ? (
          <>
            <p className="md-export-note">Press R on the Deck to arm the selected channel; with no channel yet, R adds one. Armed, Space records from the playhead, or over a highlighted area on that channel, and Space again stops. The input opens when you arm.</p>
            <button className="md-btn" data-testid="record-arm-key" onClick={() => void s.armKey()}>{s.project.tracks.length ? "Arm the selected channel (R)" : "Add a channel and arm it (R)"}</button>
          </>
        ) : (
          <>
            <dl className="md-input-facts">
              <dt>Device</dt><dd data-testid="input-device">{r.input.label || "Unnamed input"}</dd>
              <dt>Inputs</dt><dd data-testid="input-count">{r.inputCount} opened. Browsers number an interface's inputs but do not pass on their names.</dd>
              <dt>Opened</dt><dd data-testid="input-opened">{r.inputCount === 1 ? "input 1" : r.inputCount === 2 ? "inputs 1 and 2" : `inputs 1 to ${r.inputCount}`} at {(r.input.sampleRate ?? r.context.sampleRate) / 1000} kHz</dd>
              <dt>Processing</dt><dd>echo cancellation {onOff(r.input.echoCancellation)}, noise suppression {onOff(r.input.noiseSuppression)}, automatic gain {onOff(r.input.autoGainControl)}</dd>
              <dt>Output</dt><dd>{r.output}</dd>
            </dl>
            {r.rateWarning && <p className="md-export-note" role="status">{r.rateWarning}</p>}
            <fieldset disabled={s.punching} data-guide="input-choice">
              <legend>Record from</legend>
              {inputChoices(r.inputCount).map((c) => (
                <label key={c.value}><input type="radio" name="md-input" checked={s.inputChoice === c.value} onChange={() => s.setInputChoice(c.value)} /> {c.label}</label>
              ))}
            </fieldset>
            <fieldset data-guide="input-meter">
              <legend>Input level</legend>
              {Array.from({ length: r.inputCount }, (_, i) => i).map((i) => (
                <label key={i} style={{ display: "flex", alignItems: "center", gap: 6, width: "100%" }}>
                  {`In ${i + 1}`}
                  <meter aria-label={`Input ${i + 1} level`} min={-60} max={0} high={-6} value={dbOf(s.inputLevels[i] ?? 0)} style={{ flex: 1 }} />
                  <span className="md-state">{dbOf(s.inputLevels[i] ?? 0).toFixed(0)} dB</span>
                </label>
              ))}
            </fieldset>
            <fieldset disabled={s.punching || s.playing} data-guide="round-trip">
              <legend>Round trip</legend>
              <button className="md-btn" onClick={() => void s.calibrate()}>Calibrate</button>
              <label>
                <input aria-label="Round trip in samples" type="number" min={0} step={1} value={s.roundTrip} onChange={(e) => s.setRoundTrip(Number(e.target.value))} style={{ width: 80 }} /> samples
              </label>
              <span data-testid="calibration" className="md-state">{s.calibration}</span>
            </fieldset>
            <p className="md-export-note">Listen through the interface's own monitoring: the app does not play the input back.</p>
          </>
        )}
      </div>
    </div>
  );
}

function saveWords(s: Session): string {
  switch (s.saveState) {
    case "saved":
      return "Saved";
    case "empty":
      return "Not saved yet";
    case "autosaved":
      return `Autosaved ${Math.max(0, Math.round((Date.now() - (s.autosavedAt ?? Date.now())) / 1000))} s ago`;
    default:
      return "Unsaved changes";
  }
}

/** ⇧⌘S (or the first ⌘S): a new version with an optional note; the first time also a name. */
function SaveDialog({ s }: { s: Session }) {
  const first = s.saveDialog === "first";
  return (
    <form
      className="md-win md-glass md-export"
      role="dialog"
      aria-label={first ? "Save project" : "Save new version"}
      data-guide="save-dialog"
      style={{ left: "50%", top: 90, transform: "translateX(-50%)" }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); s.closeSaveDialog(); } }}
      onSubmit={(e) => {
        e.preventDefault();
        const f = e.currentTarget.elements;
        const name = first ? (f.namedItem("name") as HTMLInputElement).value : null;
        void s.saveVersion((f.namedItem("note") as HTMLInputElement).value, name);
      }}
    >
      <header style={{ ["--plate" as string]: "var(--md-surface-2)", ["--edge" as string]: "var(--md-line)", cursor: "default" }}>
        <b>{first ? "Save project" : `New version of ${s.projectName}`}</b>
        <span style={{ flex: 1 }} />
        <button type="button" className="md-wb" aria-label="Close save" onClick={() => s.closeSaveDialog()}>×</button>
      </header>
      <div className="md-wbody md-export-body">
        {first && <label style={{ display: "block", marginBottom: 8 }}>Name <input name="name" autoFocus aria-label="Project name" defaultValue="" style={{ width: "100%" }} /></label>}
        <label style={{ display: "block", marginBottom: 8 }}>Note (optional) <input name="note" autoFocus={!first} aria-label="Version note" placeholder="shorter intro" style={{ width: "100%" }} /></label>
        <p className="md-export-note">Saved in Projects/ in {s.workspace?.name ?? "private storage in this browser"}. Older versions are never overwritten.</p>
        <button className="md-btn md-primary" type="submit">Save</button>
      </div>
    </form>
  );
}

/** ⌘O: the projects in the workspace, each with its versions (p. 2, Project Browser). */
function ProjectsPanel({ s }: { s: Session }) {
  const [sure, setSure] = useState(false);
  const ref = usePanelFocus<HTMLDivElement>();
  return (
    <div ref={ref} tabIndex={-1} className="md-win md-glass md-export" role="dialog" aria-label="Projects" data-guide="projects-panel" style={{ left: 16, top: 100 }} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); void s.toggleProjects(false); } }}>
      <header style={{ ["--plate" as string]: "var(--md-surface-2)", ["--edge" as string]: "var(--md-line)", cursor: "default" }}>
        <b>Projects</b>
        <span className="md-chip">{s.workspace?.name ?? "Private storage in this browser"}</span>
        <span style={{ flex: 1 }} />
        <button className="md-wb" aria-label="Close Projects" onClick={() => void s.toggleProjects(false)}>×</button>
      </header>
      <div className="md-wbody md-export-body">
        <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
          <button className="md-btn" onClick={() => void s.newProject()}>New project</button>
          <button className="md-btn" onClick={() => void s.reopenLast()}>Reopen last session</button>
          <button className="md-btn" onClick={() => s.openSaveDialog()}>Save new version</button>
        </div>
        {s.projectList.length === 0 && <p className="md-export-note">No saved projects here yet. ⌘S saves this one.</p>}
        <ul className="md-projects">
          {s.projectList.map((p) => (
            <li key={p.name}>
              <b>{p.name}</b> <span className="md-state">{p.versions.length} version{p.versions.length === 1 ? "" : "s"} · edited {new Date(p.edited).toLocaleString()}</span>
              <button className="md-btn" style={{ marginLeft: 8, padding: "1px 8px" }} data-testid={`delete-project-${p.name}`} data-guide="delete-project" aria-label={`Delete ${p.name}`} onClick={() => void s.deleteProject(p.name)}>Delete</button>
              {p.name !== s.projectName && p.versions.length > 0 && <button className="md-btn" style={{ marginLeft: 8, padding: "1px 8px" }} data-testid={`import-from-${p.name}`} data-guide="import-from" aria-label={`Bring channels from ${p.name}`} onClick={() => void s.startImport(p.name)}>Bring channels…</button>}
              {s.importFrom?.name === p.name && (
                <fieldset className="md-import" data-testid="import-pick" style={{ margin: "6px 0" }}>
                  <legend>Channels from {s.importFrom.file.replace(/\.json$/, "")}</legend>
                  {s.importFrom.project.tracks.map((t) => (
                    <label key={t.id} style={{ display: "inline-flex", marginRight: 12 }}><input type="checkbox" checked={s.importFrom!.picked.includes(t.id)} onChange={(e) => s.pickImport(t.id, e.target.checked)} /> {t.name}</label>
                  ))}
                  <p className="md-hint">They come with their clips, modules, lanes and sends, as one step. {p.name} itself is never changed.</p>
                  <button className="md-btn md-primary" data-testid="import-go" disabled={s.importFrom.picked.length === 0} onClick={() => void s.finishImport()}>Bring in {s.importFrom.picked.length}</button>
                  <button className="md-btn" style={{ marginLeft: 6 }} onClick={() => void s.startImport(null)}>Cancel</button>
                </fieldset>
              )}
              <ul>
                {[...p.versions].reverse().map((v) => (
                  <li key={v.file}>
                    <button className="md-linkish" aria-current={s.projectName === p.name && s.versionFile === v.file ? "true" : undefined} onClick={() => void s.openProject(p.name, v.file)}>{v.file.replace(/\.json$/, "")}</button>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        {s.deletedProjects.length > 0 && (
          <details data-testid="deleted-projects" data-guide="deleted-projects" onToggle={() => setSure(false)}>
            <summary>Deleted ({s.deletedProjects.length})</summary>
            <ul className="md-projects">
              {s.deletedProjects.map((n) => (
                <li key={n}><b>{n}</b> <button className="md-btn" style={{ marginLeft: 8, padding: "1px 8px" }} aria-label={`Put back ${n}`} onClick={() => void s.restoreProject(n)}>Put back</button></li>
              ))}
            </ul>
            {/* Nothing brings these back, so it is asked for twice. */}
            {sure
              ? <button className="md-btn" data-testid="empty-deleted-sure" onClick={() => { setSure(false); void s.emptyDeletedProjects(); }}>Yes, delete {s.deletedProjects.length === 1 ? "it" : `all ${s.deletedProjects.length}`} for good</button>
              : <button className="md-btn" data-testid="empty-deleted" onClick={() => setSure(true)}>Delete for good…</button>}
          </details>
        )}
      </div>
    </div>
  );
}

/** The reference player's button on the top bar (version 8): which track is the reference, a
 *  menu of the Library's References folder with Choose a file… and None, and whether V is held.
 *  The menu closes on Esc, Tab or a click anywhere outside it, as every menu does. */
function RefButton({ s }: { s: Session }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const pick = useRef<HTMLInputElement>(null);
  const ref = s.reference;
  const picked = (name: string) => ref.label !== null && name.replace(/\.[^.]+$/, "").endsWith(ref.label);
  const close = () => {
    setOpen(false);
    btn.current?.focus();
  };
  // A bug scan of revision 8 found this menu stayed open over the Desk after Esc and while other
  // menus opened: it now closes like the Desk's menus, and takes the focus when it opens.
  useDismiss(open, () => setOpen(false), [btn, box]);
  useMenuFocus(open, box);
  return (
    <span style={{ position: "relative" }}>
      <button
        ref={btn}
        className={`md-btn${s.refHeld ? " md-on" : ""}`}
        data-guide="reference"
        data-testid="ref-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-keyshortcuts="V"
        aria-label={ref.label ? `Reference: ${ref.label}${s.refHeld ? ", playing in place of the mix" : ""}. Hold V to hear it. Change` : "Reference: none. Pick one"}
        title={ref.label ? `Hold V to hear ${ref.label} in place of the mix, matched in loudness${ref.gainDb !== null ? ` (${ref.gainDb > 0 ? "+" : ref.gainDb < 0 ? "−" : ""}${Math.abs(ref.gainDb).toFixed(1)} dB)` : ""}, without the master chain` : "A reference track to compare the mix with: hold V to hear it"}
        onClick={() => setOpen(!open)}
      >
        {s.refHeld ? "◉ " : ""}Ref{ref.label ? `: ${ref.label}` : ""}{ref.busy ? "…" : ""}
      </button>
      {open && (
        <div ref={box} className="md-menu md-glass" role="menu" aria-label="Reference track" tabIndex={-1} style={{ position: "absolute", top: 34, left: 0, minWidth: 220, zIndex: 60 }} onKeyDown={menuKeyDown(() => setOpen(false), btn)}>
          <div className="md-menu-head">References folder</div>
          {ref.files.length ? ref.files.map((f) => (
            <button key={f.fingerprint} role="menuitemradio" aria-checked={picked(f.name)} onClick={() => { close(); s.pickReference(f.name, f.fingerprint); }}>
              {/* The picked one is marked as the Desk's menus mark theirs, not only for screen readers. */}
              <span aria-hidden="true">{picked(f.name) ? "● " : ""}</span>{f.name}
            </button>
          )) : <p className="md-mq-menunote">The References folder is empty.</p>}
          <button role="menuitem" data-testid="ref-choose" onClick={() => pick.current?.click()}>Choose a file…</button>
          {ref.label && <button role="menuitem" onClick={() => { close(); s.pickReference(null); }}>None</button>}
        </div>
      )}
      <input ref={pick} type="file" accept="audio/*,.wav,.aif,.aiff,.flac,.mp3,.m4a,.ogg" hidden data-testid="ref-file" onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (f) { close(); void s.chooseReferenceFile(f); } }} />
    </span>
  );
}
