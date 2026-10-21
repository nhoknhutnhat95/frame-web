import path from "node:path";
import { readFile } from "node:fs/promises";
import { ObjectId } from "mongodb";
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
  makeVideo,
  reloadVersion,
  type TestActor,
} from "@/test/helpers/workflow";
import { closeMongoClient } from "@/server/db/mongodb";
import {
  activityLogsCollection,
  assetsCollection,
  notificationsCollection,
  projectMembersCollection,
  type ProjectDocument,
  type VideoDocument,
} from "@/server/db/collections";
import {
  completeUpload,
  createUploadSession,
  loadSession,
  receiveChunk,
} from "@/server/upload/upload-service";
import { resolveUploadTarget } from "@/server/upload/version-upload";
import { performTransition } from "@/server/workflow/workflow-service";
import { AppError } from "@/lib/errors";

/**
 * Uploading is sending (D143).
 *
 * There used to be a draft, and a button to send it to internal review. Now a
 * version that is ready goes to the internal reviewers the moment the upload
 * finishes, as whoever uploaded it — and a corrected file uploaded while the
 * first is still waiting there takes its place. These drive the real pipeline,
 * session to chunks to completion, because the step lives at its end.
 */

const VIDEO = path.resolve("src/test/fixtures/sample-5s.mp4");

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

describe("uploading a version", () => {
  let owner: TestOwner;
  let project: ProjectDocument;
  let creator: TestActor;
  let reviewer: TestActor;
  let video: VideoDocument;
  let bytes: Buffer;

  beforeAll(async () => {
    await ensureTestDatabase();
    bytes = await readFile(VIDEO);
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
    reviewer = await addProjectMember(project, ["internal_reviewer"]);
    video = await makeVideo(project, {
      createdBy: creator.userId,
      internalReviewerIds: [reviewer.userId],
    });
  });

  /** The whole upload, onto a card, as one person: what the board's queue does. */
  async function upload(as: string, onto: VideoDocument = video) {
    // Asked first, as the route asks it: whether this card takes a version now.
    const target = await resolveUploadTarget({
      project,
      kind: "video",
      videoId: onto._id.toHexString(),
      displayName: "Bản dựng",
      userId: as,
    });

    const session = await createUploadSession({
      projectId: project._id,
      userId: as,
      fileName: "sample-5s.mp4",
      mimeType: "video/mp4",
      byteSize: bytes.length,
      videoId: target.video._id,
      basedOnAssetId: target.basedOn?._id ?? null,
      changeSummary: "Bản dựng",
    });
    const document = await loadSession(session.uploadId, as);
    for (let index = 0; index < document.totalChunks; index += 1) {
      const start = index * document.chunkSize;
      const end = Math.min(start + document.chunkSize, bytes.length);
      await receiveChunk({
        session: await loadSession(session.uploadId, as),
        index,
        body: streamOf(bytes.subarray(start, end)),
        declaredBytes: end - start,
      });
    }
    const asset = await completeUpload(session.uploadId, as);
    return reloadVersion(ObjectId.createFromHexString(asset.id));
  }

  it("puts the version in front of the internal reviewers, as its uploader", async () => {
    const version = await upload(creator.userId);

    expect(version.workflowStatus).toBe("pending_internal_review");
    expect(version.internalSubmittedAt).toBeInstanceOf(Date);
    // Three days, written on the version when the review began (D142).
    expect(version.internalTimeoutHours).toBe(72);

    // Recorded as theirs, not the system's: uploading was the act of sending.
    const activity = await activityLogsCollection();
    const sent = await activity.findOne({
      assetId: version._id,
      action: "version.submitted_internal",
    });
    expect(sent?.actor).toEqual({ type: "user", userId: creator.userId });

    // And the reviewer named on the card is told.
    const notifications = await notificationsCollection();
    expect(
      await notifications.findOne({
        recipientId: reviewer.userId,
        assetId: version._id,
        type: "version.submitted_internal",
      }),
    ).not.toBeNull();
  });

  it("lets a corrected file take the place of one still waiting there", async () => {
    const first = await upload(creator.userId);
    expect(first.workflowStatus).toBe("pending_internal_review");

    const second = await upload(creator.userId);

    expect(second.versionNumber).toBe(first.versionNumber + 1);
    expect(second.workflowStatus).toBe("pending_internal_review");
    // The first is out of the review it was in, not left waiting beside it.
    expect((await reloadVersion(first._id)).workflowStatus).toBe("superseded");
    const assets = await assetsCollection();
    expect(
      await assets.countDocuments({
        videoId: video._id,
        workflowStatus: "pending_internal_review",
      }),
    ).toBe(1);
  });

  it("still refuses one while the client has the version", async () => {
    const first = await upload(creator.userId);
    await performTransition({
      video,
      version: first,
      action: "internal_approve",
      actor: { userId: reviewer.userId, roles: reviewer.roles, isProjectAdmin: false },
    });

    // What the client is reviewing does not change under them.
    await expect(upload(creator.userId)).rejects.toBeInstanceOf(AppError);
  });

  it("leaves a draft when the uploader may no longer send it", async () => {
    // Allowed to upload when they began; a viewer by the time it finished. The
    // policy still has its say, so the version is linked and not submitted —
    // and the upload itself does not fail for it.
    const target = await resolveUploadTarget({
      project,
      kind: "video",
      videoId: video._id.toHexString(),
      displayName: "Bản dựng",
      userId: creator.userId,
    });
    const session = await createUploadSession({
      projectId: project._id,
      userId: creator.userId,
      fileName: "sample-5s.mp4",
      mimeType: "video/mp4",
      byteSize: bytes.length,
      videoId: target.video._id,
    });
    const members = await projectMembersCollection();
    await members.updateOne(
      { projectId: project._id, userId: creator.userId },
      { $set: { roles: ["viewer"] } },
    );

    const document = await loadSession(session.uploadId, creator.userId);
    for (let index = 0; index < document.totalChunks; index += 1) {
      const start = index * document.chunkSize;
      const end = Math.min(start + document.chunkSize, bytes.length);
      await receiveChunk({
        session: await loadSession(session.uploadId, creator.userId),
        index,
        body: streamOf(bytes.subarray(start, end)),
        declaredBytes: end - start,
      });
    }
    const asset = await completeUpload(session.uploadId, creator.userId);

    expect(asset.status).toBe("ready");
    const assets = await assetsCollection();
    const stored = await assets.findOne({ _id: ObjectId.createFromHexString(asset.id) });
    expect((stored as { workflowStatus?: string } | null)?.workflowStatus).toBe("draft");
  });
});
