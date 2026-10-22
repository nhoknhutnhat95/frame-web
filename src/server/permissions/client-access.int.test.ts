import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearTestDatabase, ensureTestDatabase, makeOwner, makeProject } from "@/test/helpers/db";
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
import { requireSession } from "@/server/auth/session";
import { requireVideoContext } from "@/server/permissions/permission-service";
import { requireAssetAccess } from "@/server/permissions/access";
import { requireVersionAccess } from "@/server/workflow/version-access";
import { POST as postComment } from "@/app/api/assets/[assetId]/comments/route";

/**
 * The doors a client knocks on, while the team revises what they asked for.
 *
 * Three of them: the video, one version of it, and the files behind a version
 * (stream, poster, comments). All three say the same thing (D148): the version
 * they asked changes on is still theirs, the newer one in the team's hands is
 * not there at all, and nor is any version they were never sent — replaced or
 * not.
 */

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireSession: vi.fn(),
}));

describe("what a client may open", () => {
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
    project = await makeProject((await makeOwner()).userId);
    creator = await addProjectMember(project, ["content_creator"]);
    client = await addProjectMember(project, ["client_reviewer"]);
    video = await makeVideo(project, { createdBy: creator.userId });
    vi.mocked(requireSession).mockResolvedValue({
      id: client.userId,
      name: "Khách",
      username: "khach",
      image: null,
    });
  });

  async function version(
    workflowStatus: VideoVersionWorkflowStatus,
    sentToClient: boolean,
  ): Promise<AssetVersionDocument> {
    const made = await makeVersion(project, await reloadVideo(video._id), {
      uploadedBy: creator.userId,
      workflowStatus,
    });
    const assets = await assetsCollection();
    await assets.updateOne(
      { _id: made._id },
      { $set: { clientSubmittedAt: sentToClient ? new Date() : null } },
    );
    return made;
  }

  const hidden = { status: 404 };

  it("opens the video and the version they asked changes on, while the team revises it", async () => {
    const v1 = await version("superseded", true);
    const v2 = await version("pending_internal_review", false);

    await expect(requireVideoContext(video._id, "video.view")).resolves.toBeTruthy();
    await expect(requireVersionAccess(v1._id)).resolves.toBeTruthy();
    await expect(requireAssetAccess(v1._id, "video.view")).resolves.toBeTruthy();

    // The newer one, with the team, is not there at all.
    await expect(requireVersionAccess(v2._id)).rejects.toMatchObject(hidden);
    await expect(requireAssetAccess(v2._id, "video.view")).rejects.toMatchObject(hidden);
  });

  it("never opens a version they were not sent, replaced or not", async () => {
    // Turned down internally, then replaced: superseded, and never theirs.
    const v1 = await version("superseded", false);
    const v2 = await version("pending_client_review", true);

    await expect(requireVersionAccess(v1._id)).rejects.toMatchObject(hidden);
    await expect(requireAssetAccess(v1._id, "video.view")).rejects.toMatchObject(hidden);
    await expect(requireVersionAccess(v2._id)).resolves.toBeTruthy();
  });

  it("takes their comment on the version being revised, and tells the team", async () => {
    // Asked for: a client may go on adding to what they asked changes on.
    const v1 = await version("superseded", true);
    await version("pending_internal_review", false);

    const response = await postComment(
      new Request(`http://localhost/api/assets/${v1._id.toHexString()}/comments`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: "Thêm nhạc nền nữa nhé", timeMs: 0, audience: "client" }),
      }),
      { params: Promise.resolve({ assetId: v1._id.toHexString() }) },
    );
    expect(response.status).toBe(201);

    const notifications = await notificationsCollection();
    expect(
      await notifications.findOne({ recipientId: creator.userId, assetId: v1._id }),
    ).toMatchObject({ title: "Khách góp ý thêm" });
  });

  it("does not open a video nothing of which has reached them", async () => {
    await version("pending_internal_review", false);

    await expect(requireVideoContext(video._id, "video.view")).rejects.toMatchObject(hidden);
  });
});
