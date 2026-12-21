// The undo model and History (draft pp. 4, 34–35; docs/spec/systems/grammar.md, "Undo").
//
// Every action that changes the project records one entry before it takes effect: a label, an
// id, a category, a time and the project as it was just before. Undo restores that snapshot and
// moves the entry to the redo list with the project it replaced; a new action empties the redo
// list. Snapshots share untouched parts with each other, so thousands of steps cost little.
// Selection, zoom and channel heights are view state and never part of a project.
//
// Switching one edit off merges three versions (p. 35): base = what the project was right after
// the edit, ours = the project now, theirs = the project just before it. Switching it back on is
// the mirror. The switch is itself one step ("Switched off: Trim · Bass"), so ⌘Z undoes it.
import { tidySets } from "./sets.ts";
import { tidyStamps } from "./swap.ts";
import { merge3 } from "./merge.ts";
import type { Edit, Project } from "./model.ts";

export type Category = "Edits" | "Timing" | "Takes" | "Fades & level" | "Crossfades" | "Groups";

/** The category is derived from the label by a short list of patterns (p. 34). */
const PATTERNS: readonly [RegExp, Category][] = [
  [/^(Magic crossfade|Crossfade|Edge to edge)/, "Crossfades"],
  [/^(Snap|Quantize|Sync|Conform|Grid|Slip)/, "Timing"],
  [/^(Swap|Take)/, "Takes"],
  [/^(Fade|Clip gain|Gain|Normalize|Mute|Unmute|Solo|Unsolo|Fader|Utility)/, "Fades & level"],
  [/^(Make set|Break set|Set|Group)/, "Groups"],
];

export function categoryOf(label: string): Category {
  return PATTERNS.find(([re]) => re.test(label))?.[1] ?? "Edits";
}

export interface Entry {
  readonly id: string;
  readonly label: string;
  readonly category: Category;
  /** Milliseconds since 1970, from the caller (the project package reads no clock). */
  readonly time: number;
  /** The project just before the action. */
  readonly before: Project;
  /** Switch entries are steps for ⌘Z but are not listed in the History window (p. 35). */
  readonly listed: boolean;
  /** Ids of the channels the step changed, so History can list steps by channel. */
  readonly channels: readonly string[];
}

/** The channels whose contents differ between two projects (added, removed or changed). */
export function changedChannels(a: Project, b: Project): string[] {
  const all = (p: Project) => [...p.tracks, ...p.auxes, ...(p.groups ?? [])];
  const before = new Map(all(a).map((t) => [t.id, t]));
  const out: string[] = [];
  for (const t of all(b)) if (before.get(t.id) !== t) out.push(t.id);
  for (const t of all(a)) if (!all(b).some((x) => x.id === t.id)) out.push(t.id);
  return out;
}

export type Outcome = { readonly ok: true; readonly label: string; readonly note?: string } | { readonly ok: false; readonly reason: string };

/** Keys the merge leaves alone: bookkeeping set after the merge. */
const BOOKKEEPING = ["ho", "version", "nextId"] as const;

function strip(p: Project): Omit<Project, (typeof BOOKKEEPING)[number]> {
  const { ho: _ho, version: _v, nextId: _n, ...rest } = p;
  return rest;
}

export class History {
  #present: Project;
  #done: Entry[] = [];
  #undone: { entry: Entry; after: Project }[] = [];
  #count = 0;
  /** The highest id ever handed out in this history. Undo brings back an older project with an
   *  older `nextId`; a new edit after it must never take an id that a gone clip or file had, or
   *  audio and renders cached under that id would play in its place (owner's list, 2026-12-19:
   *  "a different previous audiofile is now put into a channel"). */
  #high = 0;

  constructor(project: Project) {
    this.#present = project;
    this.#high = project.nextId;
  }

  /** The present, with `nextId` raised past every id this history has handed out. */
  #base(): Project {
    return this.#present.nextId >= this.#high ? this.#present : { ...this.#present, nextId: this.#high };
  }

  /** Everything needed to rebuild this history (for .history.json). */
  state(): { readonly count: number; readonly done: readonly Entry[]; readonly undone: readonly { readonly entry: Entry; readonly after: Project }[] } {
    return { count: this.#count, done: [...this.#done], undone: [...this.#undone] };
  }

  /** Rebuild a history saved with state(), around the project as it was saved. */
  static restore(present: Project, s: { readonly count: number; readonly done: readonly Entry[]; readonly undone: readonly { readonly entry: Entry; readonly after: Project }[] }): History {
    const h = new History(present);
    h.#count = s.count;
    h.#done = [...s.done];
    h.#undone = [...s.undone];
    h.#high = Math.max(present.nextId, ...s.done.map((e) => e.before.nextId), ...s.undone.map((u) => u.after.nextId));
    return h;
  }

  get project(): Project {
    return this.#present;
  }

  /** Entries, oldest first. */
  get entries(): readonly Entry[] {
    return this.#done;
  }

  get canUndo(): boolean {
    return this.#done.length > 0;
  }

  get canRedo(): boolean {
    return this.#undone.length > 0;
  }

  /** The label ⌘Z would undo, for the status line and menus. */
  get undoLabel(): string | null {
    return this.#done.at(-1)?.label ?? null;
  }

  get redoLabel(): string | null {
    return this.#undone.at(-1)?.entry.label ?? null;
  }

  /** Whether an entry's edit is switched off. */
  isOff(id: string): boolean {
    return this.#present.ho.includes(id);
  }

  #record(label: string, nextRaw: Project, now: number, listed = true): Entry {
    // Every recorded edit tidies the sets: gone clips leave them, sets of one dissolve (p. 33).
    // Files whose time stamp follows their first use follow it (swap.ts).
    const next = tidyStamps(tidySets(nextRaw));
    const entry: Entry = { id: `h${++this.#count}`, label, category: categoryOf(label), time: now, before: this.#present, listed, channels: changedChannels(this.#present, next) };
    this.#done.push(entry);
    this.#undone = [];
    this.#present = next;
    this.#high = Math.max(this.#high, next.nextId);
    return entry;
  }

  /** Run one action as one named step. A refusal records nothing and changes nothing. */
  apply(label: string, edit: (p: Project) => Edit, now: number): Outcome {
    const base = this.#base();
    const r = edit(base);
    if (!r.ok) return r;
    if (r.project === base || r.project === this.#present) return { ok: false, reason: "Nothing changed." };
    this.#record(label, r.project, now);
    return { ok: true, label };
  }

  /** The id of the newest step, so a run of presses can replace it (p. 31). */
  get latestId(): string | null {
    return this.#done.at(-1)?.id ?? null;
  }

  /**
   * Run one action that continues a run: when the newest step is `runId` and nothing was done
   * since, this replaces it, so ⌘Z returns to the state before the whole run (p. 31). Otherwise
   * it is a new step. Returns the id of the step that now stands for the run.
   */
  applyRun(label: string, edit: (p: Project) => Edit, now: number, runId: string | null): Outcome & { readonly id?: string } {
    const base = this.#base();
    const r = edit(base);
    if (!r.ok) return r;
    const last = this.#done.at(-1);
    if (runId !== null && last && last.id === runId && this.#undone.length === 0) {
      this.#done.pop();
      const before = last.before;
      const entry: Entry = { ...last, label, category: categoryOf(label), time: now, channels: changedChannels(before, r.project) };
      if (r.project === before) {
        this.#present = before; // the run came back to where it started: no step at all
        return { ok: true, label };
      }
      this.#done.push(entry);
      this.#present = tidyStamps(tidySets(r.project));
      this.#high = Math.max(this.#high, r.project.nextId);
      return { ok: true, label, id: entry.id };
    }
    if (r.project === base || r.project === this.#present) return { ok: false, reason: "Nothing changed." };
    const entry = this.#record(label, r.project, now);
    return { ok: true, label, id: entry.id };
  }

  undo(): Outcome {
    const entry = this.#done.pop();
    if (!entry) return { ok: false, reason: "There is nothing to undo." };
    this.#undone.push({ entry, after: this.#present });
    this.#present = entry.before;
    return { ok: true, label: entry.label };
  }

  redo(): Outcome {
    const step = this.#undone.pop();
    if (!step) return { ok: false, reason: "There is nothing to redo." };
    this.#done.push(step.entry);
    this.#present = step.after;
    return { ok: true, label: step.entry.label };
  }

  /** Go back to just before an entry: undo it and everything after it (⇧⌘Z steps forward again). */
  backTo(id: string): Outcome {
    const i = this.#done.findIndex((e) => e.id === id);
    if (i < 0) return { ok: false, reason: "That step is not in the history." };
    let last: Outcome = { ok: false, reason: "There is nothing to undo." };
    while (this.#done.length > i) last = this.undo();
    return last;
  }

  /** Undo the newest step on one channel without touching other channels' later steps (p. 4):
   *  the newest listed step that changed only that channel and is still on is switched off. */
  undoChannel(trackId: string, now: number): Outcome {
    const entry = [...this.#done].reverse().find((e) => e.listed && !this.isOff(e.id) && e.channels.length === 1 && e.channels[0] === trackId);
    if (!entry) return { ok: false, reason: "That channel has no step of its own left to undo." };
    return this.switchEntry(entry.id, false, now);
  }

  /** Switch one edit off (or back on) without undoing the ones after it. */
  switchEntry(id: string, on: boolean, now: number): Outcome {
    const i = this.#done.findIndex((e) => e.id === id && e.listed);
    if (i < 0) return { ok: false, reason: "That step is not in the history." };
    const entry = this.#done[i]!;
    if (this.isOff(id) !== on) return { ok: false, reason: on ? "That edit is already on." : "That edit is already off." };
    const before = entry.before;
    const after = this.#done[i + 1]?.before ?? this.#present;
    const ours = this.#present;
    const { value, conflicts } = on ? merge3(strip(before), strip(ours), strip(after)) : merge3(strip(after), strip(ours), strip(before));
    const ho = on ? ours.ho.filter((x) => x !== id) : [...ours.ho, id];
    const next: Project = { ...value, ho, version: ours.version + 1, nextId: Math.max(ours.nextId, before.nextId, after.nextId) };
    const label = `${on ? "Switched on" : "Switched off"}: ${entry.label}`;
    this.#record(label, next, now, false);
    const note = conflicts.length > 0 ? "Later edits worked on the same things and kept their effect." : undefined;
    return note === undefined ? { ok: true, label } : { ok: true, label, note };
  }
}
