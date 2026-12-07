import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { FAKE_MIC } from "./support/fake-mic.ts";

// Phase 2 risk spike (game plan, "Recording"): arm with the speech processing off, record a
// take from a fake microphone into a Library file in pieces, place it by the round trip, keep
// the take when the input disappears, and save the diagnostics. Run isolated (shared ring)
// and without isolation (pieces posted to the disk worker).
const SERVERS = [
  { name: "isolated, shared ring", url: "http://127.0.0.1:4173/", isolated: true },
  { name: "not isolated, posted pieces", url: "http://127.0.0.1:4174/", isolated: false },
];
const ROUND_TRIP = 480;
const PUNCH = 2 * 48_000;

/** Read a take back from the Library and summarise it: header, length, level and seams. */
async function readTake(page: Page, name: string) {
  return page.evaluate(
    async ({ name, hz }) => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("md-library");
      const buf = await (await (await dir.getFileHandle(name)).getFile()).arrayBuffer();
      const v = new DataView(buf);
      const tag = (o: number) => String.fromCharCode(...new Uint8Array(buf, o, 4));
      const channels = v.getUint16(22, true);
      const bits = v.getUint16(34, true);
      const dataBytes = v.getUint32(40, true);
      const read = (i: number) => (bits === 32 ? v.getFloat32(44 + i * 4, true) : v.getInt16(44 + i * 2, true) / 32768);
      const frames = dataBytes / channels / (bits / 8);
      // Skip the first and last 0.1 s, where the fake device starts and stops.
      const edge = 4800;
      let peak = 0;
      let jump = 0;
      for (let c = 0; c < channels; c++) {
        for (let i = edge + 1; i < frames - edge; i++) {
          const x = read(i * channels + c);
          peak = Math.max(peak, Math.abs(x));
          jump = Math.max(jump, Math.abs(x - read((i - 1) * channels + c)));
        }
      }
      return {
        riff: tag(0), wave: tag(8), data: tag(36), riffSize: v.getUint32(4, true), size: buf.byteLength,
        rate: v.getUint32(24, true), channels, bits, dataBytes, frames, peak, jump,
        // The largest step a clean sine at this level can make between two samples.
        cleanStep: 2 * Math.sin((Math.PI * hz) / v.getUint32(24, true)),
      };
    },
    { name, hz: FAKE_MIC.hz },
  );
}

for (const server of SERVERS) {
  test(`records a take from the input, ${server.name}`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${server.url}?spike`);
    expect(await page.evaluate(() => self.crossOriginIsolated)).toBe(server.isolated);

    await page.getByRole("button", { name: "Arm" }).click();
    await expect(page.getByTestId("rec-message")).toHaveText(/Armed:/);
    await expect(page.getByTestId("processing")).toHaveText("echo false, noise false, gain false");
    // The click and playback go to the input's own interface when the browser can tell which it is.
    await expect(page.getByTestId("output")).not.toHaveText("–");
    await expect(page.getByTestId("level-1")).toHaveText(/-?\d+(\.\d)? dBFS/);

    // Calibrate reports its result on the panel and in the diagnostics. The fake input plays a
    // sine, not the click, so only the reporting is checked here; the real loopback is the owner's.
    await expect(page.getByTestId("calibration")).toHaveText("not calibrated");
    await page.getByRole("button", { name: "Calibrate" }).click();
    await expect(page.getByTestId("calibration")).toHaveText(/on input 1/);

    await page.getByLabel("Round trip in samples").fill(String(ROUND_TRIP));
    await page.getByRole("button", { name: "Record" }).click();
    await expect(page.getByTestId("rec-message")).toHaveText("Recording Take 1 (punch 2.1).wav…");
    await page.waitForTimeout(3_000);
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(page.getByTestId("rec-message")).toHaveText("Saved Take 1 (punch 2.1).wav to the Library.");

    const frames = Number(await page.getByTestId("frames").textContent());
    expect(frames).toBeGreaterThan(2.5 * 48_000);
    expect(frames).toBeLessThan(4 * 48_000);
    await expect(page.getByTestId("placed")).toHaveText(`${PUNCH - ROUND_TRIP} (punch ${PUNCH} − round trip ${ROUND_TRIP})`);
    await expect(page.getByTestId("fades")).toHaveText("240 / 240");
    await expect(page.getByTestId("channels")).toHaveText("mono");

    const wav = await readTake(page, "Take 1 (punch 2.1).wav");
    expect([wav.riff, wav.wave, wav.data]).toEqual(["RIFF", "WAVE", "data"]);
    expect(wav.rate).toBe(48_000);
    expect(wav.channels).toBe(1); // one input records a mono take
    // A mono take plays in both ears: through a stereo output both sides carry it equally.
    const sides = await page.evaluate(async (name) => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("md-library");
      const bytes = await (await (await dir.getFileHandle(name)).getFile()).arrayBuffer();
      const ctx = new OfflineAudioContext(2, 48_000, 48_000);
      const src = ctx.createBufferSource();
      src.buffer = await ctx.decodeAudioData(bytes);
      src.connect(ctx.destination);
      src.start();
      const out = await ctx.startRendering();
      const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      return [peak(out.getChannelData(0)), peak(out.getChannelData(1))];
    }, "Take 1 (punch 2.1).wav");
    expect(sides[0]).toBeGreaterThan(0.3);
    expect(sides[1]).toBeCloseTo(sides[0], 5);
    expect(wav.frames).toBe(frames);
    expect(wav.riffSize).toBe(wav.size - 8);
    expect(wav.dataBytes).toBe(wav.size - 44);
    // The fake microphone plays a half-scale sine; every piece arrived in order with no gap.
    expect(wav.peak).toBeGreaterThan(0.3);
    expect(wav.jump).toBeLessThan(wav.cleanStep * wav.peak * 1.5);

    // The take can be heard and downloaded as written.
    await page.getByRole("button", { name: "Play take" }).click();
    await expect(page.getByTestId("rec-message")).toHaveText("Played Take 1 (punch 2.1).wav.", { timeout: 10_000 });
    const takeDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download take" }).click();
    const takeFile = await takeDownload;
    expect(takeFile.suggestedFilename()).toBe("Take 1 (punch 2.1).wav");
    expect(readFileSync(await takeFile.path()).length).toBe(wav.size);

    // Inputs 1 and 2 together record a stereo take.
    await page.getByLabel("Record from").selectOption("1+2");
    await page.getByRole("button", { name: "Record" }).click();
    await page.waitForTimeout(1_000);
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(page.getByTestId("rec-message")).toHaveText("Saved Take 2 (punch 2.1).wav to the Library.");
    await expect(page.getByTestId("channels")).toHaveText("stereo");
    const pair = await readTake(page, "Take 2 (punch 2.1).wav");
    expect(pair.channels).toBe(2);
    expect(pair.peak).toBeGreaterThan(0.3);

    // An unplugged input during a take keeps what was written as a valid file.
    await page.getByRole("button", { name: "Record" }).click();
    await page.waitForTimeout(1_000);
    await page.getByRole("button", { name: "Simulate lost device" }).click();
    await expect(page.getByTestId("rec-message")).toHaveText("The input was disconnected. The take so far is kept as Take 3 (punch 2.1).wav.");
    const kept = await readTake(page, "Take 3 (punch 2.1).wav");
    expect(kept.frames).toBeGreaterThan(0.5 * 48_000);
    expect(kept.riffSize).toBe(kept.size - 8);

    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Save diagnostics" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("michael-dawson-diagnostics.json");
    const report = JSON.parse(readFileSync(await file.path(), "utf8"));
    expect(report.crossOriginIsolated).toBe(server.isolated);
    expect(report.projectRate).toBe(48_000);
    expect(report.roundTripSamples).toBe(ROUND_TRIP);
    expect(report.calibration).toMatch(/on input 1/);
    expect(report.opened.echoCancellation).toBe(false);
    expect(report.lastTake.name).toBe("Take 3 (punch 2.1).wav");
    expect(report.lastTake.interrupted).toBe(true);
    expect(errors).toEqual([]);
  });
}
