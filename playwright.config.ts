import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3100);
const baseURL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  // A fresh database per run: see the comment in global-setup.ts for why an
  // aged fixture makes the deadline assertions fail on a later day.
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // The Phase 2 flows drive four signed-in browsers through a full two-stage
  // review, including two real uploads and an ffprobe pass each.
  timeout: 300_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    video: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `pnpm exec next start --port ${PORT}`,
    url: `${baseURL}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      NODE_ENV: "production",
      MONGODB_DB: process.env.E2E_MONGODB_DB ?? "frame_review_e2e",
      BETTER_AUTH_URL: baseURL,
      PUBLIC_APP_URL: baseURL,
      STORAGE_ROOT: "./storage-e2e",
      // The suite creates several accounts in quick succession.
      AUTH_SIGNIN_MAX: "200",
      AUTH_SIGNUP_MAX: "200",
    },
  },
});
