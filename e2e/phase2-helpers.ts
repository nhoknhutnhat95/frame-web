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
/** The 5-second sample re-encoded as HEVC: what an iPhone hands over by default. */
export const FIXTURE_HEVC = path.resolve("src/test/fixtures/sample-hevc.mp4");
/** H.264 in a QuickTime container: the codec every browser plays, in the one they disagree on. */
export const FIXTURE_MOV = path.resolve("src/test/fixtures/sample-h264.mov");
/** AV1 in an MP4: plays in Chrome, not on an iPhone before the 15 Pro, so it is copied. */
export const FIXTURE_AV1 = path.resolve("src/test/fixtures/sample-av1.mp4");
/** VP9 with Opus in a WebM: copied for its codec and for its container alike. */
export const FIXTURE_VP9 = path.resolve("src/test/fixtures/sample-vp9.webm");
/** The sample with a 90° display matrix: a phone held upright, which ffprobe reports sideways. */
export const FIXTURE_ROTATED = path.resolve("src/test/fixtures/sample-rotated.mp4");
export const FIXTURE_AUDIO = path.resolve("src/test/fixtures/sample-audio.mp3");
/** JPEG, not PNG: ffprobe reports a duration for one and not the other. */
export const FIXTURE_IMAGE = path.resolve("src/test/fixtures/sample-image.jpg");
export const FIXTURE_SCRIPT = path.resolve("src/test/fixtures/sample-script.docx");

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
        // The same default the suite's server is pinned to; the worker would
        // otherwise read a developer's `.env`, which may turn the copies off.
        LIGHTER_COPIES: "true",
        TRANSCODE: "true",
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
    const user = await db.collection("user").findOne({ username: account.username });
    if (!user) throw new Error(`User ${account.username} not found after sign-up`);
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

export async function createProject(page: Page, name: string): Promise<string> {
  await page.getByRole("button", { name: "Dự án mới" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Tên").fill(name);
  await dialog.getByRole("button", { name: "Tạo dự án" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  await page.getByRole("link", { name, exact: false }).first().click();
  await page.waitForURL(/\/projects\//, { timeout: 30_000 });
  return page.url().split("/projects/")[1].split(/[?#]/)[0];
}

/**
 * Gives somebody roles in a project.
 *
 * Membership of the project is the whole of it. This used to upsert a
 * `workspace_members` row and stamp a `workspaceId` as well — writes to a
 * collection the workspace migration dropped, on a field projects no longer
 * carry. They were inert, but they quietly recreated a dropped collection in
 * every E2E run.
 */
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
    await db.collection("project_members").updateOne(
      { projectId: project._id, userId },
      {
        $set: { roles, status: "active", updatedAt: now },
        $setOnInsert: {
          _id: new ObjectId(),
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
  return uploadMedia(page, FIXTURE);
}

/** Uploads any fixture and waits for the card to be playable. */
/**
 * Puts a file on the board and waits for it to be reviewable.
 *
 * Every card begins with its script, so anything that is not one arrives as the
 * *second* version of a card the script created. That is the product rule, and
 * making the helper obey it rather than working around it is what keeps these
 * tests exercising the flow people actually have.
 *
 * The id comes from the database rather than from the first card on the board:
 * the board sorts by name, so the first card is whichever is alphabetically
 * first and not the one that was just added.
 */
/**
 * The card holding one kind of asset.
 *
 * Every asset is its own card, and the board groups them under the script they
 * were made from — so the script comes first and `.first()` is the script,
 * whatever the test was reaching for.
 */
export function cardById(page: Page, videoId: string) {
  return page.locator(`[data-testid="video-card"][data-video-id="${videoId}"]`);
}

export function cardOfKind(page: Page, kind: string) {
  return page.locator(`[data-testid="video-card"][data-kind="${kind}"]`);
}

/**
 * Another version of an asset already on the board.
 *
 * Through that card's own menu, because that is the only thing that means "one
 * more of this". The New Asset dialog makes a *new* asset from a script, which
 * is a different act and lands on a card of its own.
 */
export async function uploadNextVersion(
  page: Page,
  kind: string,
  fixture: string,
  note: string,
): Promise<void> {
  await cardOfKind(page, kind).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Tải lên bản mới" }).click();

  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Tệp", { exact: true }).setInputFiles(fixture);
  await dialog.getByRole("textbox", { name: /Đã thay đổi gì|Ghi chú/ }).fill(note);
  await dialog.getByRole("button", { name: "Tải lên" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await waitForUploadsToSettle(page);
}

export async function uploadMedia(page: Page, fixture: string): Promise<string> {
  // Counted before, waited for after. "A ready card exists" is already true on
  // a board that has one, so the second upload in a test sailed past this and
  // approved the *previous* card's script — which is not a script at all.
  const before = await page.locator('[data-testid="video-card"]').count();

  // The picker hands its file to the dialog rather than to the queue, so the
  // upload is confirmed there. That is the flow a person walks: choose, then
  // say what it is.
  await page.locator('[data-testid="upload-input"]').setInputFiles(FIXTURE_SCRIPT);
  const opening = page.getByRole("dialog");
  await expect(opening).toBeVisible({ timeout: 20_000 });
  await opening.getByRole("button", { name: "Tải lên" }).click();
  await expect(opening).toBeHidden({ timeout: 15_000 });

  await expect(page.locator('[data-testid="video-card"]')).toHaveCount(before + 1, {
    timeout: 180_000,
  });
  await expect(page.locator('[data-testid="video-card"][data-processing="ready"]')).toHaveCount(
    before + 1,
    { timeout: 180_000 },
  );

  if (fixture !== FIXTURE_SCRIPT) {
    // A cut no longer has to wait for its script, or have one at all. The
    // script is still approved here because the specs that use this were
    // written against that board: several count what is waiting on somebody,
    // and a script in draft would be one more thing waiting. Uploading with no
    // script is covered by `standalone-uploads.spec.ts`.
    await approveScriptOf(page);
    await addVersionToNewestCard(page, fixture);
  }

  return newestCardId(page);
}

/** Marks the newest card's script approved, as if both reviews had passed it. */
export async function approveScriptOf(page: Page): Promise<void> {
  const videoId = await newestCardId(page);
  await withDb(async (db) => {
    const video = await db
      .collection("videos")
      .findOne({ _id: ObjectId.createFromHexString(videoId) });
    await db
      .collection("assets")
      .updateOne(
        { _id: video!.currentAssetId },
        { $set: { workflowStatus: "approved", clientApprovedAt: new Date() } },
      );
    await db
      .collection("videos")
      .updateOne({ _id: video!._id }, { $set: { approvedAssetId: video!.currentAssetId } });
  });
  await page.reload();
}

/** Adds a version to the card most recently created on this board. */
async function addVersionToNewestCard(page: Page, fixture: string): Promise<void> {
  await page.getByRole("button", { name: "Nội dung mới" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Tệp", { exact: true }).setInputFiles(fixture);
  // No "is this a new thing?" step: the file answered it. The one question
  // left is which script it was made from, if any, and the answer here is the
  // first script in the list — not "none", which leads it.
  const scriptSelect = dialog.getByLabel("Làm ra từ kịch bản");
  await scriptSelect.click();
  // Scoped to the open listbox, and checked afterwards. An unscoped `option`
  // can match a row from a select that was just closed, which leaves the script
  // unset — and the upload then goes up on its own, with nothing for the test
  // to notice until something downstream looks for the link.
  await page
    .getByRole("listbox")
    .getByRole("option")
    .filter({ hasNotText: "Không gắn kịch bản" })
    .first()
    .click();
  await expect(scriptSelect).not.toContainText("Không gắn kịch bản");

  await dialog.getByRole("textbox", { name: /Đã thay đổi gì|Ghi chú/ }).fill("Làm ra từ kịch bản");
  await dialog.getByRole("button", { name: "Tải lên" }).click();

  // The dialog closes only when it accepted; if it refused, say so here rather
  // than letting the caller wait for a version that is never coming.
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await waitForUploadsToSettle(page);
  // Every card ready, not "at least one" — the card this just added is the one
  // that is still working, and the others were ready before it started.
  await expect
    .poll(
      async () => {
        const cards = page.locator('[data-testid="video-card"]');
        const total = await cards.count();
        const ready = await page
          .locator('[data-testid="video-card"][data-processing="ready"]')
          .count();
        return total > 0 && total === ready;
      },
      { timeout: 180_000 },
    )
    .toBe(true);
}

/** The newest card in the project this page is looking at. */
async function newestCardId(page: Page): Promise<string> {
  const projectId = new URL(page.url()).pathname.split("/projects/")[1]?.split("/")[0];
  return withDb(async (db) => {
    const video = await db
      .collection("videos")
      .findOne(
        { projectId: ObjectId.createFromHexString(projectId!) },
        { sort: { createdAt: -1 } },
      );
    if (!video) throw new Error("No card on this board after uploading");
    return String(video._id);
  });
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

export function reviewUrl(projectId: string, videoId: string): string {
  return `/projects/${projectId}/videos/${videoId}`;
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
  const tray = page.getByRole("complementary", { name: "Hàng chờ tải lên" });
  // Exact, and it has to be: an accessible name matches on a substring, and
  // the heading while an upload is running — "Đang tải lên 1 tệp" — contains
  // the one that means it has finished. A loose match returned the moment the
  // upload started, and every assertion after it read a board that had not
  // caught up yet.
  await expect(tray.getByRole("heading", { name: "Tải lên", exact: true })).toBeVisible({
    timeout: 180_000,
  });

  // "Tải lên" is the heading for finished *and* for failed, so reaching it is
  // not the same as succeeding. A retry button appears on exactly the items
  // that broke; without this check a refused upload left the board unchanged
  // and every later assertion blamed the wrong thing.
  const broken = tray.getByRole("button", { name: /^Tải lại / });
  if ((await broken.count()) > 0) {
    throw new Error(`An upload failed:
${(await tray.innerText()).trim()}`);
  }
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
