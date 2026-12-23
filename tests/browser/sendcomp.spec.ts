import { expect, test } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Phase 6, send compensation (docs/spec/modules/aux.md; pp. 69–71): turned on in the Send window,
// it solves in the background, reads out the offset and the EQ layer, and Lock keeps the solve.

type W = { mdSession: { project: { tracks: { sendComp?: { mode: string; locked: { offsetDb: number } | null } }[] }; history: { undoLabel: string | null } } };
const st = (page: import("@playwright/test").Page) => page.evaluate(() => {
  const s = (window as unknown as W).mdSession;
  return { comp: s.project.tracks[0]!.sendComp ?? null, undo: s.history.undoLabel };
});

test("send compensation solves in the background, reads out what it does, and Lock keeps it", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Keys.wav", mimeType: "audio/wav", buffer: sineWav(3, 440) }]);
  await expect(page.getByTestId("channel-0")).toContainText("Keys");
  await page.getByRole("tab", { name: "Desk" }).click();
  await page.getByRole("button", { name: "New aux" }).click();
  await page.getByRole("button", { name: "Add module to Aux 1" }).click();
  await page.getByRole("menuitem", { name: "Reverb" }).click();
  await page.getByRole("button", { name: "Send, no sends, Keys" }).click();
  const win = page.getByRole("dialog", { name: /^Send, channel/ });
  await expect(win.getByRole("radio", { name: "Tone + Level" })).toBeDisabled(); // no send yet
  const send = win.getByRole("slider", { name: "Send to Aux 1, Keys" });
  await send.focus();
  await page.keyboard.press("Home"); // 0 dB
  await expect(win.getByRole("radio", { name: "Tone + Level" })).toBeEnabled();

  await win.getByRole("radio", { name: "Tone + Level" }).click();
  expect((await st(page)).undo).toBe("Compensation · Tone + Level · Keys");
  await expect(win.getByTestId("send-comp-state")).toHaveAttribute("data-state", "solid", { timeout: 20_000 });
  await expect(win.getByTestId("send-comp-readout")).toContainText(/^−\d+\.\d dB/);
  await expect(win.getByTestId("send-comp-readout")).toContainText("residual");

  // A value out of range is refused in words and changes nothing.
  const strength = win.getByRole("spinbutton", { name: "Strength in %" });
  await strength.fill("250");
  await strength.press("Enter");
  await expect(page.getByTestId("status")).toContainText("Strength goes from 0 to 200 %.");

  // Lock keeps the solve in the project; while locked the mode cannot change.
  await win.getByTestId("send-comp-lock").click();
  const s = await st(page);
  expect(s.undo).toBe("Lock compensation · Keys");
  expect(s.comp!.locked!.offsetDb).toBeLessThan(0);
  await expect(win.getByTestId("send-comp-state")).toContainText("Locked: it does not solve again.");
  await expect(win.getByRole("radio", { name: "Tone", exact: true })).toBeDisabled();
  await page.keyboard.press("ControlOrMeta+z");
  expect((await st(page)).comp!.locked).toBeNull();
});
