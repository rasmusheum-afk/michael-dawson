// One resolver for the Guide (draft p. 37; build prompt §9): from the element under the pointer
// (or with focus) up to the nearest one with an entry. On a canvas it asks the same zone
// function as the smart tool. An element without an entry is described from its own label and
// never left silent.
import { GUIDE, type GuideEntry } from "./entries.ts";

export interface Help {
  /** The entry's key, or null when the text comes from the element's own label. */
  readonly key: string | null;
  readonly entry: GuideEntry;
  /** The element's own name (its screen-reader label), when it adds to the entry's name. */
  readonly label: string | null;
}

const ROLE_WORDS: Record<string, string> = {
  button: "A button",
  tab: "A tab",
  slider: "A slider",
  textbox: "A text field",
  dialog: "A panel",
  status: "A status line",
  meter: "A meter",
  radio: "A choice",
  checkbox: "A switch",
  menuitem: "A menu item",
  listitem: "An item",
  region: "An area",
  application: "An interactive area",
};

function roleOf(el: Element): string {
  const r = el.getAttribute("role");
  if (r) return r;
  const tag = el.tagName.toLowerCase();
  if (tag === "button") return "button";
  if (tag === "input") {
    const t = (el.getAttribute("type") ?? "text").toLowerCase();
    return t === "radio" ? "radio" : t === "checkbox" ? "checkbox" : t === "range" ? "slider" : "textbox";
  }
  if (tag === "meter") return "meter";
  if (tag === "output") return "status";
  if (tag === "select") return "listbox";
  return "";
}

/** The name a screen reader would give the element: aria-label, then a label, then its text. */
export function nameOf(el: Element): string {
  const aria = el.getAttribute("aria-label")?.trim();
  if (aria) return aria;
  const id = el.getAttribute("id");
  if (id) {
    const lab = el.ownerDocument.querySelector(`label[for="${id}"]`);
    if (lab?.textContent?.trim()) return lab.textContent.trim();
  }
  const wrap = el.closest("label");
  if (wrap?.textContent?.trim()) return wrap.textContent.trim();
  const title = el.getAttribute("title")?.trim();
  const text = el.textContent?.trim().replace(/\s+/g, " ");
  if (text && text.length <= 60) return text;
  return title ?? "";
}

/**
 * What the Guide says about `el`. `zoneKey` maps a canvas element to its zone's key
 * ("zone:grab" and so on) for the pointer position, or null.
 */
export function helpFor(el: Element | null, zoneKey?: (canvas: Element) => string | null): Help | null {
  let labelled: Element | null = null;
  for (let e = el; e; e = e.parentElement) {
    if (!labelled && (e.hasAttribute("aria-label") || roleOf(e) !== "") && nameOf(e)) labelled = e;
    const key = e.getAttribute("data-guide");
    if (key) {
      if (e.tagName.toLowerCase() === "canvas" && zoneKey && !e.closest("[role=dialog]")) {
        const z = zoneKey(e);
        const ze = z ? GUIDE[z] : undefined;
        if (z && ze) return { key: z, entry: ze, label: null };
      }
      const entry = GUIDE[key];
      if (entry) {
        const own = labelled ? nameOf(labelled) : nameOf(e);
        return { key, entry, label: own && own !== entry.name ? own : null };
      }
    }
  }
  if (!labelled) return null;
  const name = nameOf(labelled);
  const role = roleOf(labelled);
  const what = ROLE_WORDS[role] ?? "Part of the interface";
  return { key: null, entry: { name, does: `${what} named “${name}”.` }, label: null };
}

/** The card sits at the bottom, or at the top when the pointer is in the lower 45% (p. 37). */
export function cardAtTop(pointerY: number, windowHeight: number): boolean {
  return pointerY > windowHeight * 0.55;
}
