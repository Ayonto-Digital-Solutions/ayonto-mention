import { defineConfig } from "@playwright/test";

/** On the build server the Chromium that Playwright installs, on a developer's machine the Chrome that is there. */
const browser = process.env.CI ? {} : { channel: "chrome" };

export default defineConfig({
  testDir: "tests",
  testMatch: "*.test.mjs",
  outputDir: "out",
  fullyParallel: true,
  timeout: 20000,
  forbidOnly: Boolean(process.env.CI),
  workers: 2,
  reporter: "list",
  use: { ...browser, locale: "de-DE", timezoneId: "Europe/Berlin", viewport: { width: 1200, height: 800 }, trace: "retain-on-failure" },
});
