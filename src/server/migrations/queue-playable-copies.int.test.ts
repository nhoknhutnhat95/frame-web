import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  clearTestDatabase,
  ensureTestDatabase,
  makeAsset,
  makeOwner,
  makeProject,
  type TestOwner,
} from "@/test/helpers/db";
import {
  assetsCollection,
  type AssetDocument,
  type ProjectDocument,
} from "@/server/db/collections";
import { closeMongoClient, getDb } from "@/server/db/mongodb";
import { queuePlayableCopies } from "@/server/migrations/queue-playable-copies";
import { getMediaStorage } from "@/server/storage/local-media-storage";
import { originalKey } from "@/server/storage/paths";

/**
 * Queueing copies for the versions streamed as uploaded before D138.
 *
 * These are somebody's footage, playing for most reviewers and not for the one
 * on an older iPhone. The backfill must choose exactly the rows an upload would
 * copy today, keep what they already have, leave alone a row a worker is
 * encoding and a row with no file behind it, and find nothing on a second run.
 */

const AV1_FIXTURE = path.resolve("src/test/fixtures/sample-av1.mp4");

describe("queueing playable copies for old versions", () => {
  let owner: TestOwner;
  let project: ProjectDocument;
  let fixture: Buffer;

  beforeAll(async () => {
    await ensureTestDatabase();
    fixture = await readFile(AV1_FIXTURE);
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

  /** A row the old upload path left streaming, with or without its file. */
  async function streamedUpload(overrides: Partial<AssetDocument> = {}, withFile = true) {
    const extension = overrides.safeExtension ?? "mp4";
    const asset = await makeAsset(project, owner.userId, {
      videoCodec: "av1",
      width: 640,
      height: 360,
      durationMs: 5_000,
      originalPlayable: true,
      renditionStatus: "done",
      renditions: [],
      ...overrides,
    });
    const key = originalKey(project._id.toHexString(), asset._id.toHexString(), extension);
    if (withFile) await getMediaStorage().writeFile(key, fixture);
    const assets = await assetsCollection();
    await assets.updateOne({ _id: asset._id }, { $set: { storageKey: key } });
    return asset._id;
  }

  const reload = async (id: AssetDocument["_id"]) =>
    (await assetsCollection()).findOne({ _id: id });

  it("stops streaming an AV1 original and queues the worker", async () => {
    const id = await streamedUpload();

    const report = await queuePlayableCopies(await getDb());

    expect(report).toMatchObject({ found: 1, queued: 1, skipped: 0 });
    expect(report.outcomes[0]).toMatchObject({ outcome: "queued", source: "av1 in .mp4" });
    const after = await reload(id);
    expect(after?.originalPlayable).toBe(false);
    expect(after?.renditionStatus).toBe("pending");
    expect(after?.renditionQueuedAt).toBeInstanceOf(Date);
    expect(after?.renditionClaimedAt).toBeNull();
  });

  it("chooses the rows an upload would copy today, and only those", async () => {
    const vp9 = await streamedUpload({ videoCodec: "vp9", safeExtension: "webm" });
    const vp8 = await streamedUpload({ videoCodec: "vp8", safeExtension: "webm" });
    // The container's say as well as the codec's: H.264 is fine, the WebM is not.
    const h264InWebm = await streamedUpload({ videoCodec: "h264", safeExtension: "webm" });
    const h264 = await streamedUpload({ videoCodec: "h264" });
    const image = await streamedUpload({ kind: "image", videoCodec: "mjpeg" });

    const report = await queuePlayableCopies(await getDb());

    expect(report).toMatchObject({ found: 3, queued: 3 });
    expect((await reload(vp9))?.originalPlayable).toBe(false);
    expect((await reload(vp8))?.originalPlayable).toBe(false);
    expect((await reload(h264InWebm))?.originalPlayable).toBe(false);
    // H.264 in an MP4 still plays as it is, and a picture has no copies at all.
    expect((await reload(h264))?.originalPlayable).toBe(true);
    expect((await reload(image))?.originalPlayable).toBe(true);
  });

  it("keeps the copies a version already has, to play from meanwhile", async () => {
    const copies = [
      { height: 240, width: 426, byteSize: 1, storageKey: "projects/x/assets/y/rendition-240.mp4" },
    ];
    const id = await streamedUpload({ renditions: copies });

    await queuePlayableCopies(await getDb());

    expect((await reload(id))?.renditions).toEqual(copies);
  });

  it("finds nothing on a second run", async () => {
    await streamedUpload();
    await queuePlayableCopies(await getDb());

    expect(await queuePlayableCopies(await getDb())).toMatchObject({ found: 0, queued: 0 });
  });

  it("leaves a version a worker is encoding right now for the next run", async () => {
    const id = await streamedUpload({ renditionStatus: "running", renditionClaimedAt: new Date() });

    const report = await queuePlayableCopies(await getDb());

    expect(report).toMatchObject({ found: 1, queued: 0, skipped: 1 });
    expect(report.outcomes[0].outcome).toBe("busy");
    expect((await reload(id))?.originalPlayable).toBe(true);
  });

  it("leaves a row with no file behind it as it is, and says so", async () => {
    const id = await streamedUpload({}, false);

    const report = await queuePlayableCopies(await getDb());

    expect(report.outcomes[0].outcome).toBe("missing-file");
    expect((await reload(id))?.originalPlayable).toBe(true);
  });

  it("honours a limit, and reports what it did not reach", async () => {
    await streamedUpload();
    await streamedUpload();
    await streamedUpload();

    const report = await queuePlayableCopies(await getDb(), { limit: 2 });

    expect(report).toMatchObject({ found: 3, queued: 2 });
  });
});
