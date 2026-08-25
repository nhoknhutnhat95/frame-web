import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { MongoClient, ObjectId } from "mongodb";
import { makeAccount, signIn, signUp, type TestAccount } from "./helpers";

/**
 * Helpers for the Phase 2 journeys.
 *
 * Membership is wired directly in the database rather than through the
 * invitation UI: Phase 2 does not send email, so an invitation link would have
 * to be copied out of the admin screen anyway, and that is covered by its own
 * test rather than repeated in every flow.
 */

export const FIXTURE = path.resolve("src/test/fixtures/sample-5s.mp4");
/** Tall enough that the rendition ladder has something below it to make. */
export const FIXTURE_720P = path.resolve("src/test/fixtures/sample-720p.mp4");
export const FIXTURE_AUDIO = path.resolve("src/test/fixtures/sample-audio.mp3");
/** JPEG, not PNG: ffprobe reports a duration for one and not the other. */
export const FIXTURE_IMAGE = path.resolve("src/test/fixtures/sample-image.jpg");

const execFileAsync = promisify(execFile);

export interface WorkerRunSummary {
  scanned: number;
  autoApproved: number;
  skipped: number;
}

const MONGO_URI = process.env.MONGODB_URI ?? "mongodb://localhost:27017";
const MONGO_DB = process.env.E2E_MONGODB_DB ?? "frame_review_e2e";

/**
 * Runs the real deadline worker as a subprocess.
 *
 * Importing the module directly would pull in `server-only`, and would be
 * testing something other than what ships: production runs this script, so the
 * test runs the same script against the same database.
 */
export async function runWorkerOnce(): Promise<WorkerRunSummary> {
  const { stdout } = await execFileAsync(
    "pnpm",
    [
      "exec",
      "tsx",
      "--conditions",
      "react-server",
      "scripts/process-review-deadlines.ts",
      "--once",
    ],
    {
      env: { ...process.env, MONGODB_DB: MONGO_DB, STORAGE_ROOT: "./storage-e2e" },
      shell: process.platform === "win32",
      timeout: 120_000,
    },
  );

  const line = stdout.split(/\r?\n/).find((entry) => entry.includes("[review-deadlines]")) ?? "";
  const read = (key: string) => Number(new RegExp(`${key}=(\\d+)`).exec(line)?.[1] ?? 0);

  return {
    scanned: read("scanned"),
    autoApproved: read("auto-approved"),
    skipped: read("skipped"),
  };
}

/**
 * Runs the real transcode worker as a subprocess.
 *
 * The same script a deployment runs, for the same reason the deadline worker is
 * driven this way: importing the module would pull in `server-only`, and would
 * be testing something other than what ships.
 */
export async function runTranscodeOnce(batch = 5): Promise<void> {
  await execFileAsync(
    "pnpm",
    ["exec", "tsx", "--conditions", "react-server", "scripts/process-transcodes.ts"],
    {
      env: {
        ...process.env,
        MONGODB_DB: MONGO_DB,
        STORAGE_ROOT: "./storage-e2e",
        TRANSCODE_BATCH: String(batch),
      },
      shell: process.platform === "win32",
      timeout: 300_000,
    },
  );
}

export async function withDb<T>(run: (db: import("mongodb").Db) => Promise<T>): Promise<T> {
  const client = new MongoClient(MONGO_URI);
  await client.connect();
  try {
    return await run(client.db(MONGO_DB));
  } finally {
    await client.close();
  }
}

/**
 * Every context opened by `createActor`, closed after the test that opened it.
 *
 * Registered here rather than left to each spec: several specs forgot, and by
 * the end of a full run the browser was holding sixty contexts, each with a
 * live page and some with a `<video>` element. That is not free — Chromium
 * limits concurrent decoders — and it made a late spec hang for its whole
 * five-minute timeout while passing on its own.
 */
const openContexts = new Set<BrowserContext>();

test.afterEach(async () => {
  const contexts = [...openContexts];
  openContexts.clear();
  await Promise.all(contexts.map((context) => context.close().catch(() => undefined)));
});

export interface Actor {
  account: TestAccount;
  userId: string;
  page: Page;
  close: () => Promise<void>;
}

/** Signs a fresh account up in its own browser context. */
export async function createActor(browser: Browser, prefix: string): Promise<Actor> {
  const account = makeAccount(prefix);
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signUp(page, account);

  const userId = await withDb(async (db) => {
    const user = await db.collection("user").findOne({ email: account.email });
    if (!user) throw new Error(`User ${account.email} not found after sign-up`);
    return String(user._id);
  });

  openContexts.add(context);
  return {
    account,
    userId,
    page,
    close: async () => {
      openContexts.delete(context);
      await context.close();
    },
  };
}

export async function signInAs(browser: Browser, account: TestAccount): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  openContexts.add(context);
  const page = await context.newPage();
  await signIn(page, account);
  return page;
}

export function workspaceSlugOf(page: Page): string {
  return new URL(page.url()).pathname.split("/")[2];
}

export async function createProject(page: Page, name: string): Promise<string> {
  await page.getByRole("button", { name: "New Project" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  await page.getByRole("link", { name, exact: false }).first().click();
  await page.waitForURL(/\/projects\//, { timeout: 30_000 });
  return page.url().split("/projects/")[1].split(/[?#]/)[0];
}

/** Adds someone to the workspace and gives them project roles. */
export async function grantRoles(
  projectId: string,
  userId: string,
  roles: string[],
): Promise<void> {
  await withDb(async (db) => {
    const project = await db
      .collection("projects")
      .findOne({ _id: ObjectId.createFromHexString(projectId) });
    if (!project) throw new Error("Project not found");

    const now = new Date();
    await db.collection("workspace_members").updateOne(
      { workspaceId: project.workspaceId, userId },
      {
        $set: { role: "workspace_member", updatedAt: now },
        $setOnInsert: {
          _id: new ObjectId(),
          workspaceId: project.workspaceId,
          userId,
          createdAt: now,
        },
      },
      { upsert: true },
    );

    await db.collection("project_members").updateOne(
      { projectId: project._id, userId },
      {
        $set: { roles, status: "active", updatedAt: now },
        $setOnInsert: {
          _id: new ObjectId(),
          workspaceId: project.workspaceId,
          projectId: project._id,
          userId,
          invitedBy: "e2e",
          createdAt: now,
        },
      },
      { upsert: true },
    );
  });
}

/** Uploads a file and waits for it to become a ready video. */
export async function uploadVideo(page: Page): Promise<string> {
  await page.locator('[data-testid="upload-input"]').setInputFiles(FIXTURE);
  // "Ready" means ffprobe and the poster job are done, not just that the
  // bytes arrived — the card links out only at that point.
  await page.waitForSelector('[data-testid="video-card"][data-processing="ready"]', {
    timeout: 180_000,
  });

  const href = await page.locator('a[href*="/videos/"]').first().getAttribute("href");
  return href!.split("/videos/")[1].split(/[?#]/)[0];
}

/** Uploads any fixture and waits for the card to be playable. */
export async function uploadMedia(page: Page, fixture: string): Promise<string> {
  await page.locator('[data-testid="upload-input"]').setInputFiles(fixture);
  await page.waitForSelector('[data-testid="video-card"][data-processing="ready"]', {
    timeout: 180_000,
  });

  const href = await page.locator('a[href*="/videos/"]').first().getAttribute("href");
  return href!.split("/videos/")[1].split(/[?#]/)[0];
}

export async function assignReviewers(
  videoId: string,
  internal: string[],
  client: string[],
): Promise<void> {
  await withDb(async (db) => {
    await db
      .collection("videos")
      .updateOne(
        { _id: ObjectId.createFromHexString(videoId) },
        { $set: { internalReviewerIds: internal, clientReviewerIds: client } },
      );
  });
}

export function reviewUrl(slug: string, projectId: string, videoId: string): string {
  return `/w/${slug}/projects/${projectId}/videos/${videoId}`;
}

/** Pushes the live client review request past its deadline. */
export async function forceDeadlinePassed(videoId: string): Promise<void> {
  await withDb(async (db) => {
    await db
      .collection("review_requests")
      .updateOne(
        { videoId: ObjectId.createFromHexString(videoId), status: "pending" },
        { $set: { dueAt: new Date(Date.now() - 60_000) } },
      );
  });
}

export async function currentVersionStatus(videoId: string): Promise<string | null> {
  return withDb(async (db) => {
    const video = await db
      .collection("videos")
      .findOne({ _id: ObjectId.createFromHexString(videoId) });
    if (!video?.currentAssetId) return null;
    const asset = await db.collection("assets").findOne({ _id: video.currentAssetId });
    return (asset?.workflowStatus as string) ?? null;
  });
}

/**
 * Waits for the upload tray to go quiet.
 *
 * Navigating away mid-upload aborts it, so a test that uploads and then routes
 * somewhere else has to wait here first.
 */
export async function waitForUploadsToSettle(page: Page): Promise<void> {
  const tray = page.getByRole("complementary", { name: "Upload queue" });
  await expect(tray.getByRole("heading", { name: "Uploads" })).toBeVisible({ timeout: 180_000 });
}

/** Waits until the video has `count` versions and the newest one is playable. */
export async function waitForVersionCount(videoId: string, count: number): Promise<void> {
  await expect
    .poll(
      async () =>
        withDb(async (db) => {
          const video = await db
            .collection("videos")
            .findOne({ _id: ObjectId.createFromHexString(videoId) });
          if (!video) return 0;

          const ready = await db.collection("assets").countDocuments({
            videoId: video._id,
            status: "ready",
          });
          return ready;
        }),
      { timeout: 180_000, message: `waiting for ${count} ready versions` },
    )
    .toBeGreaterThanOrEqual(count);
}
