import { expect, test } from "@playwright/test";
import { sineWav } from "./support/wav.ts";

// Phase 10, more than two inputs (build prompt §13, §16; docs/spec/panels/audio-input.md). The
// browser's own capture cannot be made to deliver more than two channels in a test (Chromium's
// fake devices and WebAudio streams arrive as stereo), so the interface is stood in for at the
// point where its stream enters the page: a four-input interface whose inputs carry four
// different tones. Everything after it is the app's real path: the channel count read back,
// the input list and meters, the recorder worklet picking inputs 3 and 4, the ring and the file.

const TONES = [{ hz: 250, level: 0.1 }, { hz: 375, level: 0.2 }, { hz: 500, level: 0.3 }, { hz: 750, level: 0.4 }];

test("A four-input interface: every input is listed and metered, and Inputs 3 + 4 record a stereo take of those two", async ({ page }) => {
  await page.addInitScript((tones) => {
    const fake = new WeakSet<MediaStream>();
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const s = ctx.createMediaStreamDestination().stream;
      fake.add(s);
      const t = s.getAudioTracks()[0]!;
      const settings = t.getSettings.bind(t);
      t.getSettings = () => ({ ...settings(), channelCount: tones.length, sampleRate: 48_000, echoCancellation: false, noiseSuppression: false, autoGainControl: false });
      Object.defineProperty(t, "label", { value: "Four-input interface" });
      return s;
    };
    const original = AudioContext.prototype.createMediaStreamSource;
    AudioContext.prototype.createMediaStreamSource = function (this: AudioContext, stream: MediaStream) {
      if (!fake.has(stream)) return original.call(this, stream);
      const merge = this.createChannelMerger(tones.length);
      tones.forEach((x, i) => {
        const o = this.createOscillator();
        o.frequency.value = x.hz;
        const g = this.createGain();
        g.gain.value = x.level;
        o.connect(g).connect(merge, 0, i);
        o.start();
      });
      return merge as unknown as MediaStreamAudioSourceNode;
    };
  }, TONES);
  await page.goto("/");
  await page.getByTestId("import-input").setInputFiles([{ name: "Guide.wav", mimeType: "audio/wav", buffer: sineWav(6, 110) }]);
  await expect(page.getByTestId("status")).toHaveText(/Copied into the Audio Library: Guide.wav/);
  await page.getByRole("button", { name: "Arm Guide for recording" }).click();
  await page.getByRole("button", { name: "Record", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Record" });
  await expect(panel.getByTestId("input-count")).toHaveText(/^4 opened\./);
  await expect(panel.getByTestId("input-opened")).toHaveText("inputs 1 to 4 at 48 kHz");
  await expect(panel.getByRole("radio")).toHaveCount(6); // four mono, 1 + 2 and 3 + 4
  await expect(panel.getByRole("meter")).toHaveCount(4);
  // Each meter reads its own input: −20, −14, −10.5 and −8 dB peaks.
  await expect.poll(async () => Number(await panel.getByRole("meter", { name: "Input 4 level" }).getAttribute("value")), { timeout: 10_000 }).toBeGreaterThan(-10);
  const m1 = Number(await panel.getByRole("meter", { name: "Input 1 level" }).getAttribute("value"));
  expect(m1).toBeGreaterThan(-22);
  expect(m1).toBeLessThan(-18);

  await panel.getByLabel("Inputs 3 + 4 (stereo)").check();
  await panel.getByLabel("Round trip in samples").fill("0");
  await panel.getByRole("button", { name: "Close Record" }).click();
  await page.evaluate(() => {
    const s = (window as unknown as { mdSession: { view: object; setView(v: unknown): void } }).mdSession;
    s.setView({ ...s.view, area: { from: 230_400 + 144_000, to: 230_400 + 192_000, first: 0, last: 0 }, selectedClips: [] }); // bar 1 is at 4.8 s
  });
  await page.keyboard.press("Shift+R");
  await expect(page.getByTestId("status")).toHaveText(/^Take 1 \(punch 2\.2\) placed on Guide/, { timeout: 20_000 });

  // The take holds inputs 3 and 4, left and right: their tones and levels, nothing of 1 and 2.
  const take = await page.evaluate(async () => {
    const lib = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("md-workspace")).getDirectoryHandle("AudioLibrary");
    const buf = await (await (await lib.getFileHandle("Take 1 (punch 2.2).wav")).getFile()).arrayBuffer();
    const v = new DataView(buf);
    const channels = v.getUint16(22, true);
    const bits = v.getUint16(34, true);
    const frames = v.getUint32(40, true) / channels / (bits / 8);
    const read = (i: number) => (bits === 32 ? v.getFloat32(44 + i * 4, true) : v.getInt16(44 + i * 2, true) / 32768);
    const out = [];
    for (let c = 0; c < channels; c++) {
      let peak = 0;
      let ups = 0;
      const from = 4800, to = frames - 4800;
      for (let i = from + 1; i < to; i++) {
        const x = read(i * channels + c);
        peak = Math.max(peak, Math.abs(x));
        if (read((i - 1) * channels + c) < 0 && x >= 0) ups++;
      }
      out.push({ peak, hz: (ups * 48_000) / (to - from) });
    }
    return { channels, out };
  });
  expect(take.channels).toBe(2);
  expect(take.out[0]!.peak).toBeCloseTo(0.3, 2);
  expect(take.out[0]!.hz).toBeGreaterThan(495);
  expect(take.out[0]!.hz).toBeLessThan(505);
  expect(take.out[1]!.peak).toBeCloseTo(0.4, 2);
  expect(take.out[1]!.hz).toBeGreaterThan(745);
  expect(take.out[1]!.hz).toBeLessThan(755);
});
