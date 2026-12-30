// King Ledley's browser tests, on their own: `pnpm e2e:ledley`.
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests/ledley",
  use: {
    ...devices["Desktop Chrome"],
    actionTimeout: 8_000,
    viewport: { width: 1440, height: 900 },
    baseURL: "http://127.0.0.1:4183",
    launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) },
  },
  fullyParallel: true,
  timeout: 150_000,
  webServer: { command: "node apps/ledley/serve.mjs", url: "http://127.0.0.1:4183/", reuseExistingServer: false },
});
