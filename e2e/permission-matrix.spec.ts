import { expect, test, type Page } from "@playwright/test";
import { ObjectId } from "mongodb";
import {
  createActor,
  createProject,
  grantRoles,
  uploadVideo,
  waitForUploadsToSettle,
  withDb,
  type Actor,
} from "./phase2-helpers";

/**
 * The permission matrix, driven through the routes that enforce it.
 *
 * `role-definitions.test.ts` already asserts the capability table exhaustively,
 * but a table is only a claim about data. This asks the running system: with a
 * real session in a real role, is the request refused? A route that forgets its
 * `assertCan`, or reaches for the wrong capability, passes the unit test and
 * fails here — which is the whole reason this exists.
 *
 * The assertion is deliberately about refusal, not success. A permitted role
 * may still be turned away by state (409 for the wrong workflow status, 422 for
 * a rule about the file); what must never happen is a 403. So: refused roles
 * get 403 — or 404 where the resource is hidden from them entirely, which is
 * the same answer said more quietly — and permitted roles get anything else.
 */

test.describe.configure({ mode: "serial" });

const ROLES = [
  "project_admin",
  "content_creator",
  "internal_reviewer",
  "client_reviewer",
  "viewer",
] as const;

type Role = (typeof ROLES)[number];

interface Call {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  url: string;
  body?: unknown;
}

interface Action {
  /** What a person would call this. */
  name: string;
  /** The capability the route asks for, for the failure message. */
  capability: string;
  allowed: Role[];
  call: () => Call;
}

/** Everything the actions need, filled in once before the matrix runs. */
const world = {
  projectId: "",
  videoId: "",
  scriptVideoId: "",
  assetId: "",
  scriptAssetId: "",
  folderId: "",
  requestId: "",
  memberId: "",
};

const actors = new Map<Role, Actor>();

/** Fires a request with that role's own session, and reports only the status. */
async function statusOf(page: Page, call: Call): Promise<number> {
  return page.evaluate(async (input) => {
    const response = await fetch(input.url, {
      method: input.method,
      headers: input.body === undefined ? {} : { "content-type": "application/json" },
      body: input.body === undefined ? undefined : JSON.stringify(input.body),
    });
    return response.status;
  }, call);
}

const ALL: Role[] = [...ROLES];
/** Everyone in the project except the client, who is the other side of it. */
const INTERNAL: Role[] = ["project_admin", "content_creator", "internal_reviewer", "viewer"];
const WRITES: Role[] = ["project_admin", "content_creator"];
const ADMIN: Role[] = ["project_admin"];

function actions(): Action[] {
  return [
    // --- Xem ---------------------------------------------------------------
    {
      name: "list the assets in a project",
      capability: "video.view",
      allowed: ALL,
      call: () => ({ method: "GET", url: `/api/projects/${world.projectId}/videos` }),
    },
    {
      name: "list a card's versions",
      capability: "video.view",
      allowed: ALL,
      call: () => ({ method: "GET", url: `/api/videos/${world.videoId}/versions` }),
    },
    {
      name: "list the project's tags",
      capability: "project.view",
      allowed: ALL,
      call: () => ({ method: "GET", url: `/api/projects/${world.projectId}/tags` }),
    },
    {
      name: "list the project's folders",
      capability: "project.view",
      allowed: ALL,
      call: () => ({ method: "GET", url: `/api/projects/${world.projectId}/folders` }),
    },

    // --- Nội dung ----------------------------------------------------------
    {
      name: "create an asset",
      capability: "video.create",
      allowed: WRITES,
      call: () => ({
        method: "POST",
        url: `/api/projects/${world.projectId}/videos`,
        body: { title: `Made by a role ${Date.now()}` },
      }),
    },
    {
      name: "start an upload",
      capability: "version.upload",
      allowed: WRITES,
      call: () => ({
        method: "POST",
        url: "/api/uploads",
        body: {
          projectId: world.projectId,
          videoId: world.videoId,
          fileName: "matrix.mp4",
          mimeType: "video/mp4",
          byteSize: 1024,
          changeSummary: "permission matrix probe",
        },
      }),
    },
    {
      name: "rename an asset",
      capability: "video.updateMetadata",
      allowed: WRITES,
      call: () => ({
        method: "PATCH",
        url: `/api/videos/${world.videoId}`,
        body: { title: "Renamed by the matrix" },
      }),
    },
    {
      name: "see who can be made a reviewer",
      capability: "video.updateMetadata",
      allowed: WRITES,
      call: () => ({ method: "GET", url: `/api/projects/${world.projectId}/reviewers` }),
    },
    {
      // Making one is part of filing, so it went where filing is: everybody.
      // Renaming and archiving a tag stay `tag.manage`, because those reach
      // across every asset the tag is already on.
      name: "create a tag",
      capability: "tag.assign",
      allowed: ALL,
      call: () => ({
        method: "POST",
        url: `/api/projects/${world.projectId}/tags`,
        body: { name: `tag-${Date.now()}`, color: "violet" },
      }),
    },
    {
      name: "create a folder",
      capability: "folder.manage",
      allowed: WRITES,
      call: () => ({
        method: "POST",
        url: `/api/projects/${world.projectId}/folders`,
        body: { name: `folder-${Date.now()}` },
      }),
    },
    {
      name: "move something into a folder",
      capability: "folder.manage",
      allowed: WRITES,
      call: () => ({
        method: "POST",
        url: `/api/projects/${world.projectId}/move`,
        body: { videoIds: [world.videoId], folderIds: [], destinationFolderId: world.folderId },
      }),
    },
    {
      name: "put a tag on an asset",
      capability: "tag.assign",
      allowed: ALL,
      call: () => ({
        method: "PATCH",
        url: `/api/videos/${world.videoId}`,
        body: { tagIds: [] },
      }),
    },
    {
      name: "rate an asset",
      capability: "video.rate",
      allowed: ["project_admin", "content_creator", "internal_reviewer", "client_reviewer"],
      call: () => ({
        method: "PUT",
        url: `/api/videos/${world.videoId}/rating`,
        body: { value: 4 },
      }),
    },

    // --- Trao đổi ----------------------------------------------------------
    {
      name: "leave a comment",
      capability: "comment.internal / comment.client",
      allowed: ["project_admin", "content_creator", "internal_reviewer", "client_reviewer"],
      call: () => ({
        method: "POST",
        url: `/api/assets/${world.assetId}/comments`,
        body: { body: "A note from the matrix", timeMs: 0 },
      }),
    },
    {
      name: "list an asset's share links",
      capability: "share.view",
      allowed: WRITES,
      call: () => ({ method: "GET", url: `/api/share-links?assetId=${world.assetId}` }),
    },
    {
      name: "create a share link",
      capability: "share.manage",
      allowed: WRITES,
      call: () => ({
        method: "POST",
        url: "/api/share-links",
        body: { assetId: world.assetId, permission: "view" },
      }),
    },

    // --- Duyệt -------------------------------------------------------------
    {
      name: "submit for internal review",
      capability: "review.submitInternal",
      allowed: WRITES,
      call: () => ({
        method: "POST",
        url: `/api/versions/${world.assetId}/submit-internal`,
        body: { clientReviewType: "standard" },
      }),
    },
    {
      name: "decide at internal review",
      capability: "review.internalDecision",
      allowed: ["project_admin", "internal_reviewer"],
      call: () => ({
        method: "POST",
        url: `/api/versions/${world.assetId}/internal-decision`,
        body: { decision: "request_changes", note: "matrix probe" },
      }),
    },
    {
      name: "decide for the client",
      capability: "review.clientDecision",
      allowed: ["client_reviewer"],
      call: () => ({
        method: "POST",
        url: `/api/versions/${world.assetId}/client-decision`,
        body: { decision: "request_changes", note: "matrix probe" },
      }),
    },
    {
      name: "decide for the client by override",
      capability: "review.override",
      allowed: ADMIN,
      call: () => ({
        method: "POST",
        url: `/api/versions/${world.assetId}/client-decision`,
        body: {
          decision: "request_changes",
          note: "matrix probe",
          overrideReason: "Standing in for the client, on the record",
        },
      }),
    },
    {
      name: "reopen an approved version",
      capability: "review.override",
      allowed: ADMIN,
      call: () => ({
        method: "POST",
        url: `/api/versions/${world.assetId}/reopen`,
        body: { reason: "matrix probe" },
      }),
    },
    {
      name: "cancel a client review request",
      capability: "review.reissueRequest",
      allowed: ADMIN,
      call: () => ({
        method: "POST",
        url: `/api/client-review-requests/${world.requestId}/cancel`,
        body: { reason: "matrix probe" },
      }),
    },

    // --- Quản trị ----------------------------------------------------------
    {
      name: "list the project's members",
      // Everyone inside the project: knowing who else is here is part of
      // working here, and changing it is the admin half. The client reviewer
      // is not inside it — `rbac-privacy-flow` holds that line.
      capability: "project.members.view",
      allowed: INTERNAL,
      call: () => ({ method: "GET", url: `/api/projects/${world.projectId}/members` }),
    },
    {
      name: "invite somebody",
      capability: "project.members.manage",
      allowed: ADMIN,
      call: () => ({
        method: "POST",
        url: `/api/projects/${world.projectId}/invitations`,
        body: { email: `invited-${Date.now()}@local.test`, roles: ["viewer"] },
      }),
    },
    {
      name: "change somebody's roles",
      capability: "project.members.manage",
      allowed: ADMIN,
      call: () => ({
        method: "PATCH",
        url: `/api/projects/${world.projectId}/members/${world.memberId}`,
        body: { roles: ["viewer"] },
      }),
    },
    {
      name: "rename the project",
      capability: "project.update",
      allowed: ADMIN,
      call: () => ({
        method: "PATCH",
        url: `/api/projects/${world.projectId}`,
        body: { name: "Renamed by the matrix" },
      }),
    },
    {
      name: "archive an asset",
      capability: "video.archive",
      allowed: ADMIN,
      call: () => ({
        method: "PATCH",
        url: `/api/videos/${world.videoId}`,
        body: { lifecycleStatus: "archived" },
      }),
    },
  ];
}

test.beforeAll(async ({ browser }) => {
  const admin = await createActor(browser, "matrixadmin");
  actors.set("project_admin", admin);

  world.projectId = await createProject(admin.page, "Permission Matrix");

  for (const role of ROLES) {
    if (role === "project_admin") continue;
    const actor = await createActor(browser, `matrix${role.replace(/_/g, "")}`);
    await grantRoles(world.projectId, actor.userId, [role]);
    actors.set(role, actor);
  }

  // A card with a version on it, and the script card the helper makes first.
  await admin.page.goto(`/projects/${world.projectId}`);
  world.videoId = await uploadVideo(admin.page);
  await waitForUploadsToSettle(admin.page);

  const ids = await withDb(async (db) => {
    const video = await db
      .collection("videos")
      .findOne({ _id: ObjectId.createFromHexString(world.videoId) });
    const script = await db
      .collection("videos")
      .findOne({ projectId: video!.projectId, _id: { $ne: video!._id } });
    const folder = await db.collection("folders").insertOne({
      _id: new ObjectId(),
      projectId: video!.projectId,
      parentFolderId: null,
      name: "Matrix folder",
      ancestorIds: [],
      createdBy: "e2e",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const member = await db
      .collection("project_members")
      .findOne({ projectId: video!.projectId, userId: actors.get("viewer")!.userId });

    return {
      assetId: String(video!.currentAssetId),
      scriptVideoId: script ? String(script._id) : "",
      scriptAssetId: script ? String(script.currentAssetId) : "",
      folderId: String(folder.insertedId),
      memberId: member ? String(member._id) : "",
    };
  });

  world.assetId = ids.assetId;
  world.scriptVideoId = ids.scriptVideoId;
  world.scriptAssetId = ids.scriptAssetId;
  world.folderId = ids.folderId;
  world.memberId = ids.memberId;

  // Carry the version far enough that a client review request exists, so the
  // cancel route has something real to refuse people on. The internal decision
  // is made by the reviewer, not the admin: the admin uploaded it, and nobody
  // signs off their own work.
  await statusOf(admin.page, {
    method: "POST",
    url: `/api/versions/${world.assetId}/submit-internal`,
    body: { clientReviewType: "standard" },
  });
  await statusOf(actors.get("internal_reviewer")!.page, {
    method: "POST",
    url: `/api/versions/${world.assetId}/internal-decision`,
    body: { decision: "approve", note: "on to the client" },
  });

  world.requestId = await withDb(async (db) => {
    const request = await db
      .collection("review_requests")
      .findOne({ assetId: ObjectId.createFromHexString(world.assetId) });
    return request ? String(request._id) : new ObjectId().toHexString();
  });
});

test("every route enforces the matrix", async () => {
  const wrong: string[] = [];
  const broken: string[] = [];

  for (const action of actions()) {
    const permitted: Role[] = [];

    for (const role of ROLES) {
      const status = await statusOf(actors.get(role)!.page, action.call());

      // A body the schema rejects, or a method the route does not have, is
      // answered before any guard runs — and would otherwise read as "allowed"
      // for all five roles, which is exactly how an audit reports a clean bill
      // of health it never checked. Two of these were in the first draft.
      if (status === 400 || status === 405 || status === 415) {
        broken.push(`${action.name} [${action.capability}] never reached the guard (${status})`);
        break;
      }

      // 404 is the quiet form of a refusal: a client-only member is not told
      // that an internal version exists at all.
      if (status !== 403 && status !== 404) permitted.push(role);
    }

    if (broken.length > 0 && broken[broken.length - 1].startsWith(action.name)) continue;

    const expected = [...action.allowed].sort();
    const actual = [...permitted].sort();
    if (JSON.stringify(actual) === JSON.stringify(expected)) continue;

    const extra = actual.filter((role) => !expected.includes(role));
    const missing = expected.filter((role) => !actual.includes(role));
    const parts = [`${action.name} [${action.capability}]`];
    if (extra.length > 0) parts.push(`allowed but should not be: ${extra.join(" ")}`);
    if (missing.length > 0) parts.push(`refused but should be allowed: ${missing.join(" ")}`);
    wrong.push(parts.join(" | "));
  }

  // --- and the same matrix, as the board draws it ------------------------
  //
  // The routes refusing correctly is only half of it: a screen that offers a
  // button the server then refuses reads as a broken app rather than as a rule,
  // and one that hides an action somebody is entitled to is a feature they
  // never find. Both halves come from the same capability set, and this is what
  // proves they stayed together. It lives in this test rather than its own
  // because the actors are torn down after each one.
  const controls = [
    { name: "Nội dung mới", allowed: WRITES },
    { name: "Thư mục mới", allowed: WRITES },
  ];
  // A tab's accessible name carries its count badge — "Members 5" — so it is
  // matched by its start rather than exactly.
  const tabs = [
    // The roster is everyone inside the project's; the settings behind it are
    // the admin's, and the client gets neither.
    { name: "Thành viên", match: /^Thành viên/, allowed: INTERNAL },
    { name: "Thiết lập", match: /^Thiết lập/, allowed: ADMIN },
  ];

  for (const role of ROLES) {
    const page = actors.get(role)!.page;
    await page.goto(`/projects/${world.projectId}`);
    await expect(page.getByRole("tab", { name: /Nội dung/ })).toBeVisible({ timeout: 20_000 });

    for (const control of controls) {
      const shown =
        (await page.getByRole("button", { name: control.name, exact: true }).count()) > 0;
      const should = control.allowed.includes(role);
      if (shown !== should) {
        wrong.push(`board: ${role} is ${shown ? "offered" : "not offered"} "${control.name}"`);
      }
    }

    for (const tab of tabs) {
      const shown = (await page.getByRole("tab", { name: tab.match }).count()) > 0;
      const should = tab.allowed.includes(role);
      if (shown !== should) {
        wrong.push(`board: ${role} is ${shown ? "shown" : "not shown"} the ${tab.name} tab`);
      }
    }
  }

  // A broken probe is a broken audit, so it fails on its own terms rather than
  // being counted as a finding about the application.
  expect(broken.join(" // "), "probes that never reached a permission check").toBe("");

  // Every mismatch in one place: an audit that stops at the first one is an
  // audit somebody has to run five times to see the whole picture.
  expect(wrong.join(" // "), `${wrong.length} of ${actions().length} actions disagree`).toBe("");
});
