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
      // The floor env.ts allows. Every fixture is under 100 KB except the 720p
      // clip, and at the default 8 MiB every upload in this suite was one
      // chunk: the code that receives a second chunk, three at a time, had no
      // test at all when a production upload failed on exactly that. At 256 KiB
      // the 720p clip is three chunks, and the spec that uploads it checks so.
      UPLOAD_CHUNK_BYTES: "262144",
      // The suite tests the default, lighter copies and all. Next reads a
      // developer's own `.env` for anything not set here, and one that turns
      // the copies off for a small server marked every playable upload "done"
      // on arrival — the quality spec failed on a machine, not on the code.
      LIGHTER_COPIES: "true",
      // Likewise transcoding itself, which a small server may switch off too.
      TRANSCODE: "true",
      // The suite signs up well over a hundred accounts inside the limiter's
      // five-minute window, and the whole run takes about that long — so as the
      // suite grew, late tests started failing at sign-up with "We could not
      // create that account", which reads like a broken feature and is the
      // harness throttling itself. The ceiling is there to slow down a stranger
      // on the internet; nothing here is a stranger.
      AUTH_SIGNIN_MAX: "1000",
      AUTH_SIGNUP_MAX: "1000",
    },
  },
});
