import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ObjectId } from "mongodb";
import {
  clearTestDatabase,
  ensureTestDatabase,
  makeOwner,
  makeProject,
  type TestOwner,
} from "@/test/helpers/db";
import { makeVersion, makeVideo } from "@/test/helpers/workflow";
import { closeMongoClient } from "@/server/db/mongodb";
import {
  uploadSessionsCollection,
  videosCollection,
  type ProjectDocument,
  type UploadSessionStatus,
} from "@/server/db/collections";
import { cancelUpload, createUploadSession } from "@/server/upload/upload-service";
import { UPLOAD_QUIET_LIMIT_MS } from "@/server/upload/upload-state";
import { listVideos } from "@/server/videos/video-service";

/**
 * A card on the board while the upload that makes its first version is still
 * going (D163).
 *
 * The card exists from the moment the upload starts and has no version until
 * it ends. That stretch used to be listed as unplayable — a failure — for as
 * long as the upload went well. It is listed as a wait, from the card's newest
 * upload session, until that session stops.
 */

describe("a card whose first upload is on its way", () => {
  let owner: TestOwner;
  let project: ProjectDocument;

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
  });

  /** A card and its upload, opened as the upload route opens them. */
  async function cardUploading(title = "Phao cứu sinh") {
    const video = await makeVideo(project, { createdBy: owner.userId, title });
    const session = await createUploadSession({
      projectId: project._id,
      userId: owner.userId,
      fileName: "phao-cuu-sinh.mp4",
      mimeType: "video/mp4",
      byteSize: 50_000_000,
      videoId: video._id,
    });
    return { video, uploadId: session.uploadId };
  }

  async function setSession(videoId: ObjectId, fields: Record<string, unknown>) {
    const sessions = await uploadSessionsCollection();
    await sessions.updateMany({ videoId }, { $set: fields });
  }

  async function listed(title = "Phao cứu sinh") {
    const page = await listVideos({ projectId: project._id });
    const card = page.items.find((item) => item.title === title);
    return { uploadState: card?.uploadState, playback: card?.playback };
  }

  it("is a wait, not a failure, while its file is being sent", async () => {
    await cardUploading();

    expect(await listed()).toEqual({ uploadState: "uploading", playback: "preparing" });
  });

  it("has stopped once nothing has arrived for too long", async () => {
    const { video } = await cardUploading();
    await setSession(video._id, {
      status: "uploading",
      updatedAt: new Date(Date.now() - UPLOAD_QUIET_LIMIT_MS - 60_000),
    });

    expect(await listed()).toEqual({ uploadState: "interrupted", playback: "unplayable" });
  });

  it("has stopped once its upload is cancelled", async () => {
    const { uploadId } = await cardUploading();
    await cancelUpload(uploadId, owner.userId);

    expect(await listed()).toEqual({ uploadState: "interrupted", playback: "unplayable" });
  });

  it("is being read once every byte is in", async () => {
    const { video } = await cardUploading();
    await setSession(video._id, { status: "assembling" satisfies UploadSessionStatus });

    expect(await listed()).toEqual({ uploadState: "processing", playback: "preparing" });
  });

  it("goes by its newest upload, not an earlier one that stopped", async () => {
    const { video, uploadId } = await cardUploading();
    await cancelUpload(uploadId, owner.userId);
    await setSession(video._id, { createdAt: new Date(Date.now() - 60_000) });

    // Uploaded again, into the same card.
    await createUploadSession({
      projectId: project._id,
      userId: owner.userId,
      fileName: "phao-cuu-sinh.mp4",
      mimeType: "video/mp4",
      byteSize: 50_000_000,
      videoId: video._id,
    });

    expect(await listed()).toEqual({ uploadState: "uploading", playback: "preparing" });
  });

  it("says nothing of an upload once the card has a version", async () => {
    // A new version on its way does not touch a card that already plays.
    const { video } = await cardUploading();
    await makeVersion(project, video, { uploadedBy: owner.userId });

    expect((await listed()).uploadState).toBeNull();
  });

  it("has nothing coming when its upload is long forgotten", async () => {
    // The session collection keeps a day of uploads; after that there is none.
    await makeVideo(project, { createdBy: owner.userId, title: "Phao cứu sinh" });

    expect(await listed()).toEqual({ uploadState: null, playback: "unplayable" });
  });

  it("says nothing of an upload for a link, which never has one", async () => {
    const video = await makeVideo(project, { createdBy: owner.userId, title: "Tham khảo" });
    const videos = await videosCollection();
    await videos.updateOne({ _id: video._id }, { $set: { link: { url: "https://example.com" } } });

    expect((await listed("Tham khảo")).uploadState).toBeNull();
  });
});
