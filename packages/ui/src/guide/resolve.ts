// One resolver for the Guide (draft p. 37; build prompt §9): from the element under the pointer
// (or with focus) up to the nearest one with an entry. On a canvas it asks the same zone
// function as the smart tool. An element without an entry is described from its own label and
// never left silent.
import { controlCard } from "./controls.ts";
import { GUIDE, type GuideEntry } from "./entries.ts";

export interface Help {
  /** The entry's key, or null when the text comes from the element's own label. */
  readonly key: string | null;
  readonly entry: GuideEntry;
  /** The element's own name (its screen-reader label), when it adds to the entry's name. */
  readonly label: string | null;
  /** For one control inside a larger part (a dial in a module's panel): the part it belongs to
   *  and that part in one line, so the card is about the control and only names its section
   *  (owner's list, 2026-12-20: "H too general to be useful"). */
  readonly section?: { readonly name: string; readonly brief: string };
}

/** The longest brief, in characters: about two lines of the card. */
const BRIEF_MAX = 200;

/** An entry in a line: its own short text, or its first sentence (two when the first is short). */
export function brief(e: GuideEntry): string {
  if (e.short) return e.short;
  const parts = e.does.match(/[^.!?]+[.!?]+(\s|$)/g) ?? [e.does];
  let out = parts[0]!.trim();
  if (out.length < 70 && parts[1]) out = `${out} ${parts[1].trim()}`;
  // A long first sentence loses its asides, then ends at its last clause that fits; More has it all.
  if (out.length > BRIEF_MAX) out = out.replace(/\s*\([^()]*\)/g, "");
  if (out.length > BRIEF_MAX) {
    const cut = Math.max(out.lastIndexOf("; ", BRIEF_MAX), out.lastIndexOf(", ", BRIEF_MAX), out.lastIndexOf(": ", BRIEF_MAX));
    out = `${out.slice(0, cut > 60 ? cut : BRIEF_MAX).trimEnd()}…`;
  }
  return out;
}

/** Whether the card has more than its brief to show (⇧H opens all of it). */
export function hasMore(e: GuideEntry): boolean {
  return brief(e).length < e.does.trim().length || !!e.tip;
}

/** Roles of a single control, as opposed to a part of the window that holds several. */
const CONTROLS = new Set(["button", "slider", "checkbox", "radio", "tab", "menuitem", "textbox", "listbox", "spinbutton", "switch", "option"]);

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

/** The control's own tooltip, when it says more than its name and a key. */
function tipOf(el: Element, name: string): string | null {
  const tip = el.getAttribute("title")?.trim() || el.getAttribute("aria-description")?.trim() || "";
  return tip && tip !== name && tip.length >= name.length + 12 && tip.length >= 24 ? tip : null;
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
  // A key cap inside a button is not part of its name.
  const bare = el.querySelector("kbd") ? (el.cloneNode(true) as Element) : el;
  if (bare !== el) bare.querySelectorAll("kbd").forEach((k) => k.remove());
  const text = bare.textContent?.trim().replace(/\s+/g, " ");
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
    if (!labelled && (e.hasAttribute("aria-label") || CONTROLS.has(roleOf(e))) && nameOf(e)) labelled = e;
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
        // A single control inside a part with an entry of its own (a dial in a panel): the card
        // is about the control, in its own words (its tooltip), and names the part in one line.
        if (labelled && labelled !== e && e.contains(labelled) && CONTROLS.has(roleOf(labelled)) && own && own !== entry.name) {
          const does = controlCard(key, own) ?? tipOf(labelled, own);
          // With nothing of its own to say, the card is the part's: never "a choice in …"
          // (owner's notes, 2026-12-21).
          if (!does) return { key, entry, label: own };
          return { key, entry: { name: own, does, short: does }, label: null, section: { name: entry.name, brief: brief(entry) } };
        }
        return { key, entry, label: own && own !== entry.name ? own : null };
      }
    }
  }
  if (!labelled) return null;
  const name = nameOf(labelled);
  return { key: null, entry: { name, does: controlCard(null, name) ?? tipOf(labelled, name) ?? "Nothing is written about this yet. Try pointing at the panel around it, or search in Help and FAQ." }, label: null };
}

/** The card sits at the bottom, or at the top when the pointer is in the lower 45% (p. 37). */
export function cardAtTop(pointerY: number, windowHeight: number): boolean {
  return pointerY > windowHeight * 0.55;
}
