import { expect, test } from "@playwright/test";
import { ObjectId } from "mongodb";
import {
  assignReviewers,
  createActor,
  createProject,
  grantRoles,
  reviewUrl,
  uploadVideo,
  withDb,
} from "./phase2-helpers";

/**
 * Flow 3 from the spec: RBAC and privacy.
 *
 * The checks deliberately look at the raw payload, not just the rendered page.
 * A filter applied at render time would still ship internal data in the RSC
 * stream, and the API the player polls is a separate door again.
 */

test.describe.configure({ mode: "serial" });

const SECRET = "INTERNAL-ONLY-COLOUR-NOTE";

test("a client reviewer never receives internal data", async ({ browser }) => {
  const admin = await createActor(browser, "rbadmin");
  const reviewer = await createActor(browser, "rbreviewer");
  const client = await createActor(browser, "rbclient");
  const outsider = await createActor(browser, "rboutsider");
  const projectId = await createProject(admin.page, "RBAC Project");

  await grantRoles(projectId, reviewer.userId, ["internal_reviewer"]);
  await grantRoles(projectId, client.userId, ["client_reviewer"]);

  await admin.page.goto(`/projects/${projectId}`);
  const videoId = await uploadVideo(admin.page);
  await assignReviewers(videoId, [reviewer.userId], [client.userId]);

  const draftAssetId = await withDb(async (db) => {
    const video = await db
      .collection("videos")
      .findOne({ _id: ObjectId.createFromHexString(videoId) });
    return String(video!.currentAssetId);
  });

  // --- A draft is invisible to the client ---------------------------------
  await client.page.goto(reviewUrl(projectId, videoId));
  await expect(client.page.getByRole("button", { name: "Duyệt bản này" })).toHaveCount(0);

  const draftRequestStatus = await client.page.evaluate(
    async (url) => (await fetch(url)).status,
    `/api/versions/${draftAssetId}/client-review-request`,
  );
  expect(draftRequestStatus).toBe(404);

  // The media itself, not just the metadata: a draft must not be playable.
  const draftMedia = await client.page.evaluate(
    async (urls) => {
      const results = [];
      for (const url of urls) results.push((await fetch(url)).status);
      return results;
    },
    [
      `/api/assets/${draftAssetId}/stream`,
      `/api/assets/${draftAssetId}/poster`,
      `/api/assets/${draftAssetId}/comments`,
    ],
  );
  for (const status of draftMedia) expect(status).toBe(404);

  const draftVersionList = await client.page.evaluate(async (url) => {
    const response = await fetch(url);
    if (!response.ok) return { status: response.status, count: -1 };
    const body = await response.json();
    return { status: response.status, count: body.items.length };
  }, `/api/videos/${videoId}/versions`);
  // Either hidden outright or listed as empty; never the draft itself.
  expect(draftVersionList.count).toBeLessThanOrEqual(0);

  // --- Move it to client review, then plant an internal comment -----------
  await admin.page.goto(reviewUrl(projectId, videoId));
  await admin.page.getByRole("button", { name: "Gửi duyệt nội bộ" }).click();
  let dialog = admin.page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Gửi" }).click();
  await expect(admin.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "pending_internal_review",
    { timeout: 20_000 },
  );

  await reviewer.page.goto(reviewUrl(projectId, videoId));
  const composer = reviewer.page.getByLabel("Bình luận", { exact: true });
  await composer.click();
  await composer.fill(SECRET);
  await reviewer.page.getByRole("button", { name: "Gửi bình luận" }).click();
  await expect(reviewer.page.getByText(SECRET)).toBeVisible({ timeout: 20_000 });

  await reviewer.page.getByRole("button", { name: "Duyệt nội bộ" }).click();
  dialog = reviewer.page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Duyệt và gửi" }).click();
  await expect(reviewer.page.getByTestId("workflow-status")).toHaveAttribute(
    "data-status",
    "pending_client_review",
    { timeout: 20_000 },
  );

  // --- The client can now open it, but sees none of the internal thread ---
  await client.page.goto(reviewUrl(projectId, videoId));
  await expect(client.page.getByRole("button", { name: "Duyệt bản này" }).first()).toBeVisible({
    timeout: 20_000,
  });

  // Rendered page, including the streamed server payload.
  expect(await client.page.content()).not.toContain(SECRET);

  // The API the player polls.
  const commentPayload = await client.page.evaluate(
    async (url) => (await fetch(url)).text(),
    `/api/assets/${draftAssetId}/comments`,
  );
  expect(commentPayload).not.toContain(SECRET);

  // The open-feedback count on the project card. A badge reading "1" would
  // tell the client an internal thread exists just as surely as the text.
  const videoPayload = await client.page.evaluate(async (url) => {
    const response = await fetch(url);
    return { status: response.status, body: await response.json() };
  }, `/api/videos/${videoId}`);

  expect(videoPayload.status).toBe(200);
  expect(videoPayload.body.unresolvedFeedbackCount).toBe(0);

  // The roster, which this test used to require a 403 on. Opened to the whole
  // project by decision: a client is a member, and who else is on the project
  // is not the internal material the rest of this test guards. Everything
  // above and below still refuses them, which is the line that matters.
  const membersStatus = await client.page.evaluate(
    async (url) => (await fetch(url)).status,
    `/api/projects/${projectId}/members`,
  );
  expect(membersStatus).toBe(200);

  // --- A client cannot post into the internal thread ----------------------
  const injected = await client.page.evaluate(
    async ({ url }) => {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: "sneaky", timeMs: 0, audience: "internal" }),
      });
      return { status: response.status, body: await response.text() };
    },
    { url: `/api/assets/${draftAssetId}/comments` },
  );

  if (injected.status < 400) {
    // If accepted, it must have been stored as a client comment regardless.
    expect(injected.body).toContain('"audience":"client"');
  }

  // --- Someone with no membership at all sees nothing ---------------------
  await outsider.page.goto(reviewUrl(projectId, videoId));
  await expect(outsider.page.getByRole("button", { name: "Duyệt bản này" })).toHaveCount(0);

  const outsiderStatus = await outsider.page.evaluate(
    async (url) => (await fetch(url)).status,
    `/api/videos/${videoId}`,
  );
  expect(outsiderStatus).toBe(404);

  await Promise.all([admin.close(), reviewer.close(), client.close(), outsider.close()]);
});

test("a creator without admin rights reads the roster but cannot change it", async ({
  browser,
}) => {
  const admin = await createActor(browser, "mgadmin");
  const creator = await createActor(browser, "mgcreator");
  const projectId = await createProject(admin.page, "Member Guard");
  await grantRoles(projectId, creator.userId, ["content_creator"]);

  await creator.page.goto(`/projects/${projectId}`);
  // Reading who else is on the project is not administration, so the tab is
  // there and the endpoint answers. What it must not carry is the ability to
  // change any of it, which is the rest of this test.
  await expect(creator.page.getByRole("tab", { name: /^Thành viên/ })).toHaveCount(1);

  const statuses = await creator.page.evaluate(async (id) => {
    const read = await fetch(`/api/projects/${id}/members`);
    const invite = await fetch(`/api/projects/${id}/invitations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "guard@local.test", roles: ["viewer"] }),
    });
    return { read: read.status, invite: invite.status };
  }, projectId);
  expect(statuses.read).toBe(200);
  expect(statuses.invite).toBe(403);

  await Promise.all([admin.close(), creator.close()]);
});
