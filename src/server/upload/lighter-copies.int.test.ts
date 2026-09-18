import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearTestDatabase,
  ensureTestDatabase,
  makeProject,
  makeOwner,
  type TestOwner,
} from "@/test/helpers/db";
import { closeMongoClient } from "@/server/db/mongodb";
import type { ProjectDocument } from "@/server/db/collections";
import {
  completeUpload,
  createUploadSession,
  loadSession,
  receiveChunk,
} from "@/server/upload/upload-service";

/**
 * An upload with `LIGHTER_COPIES=false`.
 *
 * The switch is read through the environment, which is parsed once per process,
 * so it gets a file of its own: set before anything here can read it. What it
 * has to prove is the one line where the upload decides whether to queue — a
 * video that plays is finished on arrival, and one that does not still waits
 * for the worker to make the copy it needs.
 */

vi.hoisted(() => {
  process.env.LIGHTER_COPIES = "false";
});

// 1280 × 720 H.264. With the ladder on, this is queued for its 480p copy.
const FIXTURE_720P = path.resolve("src/test/fixtures/sample-720p.mp4");
// HEVC, which no browser here is trusted to play.
const HEVC_FIXTURE = path.resolve("src/test/fixtures/sample-hevc.mp4");

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

describe("an upload with the lighter copies off", () => {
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

  async function uploadFile(fileName: string, bytes: Buffer) {
    const session = await createUploadSession({
      projectId: project._id,
      userId: owner.userId,
      fileName,
      mimeType: "video/mp4",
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

  it("finishes a video that plays as it is, with nothing queued", async () => {
    const asset = await uploadFile("sample-720p.mp4", await readFile(FIXTURE_720P));

    expect(asset.status).toBe("ready");
    expect(asset.originalPlayable).toBe(true);
    expect(asset.renditionStatus).toBe("done");
    expect(asset.renditions).toEqual([]);
  });

  it("still queues a video no browser plays, for the one copy it needs", async () => {
    const asset = await uploadFile("sample-hevc.mp4", await readFile(HEVC_FIXTURE));

    expect(asset.status).toBe("ready");
    expect(asset.originalPlayable).toBe(false);
    expect(asset.renditionStatus).toBe("pending");
  });
});
