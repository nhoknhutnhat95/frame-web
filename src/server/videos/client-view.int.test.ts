import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  clearTestDatabase,
  ensureTestDatabase,
  makeOwner,
  makeProject,
  type TestOwner,
} from "@/test/helpers/db";
import {
  addProjectMember,
  makeVersion,
  makeVideo,
  reloadVideo,
  type TestActor,
} from "@/test/helpers/workflow";
import { closeMongoClient } from "@/server/db/mongodb";
import {
  assetsCollection,
  notificationsCollection,
  type AssetVersionDocument,
  type ProjectDocument,
  type VideoDocument,
  type VideoVersionWorkflowStatus,
} from "@/server/db/collections";
import { listVideos, serializeVersion } from "@/server/videos/video-service";
import { listVersions } from "@/server/videos/version-service";
import { clientViewOf, hasReachedClient } from "@/server/workflow/transition-policy";
import { visibleVideoIdsFor } from "@/server/folders/folder-visibility";
import { searchEverything } from "@/server/search/search-service";
import { recordFeedbackWhileRevised } from "@/server/workflow/client-response";
import type { ProjectContext } from "@/server/permissions/permission-service";

/**
 * What a client sees of a video while the team revises it (D148).
 *
 * The version they asked changes on used to vanish the moment a newer one was
 * uploaded — and the whole video with it, until that one reached them. Now it
 * stays theirs, marked as being revised, and a version they were never sent
 * stays hidden even once it has been replaced.
 */
describe("a client's view of a video", () => {
  let owner: TestOwner;
  let project: ProjectDocument;
  let creator: TestActor;
  let client: TestActor;
  let video: VideoDocument;

  beforeAll(async () => {
    await ensureTestDatabase();
  });

  afterAll(async () => {
    await clearTestDatabase();
    await closeMongoClient();
  });

  beforeEach(async () => {
    await clearTestDatabase();
    owner = await makeOwner();
    project = await makeProject(owner.userId);
    creator = await addProjectMember(project, ["content_creator"]);
    client = await addProjectMember(project, ["client_reviewer"]);
    video = await makeVideo(project, { createdBy: creator.userId, title: "Phim quảng cáo" });
  });

  /** A version on this card, at a status, handed to the client or not. */
  async function version(
    workflowStatus: VideoVersionWorkflowStatus,
    options: { sentToClient: boolean; byteSize?: number },
  ): Promise<AssetVersionDocument> {
    const made = await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy: creator.userId,
      workflowStatus,
    });
    const assets = await assetsCollection();
    await assets.updateOne(
      { _id: made._id },
      {
        $set: {
          clientSubmittedAt: options.sentToClient ? new Date() : null,
          ...(options.byteSize ? { byteSize: options.byteSize } : {}),
        },
      },
    );
    return made;
  }

  const asClient = async () =>
    listVideos({
      projectId: project._id,
      clientVisibleOnly: true,
      viewer: { userId: client.userId, projectRoles: client.roles },
    });

  const asTeam = async () =>
    listVideos({
      projectId: project._id,
      viewer: { userId: creator.userId, projectRoles: creator.roles },
    });

  it("keeps the version they asked changes on while a newer one is with the team", async () => {
    const v1 = await version("superseded", { sentToClient: true, byteSize: 100 });
    const v2 = await version("pending_internal_review", { sentToClient: false, byteSize: 900 });

    const [card] = (await asClient()).items;
    expect(card).toMatchObject({
      currentVersionId: v1._id.toHexString(),
      currentVersionNumber: 1,
      isBeingRevised: true,
      // Nothing of v2: not its number, not its file, not its size.
      byteSize: 100,
    });
    expect(card.versions.map((entry) => entry.id)).toEqual([v1._id.toHexString()]);
    expect(card.versions[0].isCurrent).toBe(true);

    // The team sees the newest, as ever.
    const [theirs] = (await asTeam()).items;
    expect(theirs).toMatchObject({
      currentVersionId: v2._id.toHexString(),
      isBeingRevised: false,
      byteSize: 1000,
    });
  });

  it("marks the version they are shown as current, and as being revised", async () => {
    // What the review page and the versions route hand a client, version by
    // version: the one they have is current to them, not the team's newest.
    const v1 = await version("superseded", { sentToClient: true });
    const v2 = await version("pending_internal_review", { sentToClient: false });
    const card = await reloadVideo(video._id);
    const theirs = (await listVersions(video._id)).filter(hasReachedClient);
    const view = clientViewOf(theirs)!;
    const clientView = { versionId: view.version._id, isBeingRevised: view.isBeingRevised };

    expect(theirs.map((entry) => entry._id.toHexString())).toEqual([v1._id.toHexString()]);
    expect(serializeVersion(theirs[0], card, { clientView })).toMatchObject({
      isCurrent: true,
      isBeingRevised: true,
    });

    // The team reads the same rows by the card's own pointer, and nothing is
    // being revised for them.
    const all = await listVersions(video._id);
    const forTeam = all.map((entry) => serializeVersion(entry, card));
    expect(forTeam.find((entry) => entry.id === v2._id.toHexString())).toMatchObject({
      isCurrent: true,
      isBeingRevised: false,
    });
    expect(forTeam.find((entry) => entry.id === v1._id.toHexString())).toMatchObject({
      isCurrent: false,
      isBeingRevised: false,
    });
  });

  it("stops saying so once the newer version reaches them", async () => {
    await version("superseded", { sentToClient: true });
    const v2 = await version("pending_client_review", { sentToClient: true });

    const [card] = (await asClient()).items;
    expect(card).toMatchObject({ currentVersionId: v2._id.toHexString(), isBeingRevised: false });
    expect(card.versions).toHaveLength(2);
  });

  it("never shows them a version they were not sent, replaced or not", async () => {
    // Turned down internally, then replaced: superseded, and still never theirs.
    await version("superseded", { sentToClient: false });
    const v2 = await version("pending_client_review", { sentToClient: true });

    const [card] = (await asClient()).items;
    expect(card.versions.map((entry) => entry.id)).toEqual([v2._id.toHexString()]);
  });

  it("hides a video from them until something of it reaches them", async () => {
    await version("pending_internal_review", { sentToClient: false });

    expect((await asClient()).items).toEqual([]);
    expect((await asTeam()).items).toHaveLength(1);
  });

  it("keeps a version they approved, and an admin reopened, as being revised", async () => {
    const v1 = await version("draft", { sentToClient: true });

    const [card] = (await asClient()).items;
    expect(card).toMatchObject({ currentVersionId: v1._id.toHexString(), isBeingRevised: true });
  });

  it("counts a video being revised in its folder, and not one they never had", async () => {
    await version("superseded", { sentToClient: true });
    await version("pending_internal_review", { sentToClient: false });
    const internal = await makeVideo(project, { createdBy: creator.userId, title: "Nội bộ" });
    await makeVersion(project, internal, { uploadedBy: creator.userId, workflowStatus: "draft" });

    const context = { project, isClientReviewerOnly: true } as ProjectContext;
    const ids = (await visibleVideoIdsFor(context)).map((id) => id.toHexString());
    expect(ids).toEqual([video._id.toHexString()]);
  });

  it("finds a video being revised by the version they have", async () => {
    await version("superseded", { sentToClient: true });
    await version("pending_internal_review", { sentToClient: false });

    const results = await searchEverything({
      query: "quảng cáo",
      projectScope: [project._id],
      clientOnlyProjectIds: new Set([project._id.toHexString()]),
    });
    expect(results.assets.map((hit) => hit.id)).toEqual([video._id.toHexString()]);
    expect(results.assets[0].workflowStatus).toBe("superseded");
  });

  it("tells the team when the client adds to a version being revised", async () => {
    const v1 = await version("superseded", { sentToClient: true });
    const reviser = await addProjectMember(project, ["content_creator"]);
    const v2 = await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy: reviser.userId,
      workflowStatus: "pending_internal_review",
    });
    expect(v2).toBeTruthy();

    expect(await recordFeedbackWhileRevised(v1._id, client.userId, "comment-1")).toBe(true);

    const notifications = await notificationsCollection();
    const told = await notifications
      .find({ assetId: v1._id, type: "review.client_comment" })
      .toArray();
    // Whoever is revising it, and whoever made the card; never the client.
    expect(told.map((entry) => entry.recipientId).sort()).toEqual(
      [reviser.userId, creator.userId].sort(),
    );
    expect(told[0].title).toBe("Khách góp ý thêm");
  });

  it("does not, for a comment on a version still in front of them", async () => {
    const v1 = await version("client_changes_requested", { sentToClient: true });

    expect(await recordFeedbackWhileRevised(v1._id, client.userId, "comment-2")).toBe(false);
    const notifications = await notificationsCollection();
    expect(await notifications.countDocuments({ assetId: v1._id })).toBe(0);
  });
});
