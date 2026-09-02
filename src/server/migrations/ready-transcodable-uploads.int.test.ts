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
import { ERROR_CODES } from "@/lib/errors";
import {
  assetsCollection,
  type AssetDocument,
  type ProjectDocument,
} from "@/server/db/collections";
import { closeMongoClient, getDb } from "@/server/db/mongodb";
import { readyTranscodableUploads } from "@/server/migrations/ready-transcodable-uploads";
import { getMediaStorage } from "@/server/storage/local-media-storage";
import { originalKey } from "@/server/storage/paths";

/**
 * Rescuing the uploads refused before HEVC was accepted.
 *
 * The rows this touches are somebody's real footage, refused for a reason that
 * is no longer a reason. The shape of the rescue matters as much as the rescue:
 * it must flip only those rows, make the poster the refusal skipped, leave a
 * row with no file behind it alone, and find nothing on a second run.
 */

const HEVC_FIXTURE = path.resolve("src/test/fixtures/sample-hevc.mp4");

describe("readying refused HEVC uploads", () => {
  let owner: TestOwner;
  let project: ProjectDocument;
  let fixture: Buffer;

  beforeAll(async () => {
    await ensureTestDatabase();
    fixture = await readFile(HEVC_FIXTURE);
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

  /** A row the old upload path left behind, with or without its file. */
  async function refusedUpload(overrides: Partial<AssetDocument> = {}, withFile = true) {
    const asset = await makeAsset(project, owner.userId, {
      status: "error",
      errorCode: ERROR_CODES.UNSUPPORTED_CODEC,
      errorMessage: "Codec hình hevc không được hỗ trợ.",
      videoCodec: "hevc",
      width: 640,
      height: 360,
      durationMs: 5_000,
      ...overrides,
    });
    const key = originalKey(project._id.toHexString(), asset._id.toHexString(), "mp4");
    if (withFile) await getMediaStorage().writeFile(key, fixture);
    const assets = await assetsCollection();
    await assets.updateOne({ _id: asset._id }, { $set: { storageKey: key } });
    return asset._id;
  }

  const reload = async (id: AssetDocument["_id"]) =>
    (await assetsCollection()).findOne({ _id: id });

  it("flips the verdict, makes the poster, and queues the worker", async () => {
    const id = await refusedUpload();

    const report = await readyTranscodableUploads(await getDb());

    expect(report).toMatchObject({ found: 1, readied: 1, skipped: 0 });
    const after = await reload(id);
    expect(after?.status).toBe("ready");
    expect(after?.errorCode).toBeNull();
    expect(after?.errorMessage).toBeNull();
    expect(after?.originalPlayable).toBe(false);
    expect(after?.renditionStatus).toBe("pending");
    expect(after?.renditions).toEqual([]);

    // The poster the error path never made, and its bytes are really there.
    expect(after?.posterKey).toBeTruthy();
    expect(await getMediaStorage().exists(after!.posterKey!)).toBe(true);
  });

  it("finds nothing on a second run", async () => {
    await refusedUpload();
    await readyTranscodableUploads(await getDb());

    expect(await readyTranscodableUploads(await getDb())).toMatchObject({
      found: 0,
      readied: 0,
      skipped: 0,
    });
  });

  it("leaves a row with no file behind it refused", async () => {
    // Readying it would only move the failure from the card to the player.
    const id = await refusedUpload({}, false);

    const report = await readyTranscodableUploads(await getDb());

    expect(report).toMatchObject({ found: 1, readied: 0, skipped: 1 });
    // Named as such, so the script can say why rather than just that.
    expect(report.outcomes).toEqual([expect.objectContaining({ outcome: "missing-file" })]);
    expect((await reload(id))?.status).toBe("error");
  });

  it("does not touch a refusal for a codec nothing can decode", async () => {
    const id = await refusedUpload({ videoCodec: "wmv3" });

    expect(await readyTranscodableUploads(await getDb())).toMatchObject({
      found: 0,
      readied: 0,
      skipped: 0,
    });
    expect((await reload(id))?.status).toBe("error");
  });

  it("honours a limit, and reports what it did not reach", async () => {
    await refusedUpload();
    await refusedUpload();

    const report = await readyTranscodableUploads(await getDb(), { limit: 1 });

    expect(report).toMatchObject({ found: 2, readied: 1, skipped: 0 });
  });
});
