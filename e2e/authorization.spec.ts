import { expect, test } from "@playwright/test";
import {
  createActor,
  createProject,
  grantRoles,
  uploadMedia,
  waitForUploadsToSettle,
  withDb,
  FIXTURE,
  FIXTURE_AUDIO,
  FIXTURE_IMAGE,
  type Actor,
} from "./phase2-helpers";
import { ObjectId } from "mongodb";

/**
 * The review workflow, driven through the HTTP API by people who should not be
 * allowed to drive it.
 *
 * The policy itself is covered exhaustively by unit tests, and the happy path
 * by the workflow E2E. What neither reaches is the layer where a bypass would
 * actually live: a route that forgot its guard, asked for the wrong capability,
 * or let one tenant name another tenant's id. So every request here is made
 * with a real session cookie against the real routes, and asserts the *status
 * code* rather than what the screen chose to draw.
 *
 * A refusal to a client-only member is a 404 rather than a 403 throughout, on
 * purpose: telling them "forbidden" would confirm that a version they are not
 * allowed to know about exists.
 */

test.describe.configure({ mode: "serial" });

/** The asset id of a video's current version. */
async function currentAssetId(videoId: string): Promise<string> {
  return withDb(async (db) => {
    const video = await db.collection("videos").findOne({ _id: new ObjectId(videoId) });
    return String(video!.currentAssetId);
  });
}

/**
 * Gives somebody a real project of their own, and no seat in this one.
 *
 * Not the same as a stranger with no account: this is a colleague who signs in,
 * has work of their own, and simply was never added *here*. It is the shape a
 * leak most plausibly takes inside a company, and it reaches a different branch
 * than somebody with nothing at all. Before, being "in the workspace" was that
 * shape; with the project as the top of the tree, having a different project is.
 */
async function giveThemTheirOwnProject(userId: string): Promise<void> {
  await withDb(async (db) => {
    const now = new Date();
    const projectId = new ObjectId();
    await db.collection("projects").insertOne({
      _id: projectId,
      name: "Somewhere else",
      description: "",
      status: "active",
      accent: "violet",
      coverAssetId: null,
      createdBy: userId,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
    });
    await db.collection("project_members").insertOne({
      _id: new ObjectId(),
      projectId,
      userId,
      roles: ["project_admin"],
      status: "active",
      invitedBy: userId,
      createdAt: now,
      updatedAt: now,
    });
  });
}

/**
 * The newest video this person uploaded into this project.
 *
 * `uploadMedia` reads the first card on the board, which is whichever sorts
 * first — and the board sorts by name, so the front of it has nothing to do
 * with what was uploaded last and the helper returns whichever card happens to
 * be called something early in the alphabet. Reading the id from the database
 * instead makes it say what it means.
 */
async function newestVideoIdFor(projectId: string, userId: string): Promise<string> {
  return withDb(async (db) => {
    const video = await db
      .collection("videos")
      .findOne(
        { projectId: new ObjectId(projectId), createdBy: userId },
        { sort: { createdAt: -1 } },
      );
    return String(video!._id);
  });
}

async function workflowStatus(assetId: string): Promise<string> {
  return withDb(async (db) => {
    const asset = await db.collection("assets").findOne({ _id: new ObjectId(assetId) });
    return String(asset!.workflowStatus);
  });
}

interface ApiResult {
  status: number;
  json: unknown;
}

/**
 * Calls the API as this person, from inside their own browser.
 *
 * Not through Playwright's `page.request`: Better Auth names its cookie
 * `__Secure-frame-review.session_token`, and a `__Secure-` cookie is only sent
 * over HTTPS. The browser treats 127.0.0.1 as a secure context and sends it
 * for an in-page fetch; Playwright's separate HTTP client applies the rule
 * strictly and sends nothing, so every request arrives unauthenticated and
 * comes back 401. That looks exactly like an authorization test passing for
 * the wrong reason, which is why this goes through the page.
 */
async function call(
  actor: Actor,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<ApiResult> {
  return actor.page.evaluate(
    async (input) => {
      const response = await fetch(input.path, {
        method: input.method,
        headers: input.body == null ? undefined : { "content-type": "application/json" },
        body: input.body == null ? undefined : JSON.stringify(input.body),
      });
      let json: unknown = null;
      try {
        json = await response.json();
      } catch {
        json = null;
      }
      return { status: response.status, json };
    },
    { method, path, body: body ?? null },
  );
}

const get = (actor: Actor, path: string) => call(actor, "GET", path);
const post = (actor: Actor, path: string, body: unknown) => call(actor, "POST", path, body);

interface Cast {
  admin: Actor;
  creator: Actor;
  reviewer: Actor;
  client: Actor;
  viewer: Actor;
  outsider: Actor;
  projectId: string;
  videoId: string;
  assetId: string;
}

/**
 * A project with one person in each role, and a version the creator uploaded —
 * which the upload has already put in front of the internal reviewers (D143).
 */
async function setUp(browser: Parameters<typeof createActor>[0], prefix: string): Promise<Cast> {
  const admin = await createActor(browser, `${prefix}admin`);
  const creator = await createActor(browser, `${prefix}creator`);
  const reviewer = await createActor(browser, `${prefix}reviewer`);
  const client = await createActor(browser, `${prefix}client`);
  const viewer = await createActor(browser, `${prefix}viewer`);
  // Signed in, with work of their own, and nothing to do with this project.
  const outsider = await createActor(browser, `${prefix}outsider`);
  const projectId = await createProject(admin.page, `Authz ${prefix}`);
  await grantRoles(projectId, creator.userId, ["content_creator"]);
  await grantRoles(projectId, reviewer.userId, ["internal_reviewer"]);
  await grantRoles(projectId, client.userId, ["client_reviewer"]);
  await grantRoles(projectId, viewer.userId, ["viewer"]);

  await creator.page.goto(`/projects/${projectId}`);
  const videoId = await uploadMedia(creator.page, FIXTURE);
  await waitForUploadsToSettle(creator.page);
  const assetId = await currentAssetId(videoId);

  return { admin, creator, reviewer, client, viewer, outsider, projectId, videoId, assetId };
}

test("a version in internal review is invisible to the client and to outsiders", async ({
  browser,
}) => {
  const cast = await setUp(browser, "hidden");
  expect(await workflowStatus(cast.assetId)).toBe("pending_internal_review");

  // Every /api/assets route funnels through one guard, so the rule is checked
  // on each of them rather than trusted to hold from one sample.
  for (const path of ["stream", "poster", "download", "comments", "renditions"]) {
    const asClient = await get(cast.client, `/api/assets/${cast.assetId}/${path}`);
    expect(asClient.status, `client GET ${path}`).toBe(404);

    const asOutsider = await get(cast.outsider, `/api/assets/${cast.assetId}/${path}`);
    expect(asOutsider.status, `outsider GET ${path}`).toBe(404);
  }

  // The version routes hide it too, and hide it the same way.
  const clientDecision = await post(cast.client, `/api/versions/${cast.assetId}/client-decision`, {
    decision: "approve",
  });
  expect(clientDecision.status).toBe(404);

  const outsiderDecision = await post(
    cast.outsider,
    `/api/versions/${cast.assetId}/internal-decision`,
    { decision: "approve" },
  );
  expect(outsiderDecision.status).toBe(404);

  // And the video itself, by id.
  expect((await get(cast.outsider, `/api/videos/${cast.videoId}`)).status).toBe(404);
  expect((await get(cast.client, `/api/videos/${cast.videoId}`)).status).toBe(404);

  // An internal member with no reviewing role can look but not touch.
  expect((await get(cast.viewer, `/api/assets/${cast.assetId}/stream`)).status).toBe(200);
  expect(
    (
      await post(cast.viewer, `/api/versions/${cast.assetId}/internal-decision`, {
        decision: "approve",
      })
    ).status,
  ).toBe(403);

  // And a colleague who runs a project of their own, but was never added to
  // this one, is as much of a stranger to it as somebody from another company.
  await giveThemTheirOwnProject(cast.outsider.userId);
  for (const path of ["stream", "poster", "download"]) {
    const attempt = await get(cast.outsider, `/api/assets/${cast.assetId}/${path}`);
    expect(attempt.status, `neighbour GET ${path}`).toBe(404);
  }
  expect((await get(cast.outsider, `/api/videos/${cast.videoId}`)).status).toBe(404);
  expect((await get(cast.outsider, `/api/projects/${cast.projectId}/videos`)).status).toBe(404);
});

test("uploading sends it, and only a reviewer decides", async ({ browser }) => {
  const cast = await setUp(browser, "submit");

  // Sent by the upload itself. The route that used to send it is gone, so
  // there is no second way in to keep guarded (D143).
  expect(await workflowStatus(cast.assetId)).toBe("pending_internal_review");
  expect(
    (await post(cast.creator, `/api/versions/${cast.assetId}/submit-internal`, {})).status,
  ).toBe(404);

  // Still not the client's business: internal review has not finished.
  expect((await get(cast.client, `/api/assets/${cast.assetId}/stream`)).status).toBe(404);

  // A plain creator is refused on the capability, before the workflow is
  // consulted at all — they simply do not hold the reviewing role.
  const creatorDecision = await post(
    cast.creator,
    `/api/versions/${cast.assetId}/internal-decision`,
    { decision: "approve" },
  );
  expect(creatorDecision.status).toBe(403);

  const approved = await post(cast.reviewer, `/api/versions/${cast.assetId}/internal-decision`, {
    decision: "approve",
  });
  expect(approved.status).toBe(200);
  expect(await workflowStatus(cast.assetId)).toBe("pending_client_review");

  // A second decision once the stage is over fails on status, not on role —
  // the same answer everybody gets, so the order cannot be probed.
  const late = await post(cast.reviewer, `/api/versions/${cast.assetId}/internal-decision`, {
    decision: "approve",
  });
  expect(late.status).toBe(409);
});

test("wearing both hats lets you sign off your own upload", async ({ browser }) => {
  // There was a two-person rule here: whoever uploaded a version could not
  // decide on it, whatever else they held. It is gone, because on a small team
  // the editor and the reviewer are the same person and the rule left them
  // waiting for somebody who does not exist. Holding the reviewing role is now
  // the whole question, and a creator who holds none is still turned away —
  // asserted in the media-kinds test further down, and again below.
  const cast = await setUp(browser, "bothhats");
  await grantRoles(cast.projectId, cast.creator.userId, ["content_creator", "internal_reviewer"]);

  const selfApprove = await post(cast.creator, `/api/versions/${cast.assetId}/internal-decision`, {
    decision: "approve",
  });
  expect(selfApprove.status).toBe(200);
  expect(await workflowStatus(cast.assetId)).toBe("pending_client_review");

  // Requesting changes on your own upload is the same door, and it opens too.
  await cast.creator.page.goto(`/projects/${cast.projectId}`);
  await uploadMedia(cast.creator.page, FIXTURE);
  await waitForUploadsToSettle(cast.creator.page);
  const secondVideo = await newestVideoIdFor(cast.projectId, cast.creator.userId);
  const secondAsset = await currentAssetId(secondVideo);
  const selfReject = await post(cast.creator, `/api/versions/${secondAsset}/internal-decision`, {
    decision: "request_changes",
    note: "Needs work",
  });
  expect(selfReject.status).toBe(200);
  expect(await workflowStatus(secondAsset)).toBe("internal_changes_requested");

  // A project admin holds the reviewing capability outright, so their own
  // upload is theirs to decide on as well.
  await cast.admin.page.goto(`/projects/${cast.projectId}`);
  await uploadMedia(cast.admin.page, FIXTURE);
  await waitForUploadsToSettle(cast.admin.page);
  const adminVideo = await newestVideoIdFor(cast.projectId, cast.admin.userId);
  const adminAsset = await currentAssetId(adminVideo);

  const adminSelf = await post(cast.admin, `/api/versions/${adminAsset}/internal-decision`, {
    decision: "approve",
  });
  expect(adminSelf.status).toBe(200);

  // The line that is left: a viewer holds no reviewing role and never decides,
  // whoever uploaded the version.
  const byViewer = await post(cast.viewer, `/api/versions/${adminAsset}/internal-decision`, {
    decision: "approve",
  });
  expect(byViewer.status).toBe(403);
});

test("the client stage opens to the client and the admin, and to nobody else", async ({
  browser,
}) => {
  const cast = await setUp(browser, "client");

  await post(cast.reviewer, `/api/versions/${cast.assetId}/internal-decision`, {
    decision: "approve",
  });
  expect(await workflowStatus(cast.assetId)).toBe("pending_client_review");

  // What was hidden a moment ago is theirs to see now.
  expect((await get(cast.client, `/api/assets/${cast.assetId}/stream`)).status).toBe(200);

  // But an outsider is still an outsider.
  expect((await get(cast.outsider, `/api/assets/${cast.assetId}/stream`)).status).toBe(404);

  // The client decision belongs to the client — and to the project's admin,
  // which the next test is about. Neither the person who made the work nor the
  // person who reviewed it internally may sign it off.
  for (const actor of [cast.creator, cast.reviewer, cast.viewer]) {
    const attempt = await post(actor, `/api/versions/${cast.assetId}/client-decision`, {
      decision: "approve",
    });
    expect(attempt.status, `${actor.account.username} client-decision`).toBe(403);
  }

  const decided = await post(cast.client, `/api/versions/${cast.assetId}/client-decision`, {
    decision: "approve",
  });
  expect(decided.status).toBe(200);
  expect(await workflowStatus(cast.assetId)).toBe("approved");

  // Reopening is an admin's job, and it costs a stated reason.
  for (const actor of [cast.creator, cast.reviewer, cast.client]) {
    const attempt = await post(actor, `/api/versions/${cast.assetId}/reopen`, {
      reason: "Changed our minds about the ending",
    });
    expect([403, 404], `${actor.account.username} reopen`).toContain(attempt.status);
  }

  const noReason = await post(cast.admin, `/api/versions/${cast.assetId}/reopen`, {
    reason: "nope",
  });
  expect(noReason.status).toBe(422);

  const reopened = await post(cast.admin, `/api/versions/${cast.assetId}/reopen`, {
    reason: "Changed our minds about the ending",
  });
  expect(reopened.status).toBe(200);
  expect(await workflowStatus(cast.assetId)).toBe("draft");

  // Nothing sends a draft on by hand any more (D143), so the review bar offers
  // no button for it and says what it is waiting for instead.
  await cast.creator.page.goto(`/projects/${cast.projectId}/videos/${cast.videoId}`);
  await expect(cast.creator.page.getByText("Đang chờ bản mới từ người làm.")).toBeVisible({
    timeout: 20_000,
  });
  await expect(cast.creator.page.getByRole("button", { name: "Gửi duyệt nội bộ" })).toHaveCount(0);
});

test("an admin decides at the client's stage, with no reason asked", async ({ browser }) => {
  // D144. The project's admin — and an administrator of the installation, who
  // is the project's admin wherever they go — approve or ask for changes in the
  // client's place, whoever the stage names. It is the client's decision
  // written down rather than an override, so no reason is asked.
  const cast = await setUp(browser, "foradmin");
  await withDb((db) =>
    db
      .collection("videos")
      .updateOne(
        { _id: new ObjectId(cast.videoId) },
        { $set: { clientReviewerIds: [cast.client.userId] } },
      ),
  );
  await post(cast.reviewer, `/api/versions/${cast.assetId}/internal-decision`, {
    decision: "approve",
  });
  expect(await workflowStatus(cast.assetId)).toBe("pending_client_review");

  const byAdmin = await post(cast.admin, `/api/versions/${cast.assetId}/client-decision`, {
    decision: "request_changes",
    note: "Khách gọi điện: cắt ngắn đoạn mở",
  });
  expect(byAdmin.status).toBe(200);
  expect(await workflowStatus(cast.assetId)).toBe("client_changes_requested");
  // Recorded as what it was, and as theirs.
  const decision = await withDb((db) =>
    db
      .collection("review_decisions")
      .findOne({ assetId: new ObjectId(cast.assetId), stage: "client" }),
  );
  expect(decision).toMatchObject({ decision: "changes_requested", decidedBy: cast.admin.userId });

  // Somebody who administers the installation, and was never added here.
  await withDb((db) =>
    db
      .collection("user")
      .updateOne({ _id: new ObjectId(cast.outsider.userId) }, { $set: { isAdmin: true } }),
  );
  await cast.creator.page.goto(`/projects/${cast.projectId}`);
  await uploadMedia(cast.creator.page, FIXTURE);
  await waitForUploadsToSettle(cast.creator.page);
  const second = await currentAssetId(await newestVideoIdFor(cast.projectId, cast.creator.userId));
  await post(cast.reviewer, `/api/versions/${second}/internal-decision`, { decision: "approve" });
  expect(await workflowStatus(second)).toBe("pending_client_review");

  const byInstallationAdmin = await post(cast.outsider, `/api/versions/${second}/client-decision`, {
    decision: "approve",
  });
  expect(byInstallationAdmin.status).toBe(200);
  expect(await workflowStatus(second)).toBe("approved");
});

test("audio and images go through the same review as video", async ({ browser }) => {
  // The workflow is about a piece of content, not about what kind of file it
  // holds — but nothing had ever pushed anything except a video through it.
  const cast = await setUp(browser, "kinds");

  for (const [label, fixture] of [
    ["audio", FIXTURE_AUDIO],
    ["image", FIXTURE_IMAGE],
  ] as const) {
    await cast.creator.page.goto(`/projects/${cast.projectId}`);
    await uploadMedia(cast.creator.page, fixture);
    await waitForUploadsToSettle(cast.creator.page);
    const videoId = await newestVideoIdFor(cast.projectId, cast.creator.userId);
    const assetId = await currentAssetId(videoId);

    expect((await get(cast.client, `/api/assets/${assetId}/stream`)).status, label).toBe(404);

    // Sent by its upload, whatever kind of file it is.
    expect(await workflowStatus(assetId), `${label} sent`).toBe("pending_internal_review");

    const selfApprove = await post(cast.creator, `/api/versions/${assetId}/internal-decision`, {
      decision: "approve",
    });
    // A creator holds no reviewing role, whoever uploaded it.
    expect(selfApprove.status, `${label} decided by a creator`).toBe(403);

    const approved = await post(cast.reviewer, `/api/versions/${assetId}/internal-decision`, {
      decision: "approve",
    });
    expect(approved.status, `${label} internal approve`).toBe(200);

    expect((await get(cast.client, `/api/assets/${assetId}/stream`)).status, label).toBe(200);

    const decided = await post(cast.client, `/api/versions/${assetId}/client-decision`, {
      decision: "approve",
    });
    expect(decided.status, `${label} client approve`).toBe(200);
    expect(await workflowStatus(assetId), label).toBe("approved");
  }
});
