import { defineConfig, devices } from "@playwright/test";
import { writeFakeMic } from "./tests/browser/support/fake-mic.ts";

const executable = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};

export default defineConfig({
  testDir: "tests/browser",
  use: { baseURL: "http://127.0.0.1:4173" },
  timeout: 150_000,
  webServer: [
    { command: "node apps/web/serve.mjs apps/web/dist/michael-dawson.html 4173", url: "http://127.0.0.1:4173/", reuseExistingServer: false },
    { command: "node apps/web/serve.mjs apps/web/dist/michael-dawson.html 4174 --no-isolation", url: "http://127.0.0.1:4174/", reuseExistingServer: false },
  ],
  projects: [
    {
      name: "chromium",
      testIgnore: /(recording|punch)\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        // Where Playwright cannot download its own Chromium, point CHROMIUM_PATH at an installed one.
        launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"], ...executable },
      },
    },
    {
      // Phase 2: a fake microphone that plays a generated WAV, and no permission prompt.
      name: "recording",
      testMatch: /(recording|punch)\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: {
          args: [
            "--autoplay-policy=no-user-gesture-required",
            "--use-fake-device-for-media-stream",
            "--use-fake-ui-for-media-stream",
            `--use-file-for-fake-audio-capture=${writeFakeMic()}`,
          ],
          ...executable,
        },
      },
    },
  ],
});
