# History panel (Y)

**Status:** Phase 3 built: the 340 px draggable window (Y or the top-bar button), edits newest first with switch, label, category, number and age, Back to here, In order / By kind / By channel, category filters, Switch all off/on per group, the note line, and undo by channel in `packages/project/src/history.ts`. Proof: `tests/browser/deck.spec.ts` (History test) and `history.test.ts`. Saving `.history.json` comes with project files.
**Sources:** draft pp. 4–5, 34–35; build prompt §9 (Undo), §10 (History row); revision plan, "One interaction grammar".

## Purpose
The one place for undo history: every edit in every module is a named step on its channel, and no module has its own Undo, Redo or History (pp. 4–5).

## Controls
Lists steps by channel and category; filtered by module when opened from a module window (Y). Switch single steps off and on. Undo one channel's steps without touching others. ⌘Z, ⇧⌘Z / ⌘Y (pp. 34–35).

## Runs on
Panel over any room (build prompt §8). Data in `.history.json`: each step is a small recipe change and a pointer to its cached render (build prompt §6).

## Version-one depth
- Out-of-order undo is a three-way merge on the project's JSON tree: base is the entry's after, ours is the project now, theirs is the entry's before (p. 35).
- A switched-off step can leave a later edit's result in place when that edit was built on it; the note says so and offers switching the later one off too (build prompt §9).
- A drag, a run of take-arrow presses and a bulk switch are each one entry (p. 34).
- View state (selection, zoom, heights, set tier, playhead) is never a step (p. 34).
- Recorded takes and consolidated clips stay in the asset store as long as any history entry can refer to them (build prompt §7).

## Tests
- Phase 3: undo and redo are exact round trips; switching an edit off and on returns the same project (p. 39).
- Phase 3: undoing one channel leaves another channel's later steps intact.

## Gaps
None logged.
