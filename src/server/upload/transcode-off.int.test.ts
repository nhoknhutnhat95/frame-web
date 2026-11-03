import { readFile } from "node:fs/promises";
import path from "node:path";
import { ObjectId } from "mongodb";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearTestDatabase,
  ensureTestDatabase,
  makeProject,
  makeOwner,
  type TestOwner,
} from "@/test/helpers/db";
import { closeMongoClient } from "@/server/db/mongodb";
import { assetsCollection, type ProjectDocument } from "@/server/db/collections";
import {
  completeUpload,
  createUploadSession,
  loadSession,
  receiveChunk,
} from "@/server/upload/upload-service";
import { resolveStreamSource } from "@/server/video/pick-rendition";
import { runTranscodePass, WORKER_ID } from "@/server/workers/transcode-worker";
import { listWorkerStatus } from "@/server/workers/worker-status";
import { renditionRules } from "@/server/video/renditions";

/**
 * An installation with `TRANSCODE=false` (D162).
 *
 * The switch is read through the environment, which is parsed once per
 * process, so it gets a file of its own: set before anything here can read it.
 * What it has to prove is that every process reading it — the upload, the
 * worker, the admin page — takes it to mean that nothing is made, and that a
 * video no browser is trusted with is streamed as it was uploaded rather than
 * waiting for a copy.
 */

vi.hoisted(() => {
  process.env.TRANSCODE = "false";
});

// 1280 × 720 H.264 in an MP4: with transcoding on, queued for its 480p copy.
const FIXTURE_720P = path.resolve("src/test/fixtures/sample-720p.mp4");
// HEVC, which no browser here is trusted to play.
const HEVC_FIXTURE = path.resolve("src/test/fixtures/sample-hevc.mp4");
// H.264 in a QuickTime file, which is copied whatever it holds.
const MOV_FIXTURE = path.resolve("src/test/fixtures/sample-h264.mov");

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

describe("an installation with transcoding off", () => {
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

  async function uploadFile(fixture: string, fileName: string, mimeType: string) {
    const bytes = await readFile(fixture);
    const session = await createUploadSession({
      projectId: project._id,
      userId: owner.userId,
      fileName,
      mimeType,
      byteSize: bytes.length,
    });

    const document = await loadSession(session.uploadId, owner.userId);
    for (let index = 0; index < document.totalChunks; index += 1) {
      const start = index * document.chunkSize;
      const end = Math.min(start + document.chunkSize, bytes.length);
      await receiveChunk({
        session: await loadSession(session.uploadId, owner.userId),
        index,
        body: streamOf(bytes.subarray(start, end)),
        declaredBytes: end - start,
      });
    }

    return completeUpload(session.uploadId, owner.userId);
  }

  const stored = async (id: string) =>
    (await assetsCollection()).findOne({ _id: ObjectId.createFromHexString(id) });

  it("finishes a video that plays everywhere on arrival, with nothing queued", async () => {
    const asset = await uploadFile(FIXTURE_720P, "sample-720p.mp4", "video/mp4");

    expect(asset.status).toBe("ready");
    expect(asset.originalPlayable).toBe(true);
    expect(asset.renditionStatus).toBe("done");
    expect(asset.renditions).toEqual([]);
  });

  it("streams HEVC as it was uploaded, rather than waiting for a copy", async () => {
    const asset = await uploadFile(HEVC_FIXTURE, "sample-hevc.mp4", "video/mp4");

    expect(asset.status).toBe("ready");
    expect(asset.originalPlayable).toBe(true);
    expect(asset.renditionStatus).toBe("done");

    // What both stream routes serve: the original itself.
    const document = await stored(asset.id);
    expect(resolveStreamSource(document!, null)).toEqual({
      storageKey: document!.storageKey,
      contentType: "video/mp4",
    });
  });

  it("streams a QuickTime file as it was uploaded too", async () => {
    const asset = await uploadFile(MOV_FIXTURE, "sample-h264.mov", "video/quicktime");

    expect(asset.status).toBe("ready");
    expect(asset.originalPlayable).toBe(true);
    expect(asset.renditionStatus).toBe("done");
  });

  it("has the worker make nothing of what was queued before the switch", async () => {
    // As it was left by an upload made while transcoding was on: waiting for
    // the copy it needs. The source is real, so an encode would succeed —
    // nothing made is the proof that none ran.
    const asset = await uploadFile(HEVC_FIXTURE, "sample-hevc.mp4", "video/mp4");
    const assets = await assetsCollection();
    await assets.updateOne(
      { _id: ObjectId.createFromHexString(asset.id) },
      { $set: { originalPlayable: false, renditionStatus: "pending" } },
    );

    const result = await runTranscodePass();

    expect(result).toMatchObject({ claimed: 1, skipped: 1, encoded: 0, failed: 0 });
    const after = await stored(asset.id);
    expect(after?.renditionStatus).toBe("done");
    expect(after?.originalPlayable).toBe(true);
    expect(after?.renditions).toEqual([]);
  });

  it("tells the admin page the worker is off, and what it does instead", async () => {
    await runTranscodePass();

    const worker = (await listWorkerStatus()).find((entry) => entry.id === WORKER_ID);
    expect(worker?.description).toContain("Transcode đang tắt");
    expect(worker?.rules.server).toEqual(renditionRules(true, false));
    // The worker read the same switch, so nothing is flagged.
    expect(worker?.rules.matches).toBe(true);
  });
});
