import { expect, test } from "@playwright/test";
import { ObjectId } from "mongodb";
import {
  createActor,
  createProject,
  grantRoles,
  reviewUrl,
  uploadMedia,
  waitForUploadsToSettle,
  withDb,
  workspaceSlugOf,
  FIXTURE,
  FIXTURE_SCRIPT,
} from "./phase2-helpers";

/**
 * A script, reviewed, and then the thing made from it.
 *
 * The flow the whole feature exists for: words first, signed off, and only then
 * a cut — which records which script it came from. What is worth driving here
 * rather than unit-testing is the part that only exists in a browser: turning a
 * selection into a character range, and finding the same words highlighted
 * after a reload.
 */

test.describe.configure({ mode: "serial" });

/** Highlights part of one paragraph, the way dragging across it would. */
async function highlight(page: import("@playwright/test").Page, blockIndex: number, to: number) {
  await page.locator(`[data-block-index="${blockIndex}"]`).evaluate(
    (element, end) => {
      const node = element.firstChild?.firstChild ?? element.firstChild!;
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, end);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    },
    to,
  );
}

test("a script is read on the page, not downloaded to be read", async ({ browser }) => {
  const admin = await createActor(browser, "scriptread");
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Script Read");

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadMedia(admin.page, FIXTURE_SCRIPT);
  await waitForUploadsToSettle(admin.page);
  await admin.page.goto(reviewUrl(slug, projectId, videoId));

  const stage = admin.page.getByTestId("script-stage");
  await expect(stage).toBeVisible({ timeout: 30_000 });
  await expect(stage).toContainText("MÙA HÈ RỰC RỠ");
  await expect(stage).toContainText("BÃI BIỂN");

  // None of the player is there, because none of it applies.
  await expect(admin.page.getByTestId("review-video")).toHaveCount(0);
  await expect(admin.page.getByRole("slider", { name: "Seek" })).toHaveCount(0);
  // And no gear: every row in it belongs to a picture, a timeline or a
  // rendition ladder, so it would open on nothing.
  await expect(admin.page.getByTestId("player-settings")).toHaveCount(0);
});

test("highlighting a line is what a comment on a script points at", async ({ browser }) => {
  const admin = await createActor(browser, "scriptmark");
  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Script Mark");

  await admin.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadMedia(admin.page, FIXTURE_SCRIPT);
  await waitForUploadsToSettle(admin.page);
  await admin.page.goto(reviewUrl(slug, projectId, videoId));
  await expect(admin.page.getByTestId("script-stage")).toBeVisible({ timeout: 30_000 });

  await highlight(admin.page, 2, 24);
  await admin.page.getByLabel("Comment", { exact: true }).fill("Cắt ngắn cảnh này");
  await admin.page.getByRole("button", { name: "Send comment" }).click();
  await expect(admin.page.getByText("Cắt ngắn cảnh này")).toBeVisible({ timeout: 15_000 });

  // What was stored, in the document's own coordinates. Read from the database
  // rather than the screen: this is what a reviewer opens tomorrow.
  const anchor = await withDb(async (db) => {
    const comment = await db.collection("comments").findOne({ body: "Cắt ngắn cảnh này" });
    return comment?.textAnchor as
      | { blockIndex: number; start: number; end: number; quote: string }
      | undefined;
  });

  expect(anchor).toBeTruthy();
  expect(anchor!.blockIndex).toBe(2);
  expect(anchor!.start).toBe(0);
  expect(anchor!.end).toBe(24);
  // The quote is the part that lasts. Offsets only mean anything against the
  // exact text they were taken from; this is what the comment can still show
  // when a later draft says something else.
  expect(anchor!.quote).toBe("Mặt trời nhô lên khỏi mặ");

  // The mark survives a reload, drawn from the stored range.
  await admin.page.reload();
  const marked = admin.page.locator('[data-block-index="2"] mark');
  await expect(marked).toHaveCount(1);
  await expect(marked).toHaveText("Mặt trời nhô lên khỏi mặ");

  // And the comment carries the quote so the panel says what it is about.
  await expect(admin.page.getByRole("button", { name: /^Show the highlighted text/ })).toBeVisible();
});

test("an approved script opens the shoot instead of locking the card", async ({ browser }) => {
  const admin = await createActor(browser, "scriptflow");
  const creator = await createActor(browser, "scriptcreator");
  const reviewer = await createActor(browser, "scriptreviewer");
  const client = await createActor(browser, "scriptclient");

  const slug = workspaceSlugOf(admin.page);
  const projectId = await createProject(admin.page, "Script Flow");
  await grantRoles(projectId, creator.userId, ["content_creator"]);
  await grantRoles(projectId, reviewer.userId, ["internal_reviewer"]);
  await grantRoles(projectId, client.userId, ["client_reviewer"]);

  await creator.page.goto(`/w/${slug}/projects/${projectId}`);
  const videoId = await uploadMedia(creator.page, FIXTURE_SCRIPT);
  await waitForUploadsToSettle(creator.page);

  const scriptAssetId = await withDb(async (db) => {
    const video = await db.collection("videos").findOne({ _id: new ObjectId(videoId) });
    return String(video!.currentAssetId);
  });

  const call = (actor: typeof creator, path: string, body: unknown) =>
    actor.page.evaluate(
      async (input) => {
        const response = await fetch(input.path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(input.body),
        });
        return response.status;
      },
      { path, body },
    );

  // The script goes through exactly the review a video does.
  expect(await call(creator, `/api/versions/${scriptAssetId}/submit-internal`, {})).toBe(200);
  expect(
    await call(reviewer, `/api/versions/${scriptAssetId}/internal-decision`, {
      decision: "approve",
    }),
  ).toBe(200);
  expect(
    await call(client, `/api/versions/${scriptAssetId}/client-decision`, { decision: "approve" }),
  ).toBe(200);

  const approved = await withDb(async (db) =>
    db.collection("assets").findOne({ _id: new ObjectId(scriptAssetId) }),
  );
  expect(approved?.workflowStatus).toBe("approved");

  // Now the cut. An approved *video* would refuse this; an approved script is
  // the point at which the work it describes can start.
  await creator.page.goto(`/w/${slug}/projects/${projectId}`);
  await creator.page.getByRole("button", { name: /^Actions for/ }).first().click();

  // The row is offered rather than greyed out, and going through it is what
  // proves the card is not locked.
  const uploadNext = creator.page.getByRole("menuitem", { name: /Upload v2/ });
  await expect(uploadNext).toBeVisible();
  await uploadNext.click();

  const dialog = creator.page.getByRole("dialog");
  await dialog.getByLabel("File", { exact: true }).setInputFiles(FIXTURE);
  await dialog.getByLabel("What changed").fill("Bản dựng đầu tiên từ kịch bản");
  await dialog.getByRole("button", { name: "Upload" }).click();
  await waitForUploadsToSettle(creator.page);

  // The cut records which script it came from — the approved one.
  const cut = await withDb(async (db) => {
    const video = await db.collection("videos").findOne({ _id: new ObjectId(videoId) });
    return db.collection("assets").findOne({ _id: video!.currentAssetId });
  });
  expect(cut?.kind).toBe("video");
  expect(String(cut?.scriptAssetId)).toBe(scriptAssetId);
});
