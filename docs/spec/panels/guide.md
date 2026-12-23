# Guide panel (H), shortcut sheet and tour

**Status:** Revision 10: H carries the words the module windows used to: at a window's name what the module does, on its empty surface its keys, on a control its own sentence. Before that: Revision 9: one card per entry, written to say what a thing is for (`cards.ts`), and one per single control (`controls.ts`); no card falls back to the kind of control it is (`brief.test.ts`, `mentor.test.ts`). Before that: Built in Phase 3: H/F1 card from one resolver (zones on the timeline), entries for the top bar, Deck, Desk and panels, the ? shortcut sheet, and the tour with steps 13 and 14 marked by use (`tests/browser/guide.spec.ts`). Every later feature adds its entries and tour step. Since 2026-12-11 H opens on the card for what the pointer already rests on, or for the control with the focus, whichever came last, without waiting for the pointer to move (found by the browser check of the Master EQ window). Since 2026-12-19 (owner's notes: "pressing H brings up the relevant text where the cursor is"; "a window with an elaborate FAQ and a search bar") the card opens by the pointer and follows it, never over it, and names its article; ⇧H, the Help button or the Guide bar's Help and FAQ open a window of 44 articles by topic with a search over the articles and every Guide card (`packages/ui/src/guide/faq.ts`; proof `packages/ui/src/guide/faq.test.ts`, `tests/browser/guide.spec.ts`). Revision 7 (2026-12-20): see gaps.md, "Revision 7".
**Sources:** draft pp. 5–6, 37; build prompt §8 ("Help, messages and the egg"), §9 (Help); revision plan.

## Purpose
Help is attached to the interface itself, so nothing needs a manual (p. 37).

## Controls
- H or F1 toggles the Guide; while on, pointing at anything shows a card naming it, saying what it does in one or two sentences, listing its keys, sometimes a tip. Nothing is clicked or changed while reading (p. 37).
- ? opens the shortcut sheet: a modal with a search field filtering by key or word; Esc closes and returns focus (p. 37).
- The tour: 15 tasks for the Deck (p. 37); each sets the session up, waits for the real action, is marked done by the feature itself, and never blocks the interface.

## Runs on
Panel over any room (build prompt §8).

## Version-one depth
- One resolver walks from the element under the pointer to the nearest entry; on canvas it asks the smart tool's zone function, so text matches the zone. An element with no entry is described from its own label, never silent (build prompt §9).
- The card is 400 px wide at the right edge, at the bottom, or the top when the pointer is in the lower 45% of the window (build prompt §9).
- Every module ends with its Guide entries and tour steps (build prompt §8, §12).
- The egg's entry is "An egg. Press it." and nothing more (p. 8).
- The notes chord is never listed (build prompt §13).

## Tests
- Phase 3: every element in the Deck has an entry or a label-derived description (no silent element).
- Phase 3: the card never overlaps the pointer position.
- Phase 3: a tour step is marked done by performing the action, not by a button.

## Gaps
See `../gaps.md` (Guide).
