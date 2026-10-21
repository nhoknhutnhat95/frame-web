import { expect, test } from "@playwright/test";
import {
  cardOfKind,
  createActor,
  createProject,
  uploadVideo,
  waitForUploadsToSettle,
} from "./phase2-helpers";

/**
 * The fields the mobile app reads, asserted against the real responses.
 *
 * The app lives in another repository and mirrors these shapes by hand, so its
 * type checker can only prove that its own copy is consistent — never that the
 * server still sends what the copy claims. A field renamed or dropped here
 * type-checks perfectly on both sides and breaks a screen on somebody's phone.
 *
 * So this is a contract test, and it is deliberately about presence and type
 * rather than value: what breaks the app is a missing key, not a different
 * number. Anything listed here is read by a mobile screen — remove it from the
 * app first, then from this list, then from the DTO.
 */

/** Reads one path with the session the page already holds. */
async function get(page: import("@playwright/test").Page, url: string) {
  return page.evaluate(async (target) => {
    const response = await fetch(target);
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }, url);
}

function has(body: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(body, key);
}

test("the asset list carries what the app's board draws", async ({ browser }) => {
  const admin = await createActor(browser, "contractboard");
  const projectId = await createProject(admin.page, "Mobile Contract");

  await admin.page.goto(`/projects/${projectId}`);
  await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  const listed = await get(admin.page, `/api/projects/${projectId}/videos`);
  expect(listed.status).toBe(200);

  const items = listed.body.items as Record<string, unknown>[];
  expect(items.length).toBeGreaterThan(0);

  const missing = [
    // Identity and the picture on the card.
    "id",
    "title",
    "kind",
    "posterUrl",
    "durationMs",
    "width",
    "height",
    "byteSize",
    "folderId",
    "createdAt",
    // What the card says about where it has got to.
    "workflowStatus",
    "unresolvedFeedbackCount",
    // The clock, which the app's card draws in its status line. The pace it
    // drew beside it is gone: every review has the same three days (D142).
    "reviewClock",
    // The card-per-asset model: grouping, and the two upload questions.
    "scriptVideoId",
    "acceptsVersion",
    "canStartAssets",
    // What a delete would take, and the version it would take it from.
    "deleteRemoves",
    "currentVersionId",
    "currentVersionNumber",
  ].filter((key) => !has(items[0], key));

  expect(missing, "fields the app's board reads that the list no longer sends").toEqual([]);

  // `deleteRemoves` decides the wording of a destructive confirmation, so a
  // value outside the two it may hold would leave the app guessing.
  for (const item of items) {
    expect(["version", "asset"]).toContain(item.deleteRemoves);
  }
});

test("the asset detail carries what the app's viewer draws", async ({ browser }) => {
  const admin = await createActor(browser, "contractviewer");
  const projectId = await createProject(admin.page, "Mobile Contract Detail");

  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  const detail = await get(admin.page, `/api/videos/${videoId}`);
  expect(detail.status).toBe(200);

  const missing = [
    "id",
    "projectId",
    "title",
    "kind",
    "currentVersionId",
    "currentVersionNumber",
    "workflowStatus",
    "processingStatus",
    "processingError",
    "approvedVersionNumber",
    "approvedByName",
    "isAutoApproved",
    "waitingOnNames",
    "waitingOnIds",
    "acceptsVersion",
    "canStartAssets",
    "scriptVideoId",
    // The stage's deadline, of either stage. The app's viewer used to work out
    // which one applied for itself and no longer does.
    "reviewClock",
    // Scoring, which the app draws in its fields tab.
    "rating",
    "unresolvedFeedbackCount",
    "capabilities",
  ].filter((key) => !has(detail.body, key));

  expect(missing, "fields the app's viewer reads that the detail no longer sends").toEqual([]);

  // Already running: uploading put the version in front of the internal
  // reviewers (D143), so the clock is theirs. The app reads every field of it.
  const clock = detail.body.reviewClock as Record<string, unknown>;
  expect(clock.stage).toBe("internal");
  expect(
    ["stage", "dueAt", "isOverdue", "msRemaining", "hasResponded"].filter(
      (key) => !has(clock, key),
    ),
  ).toEqual([]);

  const rating = detail.body.rating as Record<string, unknown>;
  expect(["average", "count", "mine"].filter((key) => !has(rating, key))).toEqual([]);

  const capabilities = detail.body.capabilities as Record<string, unknown>;
  const missingCapabilities = [
    // `canSubmitInternal` is gone, out of the order this file asks for: there
    // is nothing to submit since uploading sends a version on (D143), and the
    // app was left out of step on purpose. It still reads the field, finds it
    // missing, and draws no button, which is the right answer anyway.
    "canDecideInternal",
    "canDecideClient",
    "canUploadVersion",
    "canEditMetadata",
    // Whether to draw the stars at all, rather than finding out from a refusal.
    "canRate",
    "canOverride",
    "isClientReviewer",
    "isUploader",
  ].filter((key) => !has(capabilities, key));

  expect(missingCapabilities, "capabilities the app reads before drawing a control").toEqual([]);
});

test("the script route answers the shape the app's sheet renders", async ({ browser }) => {
  const admin = await createActor(browser, "contractscript");
  const projectId = await createProject(admin.page, "Mobile Contract Script");

  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);
  await admin.page.reload();

  const script = await get(admin.page, `/api/videos/${videoId}/script`);
  expect(script.status).toBe(200);

  expect(
    ["asset", "videoId", "title", "versionNumber", "isApproved"].filter(
      (key) => !has(script.body, key),
    ),
  ).toEqual([]);

  // The sheet hands these three straight to the renderer.
  const asset = script.body.asset as Record<string, unknown>;
  expect(["id", "displayName", "byteSize"].filter((key) => !has(asset, key))).toEqual([]);

  // And a script has none of its own, which is what stops the app offering the
  // sheet on a card that cannot fill it.
  const scriptId = await cardOfKind(admin.page, "script").getAttribute("data-video-id");
  expect((await get(admin.page, `/api/videos/${scriptId}/script`)).status).toBe(404);
});

test("the queue and the activity feed carry what the app's two newest screens read", async ({
  browser,
}) => {
  const admin = await createActor(browser, "contractqueue");
  const projectId = await createProject(admin.page, "Mobile Contract Queue");

  await admin.page.goto(`/projects/${projectId}`);
  await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  // --- the review queue ----------------------------------------------------
  const listed = await get(admin.page, `/api/projects/${projectId}/videos`);
  const card = (listed.body.items as Record<string, unknown>[])[0];

  const missingOnCard = [
    // Which of the two a row is — computed per viewer, and the reason the
    // screen exists at all.
    "isWaitingOnViewer",
    "waitingOnNames",
    "workflowStatus",
    "updatedAt",
    "currentVersionNumber",
    "kind",
    "title",
  ].filter((key) => !has(card, key));

  expect(missingOnCard, "fields the app's review queue reads").toEqual([]);
  expect(typeof card.isWaitingOnViewer).toBe("boolean");
  expect(Array.isArray(card.waitingOnNames)).toBe(true);

  // --- the project's own activity ------------------------------------------
  const feed = await get(admin.page, `/api/activity?projectId=${projectId}&limit=30`);
  expect(feed.status).toBe(200);
  expect(has(feed.body, "nextCursor"), "the app pages through this").toBe(true);

  const entries = feed.body.items as Record<string, unknown>[];
  expect(entries.length).toBeGreaterThan(0);

  const missingOnEntry = ["id", "action", "summary", "actorName", "actorType", "createdAt"].filter(
    (key) => !has(entries[0], key),
  );
  expect(missingOnEntry, "fields the app's activity screen reads").toEqual([]);

  // The summary is the whole record — an entry without one is a blank row on a
  // screen whose only job is saying what happened.
  for (const entry of entries) {
    expect(String(entry.summary ?? "").length).toBeGreaterThan(0);
  }
});
