/**
 * Telling a trackpad from a mouse wheel (owner's list for version 8: "the scroll function ... is
 * conflicting with the vertical two-finger zoom. Negotiate this difference so the mouse-pad can be
 * used for either").
 *
 * A notched mouse wheel zooms on a vertical turn, as the owner asked on 2026-12-09. A trackpad
 * scrolls with two fingers (up and down through the channels, sideways in time) and zooms with a
 * pinch, which the browser sends as ⌘/Ctrl + wheel. One gesture keeps the reading it started with,
 * so a swipe that drifts never flips from scrolling to zooming halfway.
 */
export type WheelKind = "mouse" | "trackpad";
export type WheelIntent = "zoom" | "time" | "rows";

export interface WheelLike {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  /** Chrome, Safari and Firefox still send the legacy value: a notched wheel moves it by 120. */
  wheelDeltaY?: number;
  timeStamp: number;
}

/** What kind of device sent one wheel event, on its own. */
export function wheelKind(e: WheelLike): WheelKind {
  if (e.deltaMode !== 0) return "mouse";
  // A mouse rarely sends a sideways delta; a trackpad nearly always drifts a little.
  if (e.deltaX !== 0) return "trackpad";
  const legacy = e.wheelDeltaY ?? 0;
  // Chrome and Safari on a trackpad report the legacy value as exactly −3 × the delta.
  if (legacy !== 0 && e.deltaY !== 0 && legacy === -3 * e.deltaY) return "trackpad";
  // A notched wheel moves the legacy value in steps of 120.
  if (legacy !== 0 && legacy % 120 === 0) return "mouse";
  return Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50 ? "mouse" : "trackpad";
}

/** A gesture ends when the wheel has been quiet this long (ms). */
export const GESTURE_GAP_MS = 220;

export interface WheelMemory {
  at: number;
  intent: WheelIntent | null;
}

export const freshWheel = (): WheelMemory => ({ at: -Infinity, intent: null });

/** What one wheel event does, remembering the gesture it belongs to. */
export function wheelIntent(e: WheelLike, mem: WheelMemory): WheelIntent {
  const within = e.timeStamp - mem.at < GESTURE_GAP_MS;
  mem.at = e.timeStamp;
  // Modifiers always say what they say, at once.
  let intent: WheelIntent;
  if (e.metaKey || e.ctrlKey) intent = "zoom";
  else if (e.altKey && !e.shiftKey) intent = "rows";
  else if (e.shiftKey) intent = "time";
  else if (within && mem.intent && mem.intent !== "zoom") intent = mem.intent;
  else if (within && mem.intent === "zoom" && wheelKind(e) === "mouse") intent = "zoom";
  else {
    const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    if (sideways) intent = "time";
    else intent = wheelKind(e) === "mouse" ? "zoom" : "rows";
  }
  mem.intent = intent;
  return intent;
}
