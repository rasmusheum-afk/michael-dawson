import type { Page } from "@playwright/test";

/** New projects start with two bars of pre-roll and imports land on bar 1: 4.8 s at 100 bpm
 *  and 48 kHz (owner's notes, 2026-12-09). */
export const BAR1 = 230_400;

/** The canvas x of a point `frac` of the way into a channel's first clip. */
export function clipX(page: Page, track = 0, frac = 0.1): Promise<number> {
  return page.evaluate(([ti, f]) => {
    const s = (window as unknown as { mdSession: { project: { rate: number; tracks: { clips: { start: number; length: number }[] }[] }; view: { t0: number; pps: number } } }).mdSession;
    const c = s.project.tracks[ti]!.clips[0]!;
    return ((c.start + f * c.length - s.view.t0) / s.project.rate) * s.view.pps;
  }, [track, frac] as const);
}

/** The canvas x of a timeline sample at the current view. */
export function timeX(page: Page, t: number): Promise<number> {
  return page.evaluate((at) => {
    const s = (window as unknown as { mdSession: { project: { rate: number }; view: { t0: number; pps: number } } }).mdSession;
    return ((at - s.view.t0) / s.project.rate) * s.view.pps;
  }, t);
}

/** Put the playhead on a sample. */
export function setPlayhead(page: Page, t: number): Promise<void> {
  return page.evaluate((at) => {
    const s = (window as unknown as { mdSession: { view: object; setView(v: unknown): void } }).mdSession;
    s.setView({ ...s.view, playhead: at });
  }, t);
}
