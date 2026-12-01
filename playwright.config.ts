import { defineConfig, devices } from "@playwright/test";

// E2E_PORT lets the suite reuse a dev server already running on another port
// (Next allows one dev server per checkout).
const port = Number(process.env.E2E_PORT ?? 3000);
// E2E_PROD=1 builds and serves the production bundle instead of `next dev`.
// Measured 2026-12-01: about 19 min including the build against 20.5 min on dev,
// so it is for release checks (it catches timing races dev hides), not every run.
const prod = !!process.env.E2E_PROD;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [["line"], ["html", { open: "never" }]] : "line",
  use: {
    baseURL: `http://localhost:${port}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure"
  },
  projects: [
    { name: "chromium-desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 1000 } } },
    { name: "chromium-mobile", use: { ...devices["Pixel 7"] } }
  ],
  webServer: {
    command: prod ? `npm run build && npm run start -- -p ${port}` : `npm run dev -- -p ${port}`,
    url: `http://localhost:${port}/town-play`,
    reuseExistingServer: !process.env.CI,
    timeout: prod ? 600_000 : 120_000,
    env: { NEXT_PUBLIC_DEMO_MODE: "static" }
  }
});
