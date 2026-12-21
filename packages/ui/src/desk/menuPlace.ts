// Where a Desk menu opens (the Desk artifact's openMenu): beside its anchor in the window, to its
// right or, when there is no room, to its left, its top 14 px above the anchor's, kept inside the
// window. Fixed to the window, so the channels' scrolling block never clips it.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from "react";

export const MENU_W = 244;

export function menuPlace(anchor: HTMLElement | null, menu: HTMLElement | null, width = MENU_W): CSSProperties {
  if (!anchor) return {};
  const r = anchor.getBoundingClientRect();
  const h = menu?.offsetHeight ?? 0;
  let x = r.right + 10;
  if (x + width > innerWidth - 8) x = r.left - width - 10;
  x = Math.min(Math.max(x, 8), Math.max(8, innerWidth - width - 8));
  const y = Math.min(Math.max(r.top - 14, 8), Math.max(8, innerHeight - h - 8));
  return { position: "fixed", left: x, top: y, width };
}

/** The place while `open`, measured again once the menu is drawn (its height keeps it inside). */
export function useMenuPlace(open: boolean, anchor: RefObject<HTMLElement | null>, menu: RefObject<HTMLElement | null>, width = MENU_W): CSSProperties | undefined {
  const [, redraw] = useState(0);
  useLayoutEffect(() => {
    if (open) redraw((n) => n + 1);
  }, [open]);
  return open ? menuPlace(anchor.current, menu.current, width) : undefined;
}

/** Close an open menu when the pointer goes down anywhere outside `keep` (the artifact closes
 *  its menu on any click outside it). */
export function useDismiss(open: boolean, close: () => void, keep: readonly RefObject<HTMLElement | null>[]): void {
  const fn = useRef(close);
  fn.current = close;
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (t && keep.some((r) => r.current?.contains(t))) return;
      fn.current();
    };
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}

/** An open menu takes the focus: its first item that can be pressed, or the menu itself when
 *  every item is dim, so Esc and the arrows still reach it (give it tabIndex −1). */
export function useMenuFocus(open: boolean, menu: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const m = menu.current;
    if (!open || !m || m.contains(document.activeElement)) return;
    (m.querySelector<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? m).focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}

/** An open menu's onKeyDown: Esc or Tab closes it and gives the focus back to `back` (its
 *  button), and the rest is `menuKeys`. */
export function menuKeyDown(close: () => void, back: RefObject<HTMLElement | null>): (e: KeyboardEvent<HTMLElement>) => void {
  return (e) => {
    if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      close();
      back.current?.focus();
      return;
    }
    menuKeys(e);
  };
}

/** The keys that still work in an open menu, as they do everywhere (CLAUDE.md): the holds A, B,
 *  D, V (the reference) and X, History (Y), the Library (I), the Guide (H or F1) and the rooms (@). */
const EVERYWHERE = /^Key[ABDXYHIV]$/;

/** An open menu's keys: ↑ ↓ move between its items, skipping the dim ones; Home and End go to the
 *  first and last; Enter and Space press the item. Every other key stays in the menu, so M, N, U
 *  or Space never act on the Desk behind it, except ⌘ commands and the keys that work everywhere. */
export function menuKeys(e: KeyboardEvent<HTMLElement>): void {
  if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
    e.preventDefault();
    e.stopPropagation();
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)')];
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    const n = items.length;
    const next = e.key === "Home" ? 0 : e.key === "End" ? n - 1 : e.key === "ArrowDown" ? (i + 1) % n : (i - 1 + n) % n;
    items[next]?.focus();
    return;
  }
  const everywhere = !e.altKey && !e.metaKey && !e.ctrlKey && (EVERYWHERE.test(e.code) || e.key === "@" || e.key === "F1");
  if (!(e.metaKey || e.ctrlKey || everywhere)) e.stopPropagation();
}
