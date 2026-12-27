import { defineConfig } from "@playwright/test";

// A Boat key on this machine would replace the registration flow under test.
for (const name of ["BOAT_API_KEY", "BOAT_API_TOKEN"])
  Reflect.deleteProperty(process.env, name);

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  reporter: "line",
  use: {
    headless: true,
    launchOptions: {
      executablePath:
        process.env.PLAYWRIGHT_CHROMIUM ?? "/usr/bin/google-chrome",
    },
  },
});
