# Interaction grammar: how the user acts

**Status:** Phase 3 in progress: the undo model (named steps, exact round trips, switching single edits off) is built in `packages/project/src/history.ts`. The pointer grammar follows in `packages/ui`.
**Sources:** draft pp. 4–5, 19–22, 34–37, 47; build prompt §9; revision plan, "One interaction grammar".

## Purpose
Every drag, hold and key means the same in every room; a module may add to the map but never redefine it (pp. 4, 19, 35; build prompt §9).

## Controls
**Modifiers** (build prompt §9; p. 19):

| Held | Meaning everywhere |
| --- | --- |
| ⌘ (Ctrl on Windows/Linux) | Free: magnet and snapping off while held |
| ⇧ | Keep: the other axis, or the time |
| ⌥ | Copy on an object; fine adjustment on a control |
| A | Automation: click a control to arm its lane |

**Shared keys** (build prompt §9; revision plan): A automation only; X A/B compare; B always a hold; D always the difference; V P S G N removed from modules; Y History (filtered by module); H or F1 Guide; ? shortcut sheet.

**Deck keys** (p. 35): see `../rooms/deck.md`.

## Runs on
Every room and module window.

## Version-one depth
- One smart tool, no name, no palette. Every pointer position belongs to one zone, from one function of position and selection; that function drives cursor, zone tint, hint line and the drag (p. 19).
- Magnet on by default, no toggle; its state is derived from the keyboard on every pointer move; the context strip relabels while ⌘ is down (p. 19).
- Options are chips on a temporary context strip or modifier plus click, never permanent buttons (p. 22). Module settings live in their own windows. Every control is a lane target (build prompt §9).
- Drafts, not dialogs: no Apply, Cancel or accept dialog; a change shows a draft and becomes a named step (build prompt §9).
- Key rules (pp. 35–36): physical key positions; auto-repeat ignored for starting actions; keys ignored in text fields except Esc; one keydown handler in a fixed order (text fields, tap mode, Space, ⌘ combos, ⌥ combos, plain keys); modifier state written to one place; keys listed by focus (Deck, Desk, module window, Automation) and never reused at a narrower focus; every module letter checked against the key map.
- Help (p. 37): the Guide (H/F1) names what the pointer is on via one resolver that uses the smart tool's zone function on canvas; 400 px card at the right edge, bottom or top so it never covers the pointer; the shortcut sheet (?) is a searchable modal; the tour walks 15 tasks, marked done by use, never blocking.
- Undo (pp. 4–5, 34–35): one named step per action on its channel; no module carries Undo/Redo/History; History (Y) lists steps by channel and category, switches single steps off, and merges out-of-order undo three ways (p. 35).
- Accessibility (p. 47): everything keyboard-operable and screen-reader named; colour never the only cue.

## Tests
- Phase 3: a key-map test fails when any module letter collides with a wider-focus key.
- Phase 3: every gesture through real pointer events produces its undo label and status message (build prompt §14).
- Phase 3: ⌥ on a knob fine-tunes while ⌥ on a clip copies (new rule; build prompt §9).
- Phase 3: undo and redo are exact round trips; switching an edit off and on returns the same project (p. 39).

## Gaps
- ⌥ for fine adjustment is new; test in the first vertical slice (build prompt §16, provisional).
- Which letters stay; Chorus needs a new letter (build prompt §16).
