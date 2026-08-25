import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
import {
  clearTestDatabase,
  ensureTestDatabase,
  makeAsset,
  makeProject,
  makeWorkspace,
  type TestWorkspace,
} from "@/test/helpers/db";
import { closeMongoClient } from "@/server/db/mongodb";
import { assetsCollection, videosCollection, type ProjectDocument } from "@/server/db/collections";
import { allocateVersionNumber, latestVersionOfKind } from "@/server/videos/version-service";

/**
 * How version numbers are handed out.
 *
 * Each kind is its own line, so the numbers repeat across a card and the two
 * things that used to be true of them — unique within the card, and equal to
 * how many there are — are both false now.
 */
describe("version numbering", () => {
  let workspace: TestWorkspace;
  let project: ProjectDocument;
  let videoId: ObjectId;

  beforeAll(async () => {
    await ensureTestDatabase();
  });

  afterAll(async () => {
    await clearTestDatabase();
    await closeMongoClient();
  });

  beforeEach(async () => {
    await clearTestDatabase();
    workspace = await makeWorkspace("owner", "n");
    project = await makeProject(workspace.workspaceId, workspace.userId);

    videoId = new ObjectId();
    await (await videosCollection()).insertOne({
      _id: videoId,
      workspaceId: workspace.workspaceId,
      projectId: project._id,
      title: "Card",
      description: "",
      folderId: null,
      tagIds: [],
      currentAssetId: null,
      approvedAssetId: null,
      latestVersionNumber: 0,
      createdBy: workspace.userId,
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
  });

  const put = (kind: string, mimeType: string, versionNumber: number, extra = {}) =>
    makeAsset(project, workspace.userId, {
      videoId,
      versionNumber,
      kind,
      mimeType,
      workflowStatus: "draft",
      ...extra,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

  it("starts every kind at its own v1", async () => {
    await put("script", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", 1);

    // The script is on v1, and a video arriving next is not v2 of it.
    expect(await allocateVersionNumber(videoId, "video")).toBe(1);
    expect(await allocateVersionNumber(videoId, "script")).toBe(2);
  });

  it("does not hand out a number that a deleted version already used", async () => {
    await put("video", "video/mp4", 1, { status: "deleted" });
    await put("video", "video/mp4", 2);

    // Counting what survives says "one video, so the next is v2" — and v2 is
    // taken. The line remembers how far it got, not how much of it is left.
    expect(await allocateVersionNumber(videoId, "video")).toBe(3);
  });

  it("finds the newest of a kind without being confused by another line", async () => {
    await put("script", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", 1);
    const firstCut = await put("video", "video/mp4", 1);
    const secondCut = await put("video", "video/mp4", 2);

    expect(String((await latestVersionOfKind(videoId, "video"))?._id)).toBe(String(secondCut._id));
    expect(String((await latestVersionOfKind(videoId, "script"))?._id)).not.toBe(
      String(firstCut._id),
    );
  });

  it("lets a script and a cut share a number on one card", async () => {
    // They collided on a unique index that assumed one line per card, and the
    // write failed where nobody was watching: the upload reported success and
    // attached itself to nothing.
    await put("script", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", 1);
    await expect(put("video", "video/mp4", 1)).resolves.toBeDefined();

    const rows = await (await assetsCollection()).find({ videoId }).toArray();
    expect(rows).toHaveLength(2);
  });
});
