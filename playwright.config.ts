import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  use: {
    hasTouch: true,
    isMobile: true,
    timezoneId: "America/Los_Angeles",
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  },
});
