import { describe, expect, it } from "vitest";
import { freshWheel, wheelIntent, wheelKind, type WheelLike } from "./wheel.ts";

const ev = (p: Partial<WheelLike>): WheelLike => ({ deltaX: 0, deltaY: 0, deltaMode: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, timeStamp: 0, ...p });

describe("wheel: trackpad or mouse", () => {
  it("a notched wheel is a mouse, small or fractional deltas a trackpad", () => {
    expect(wheelKind(ev({ deltaY: 100, wheelDeltaY: -120 }))).toBe("mouse");
    expect(wheelKind(ev({ deltaY: 3, deltaMode: 1 }))).toBe("mouse");
    expect(wheelKind(ev({ deltaY: 4.5, wheelDeltaY: -13 }))).toBe("trackpad");
    expect(wheelKind(ev({ deltaY: 12, deltaX: 1 }))).toBe("trackpad");
    expect(wheelKind(ev({ deltaY: 6, wheelDeltaY: -18 }))).toBe("trackpad");
    expect(wheelKind(ev({ deltaY: 4, wheelDeltaY: -120 }))).toBe("mouse");
  });
  it("a mouse wheel zooms, a two-finger swipe scrolls the channels, a pinch zooms", () => {
    expect(wheelIntent(ev({ deltaY: 100, wheelDeltaY: -120 }), freshWheel())).toBe("zoom");
    expect(wheelIntent(ev({ deltaY: 6.2 }), freshWheel())).toBe("rows");
    expect(wheelIntent(ev({ deltaY: 2.1, ctrlKey: true }), freshWheel())).toBe("zoom");
    expect(wheelIntent(ev({ deltaX: 9, deltaY: 2 }), freshWheel())).toBe("time");
  });
  it("one gesture keeps its reading; a pause starts a new one", () => {
    const m = freshWheel();
    expect(wheelIntent(ev({ deltaX: 8, deltaY: 1, timeStamp: 0 }), m)).toBe("time");
    expect(wheelIntent(ev({ deltaX: 1, deltaY: 9, timeStamp: 30 }), m)).toBe("time");
    expect(wheelIntent(ev({ deltaY: 9, timeStamp: 500 }), m)).toBe("rows");
  });
  it("modifiers say what they say", () => {
    expect(wheelIntent(ev({ deltaY: 7, shiftKey: true }), freshWheel())).toBe("time");
    expect(wheelIntent(ev({ deltaY: 100, altKey: true }), freshWheel())).toBe("rows");
  });
});
