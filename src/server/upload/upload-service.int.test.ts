import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
import {
  clearTestDatabase,
  ensureTestDatabase,
  makeProject,
  makeWorkspace,
  type TestWorkspace,
} from "@/test/helpers/db";
import { closeMongoClient } from "@/server/db/mongodb";
import { assetsCollection, type ProjectDocument } from "@/server/db/collections";
import {
  cancelUpload,
  completeUpload,
  createUploadSession,
  expectedChunkBytes,
  getSessionStatus,
  loadSession,
  receiveChunk,
} from "@/server/upload/upload-service";
import { getMediaStorage } from "@/server/storage/local-media-storage";
import { parseRangeHeader } from "@/server/http/range";
import { AppError } from "@/lib/errors";

/**
 * Exercises the upload pipeline against real MongoDB and a real filesystem,
 * using the checked-in 5-second fixture.
 */

const FIXTURE = path.resolve("src/test/fixtures/sample-5s.mp4");

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

describe("upload service", () => {
  let workspace: TestWorkspace;
  let project: ProjectDocument;
  let fixture: Buffer;

  beforeAll(async () => {
    await ensureTestDatabase();
    fixture = await readFile(FIXTURE);
  });

  afterAll(async () => {
    await clearTestDatabase();
    await closeMongoClient();
  });

  beforeEach(async () => {
    await clearTestDatabase();
    workspace = await makeWorkspace("owner", "u");
    project = await makeProject(workspace.workspaceId, workspace.userId);
  });

  async function newSession(byteSize = fixture.length) {
    return createUploadSession({
      workspaceId: workspace.workspaceId,
      projectId: project._id,
      userId: workspace.userId,
      fileName: "sample-5s.mp4",
      mimeType: "video/mp4",
      byteSize,
    });
  }

  it("creates a session with the expected chunk plan", async () => {
    const session = await newSession();

    expect(session.totalChunks).toBeGreaterThanOrEqual(1);
    expect(session.receivedChunks).toEqual([]);
    expect(session.status).toBe("created");
    expect(new Date(session.expiresAt).getTime()).toBeGreaterThan(Date.now());

    // The asset placeholder exists immediately, in the uploading state.
    const assets = await assetsCollection();
    const asset = await assets.findOne({ _id: ObjectId.createFromHexString(session.assetId) });
    expect(asset?.status).toBe("uploading");
  });

  it("rejects a file that is too large", async () => {
    await expect(newSession(10 * 1024 ** 4)).rejects.toBeInstanceOf(AppError);
  });

  it("rejects an unsupported MIME type", async () => {
    await expect(
      createUploadSession({
        workspaceId: workspace.workspaceId,
        projectId: project._id,
        userId: workspace.userId,
        fileName: "clip.mkv",
        mimeType: "video/x-matroska",
        byteSize: 1024,
      }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it("sanitises the stored display name", async () => {
    const session = await createUploadSession({
      workspaceId: workspace.workspaceId,
      projectId: project._id,
      userId: workspace.userId,
      fileName: "../../etc/pass<>wd.mp4",
      mimeType: "video/mp4",
      byteSize: 1024,
    });

    const assets = await assetsCollection();
    const asset = await assets.findOne({ _id: ObjectId.createFromHexString(session.assetId) });
    expect(asset?.displayName).toBe("pass__wd.mp4");
    expect(asset?.displayName).not.toContain("..");
  });

  it("accepts a chunk and records progress", async () => {
    const session = await newSession();
    const document = await loadSession(session.uploadId, workspace.userId);

    const status = await receiveChunk({
      session: document,
      index: 0,
      body: streamOf(fixture.subarray(0, expectedChunkBytes(document, 0))),
      declaredBytes: expectedChunkBytes(document, 0),
    });

    expect(status.receivedChunks).toContain(0);
    expect(status.receivedBytes).toBe(expectedChunkBytes(document, 0));
  });

  it("is idempotent when the same chunk is uploaded twice", async () => {
    const session = await newSession();
    const document = await loadSession(session.uploadId, workspace.userId);
    const size = expectedChunkBytes(document, 0);

    await receiveChunk({
      session: document,
      index: 0,
      body: streamOf(fixture.subarray(0, size)),
      declaredBytes: size,
    });

    const again = await loadSession(session.uploadId, workspace.userId);
    const status = await receiveChunk({
      session: again,
      index: 0,
      body: streamOf(fixture.subarray(0, size)),
      declaredBytes: size,
    });

    // A retry must not double-count the chunk or its bytes.
    expect(status.receivedChunks).toEqual([0]);
    expect(status.receivedBytes).toBe(size);
  });

  it("rejects a chunk whose declared size is wrong", async () => {
    const session = await newSession();
    const document = await loadSession(session.uploadId, workspace.userId);

    await expect(
      receiveChunk({
        session: document,
        index: 0,
        body: streamOf(fixture.subarray(0, 10)),
        declaredBytes: 10,
      }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it("rejects a chunk index outside the plan", async () => {
    const session = await newSession();
    const document = await loadSession(session.uploadId, workspace.userId);

    await expect(
      receiveChunk({
        session: document,
        index: document.totalChunks + 5,
        body: streamOf(new Uint8Array([1, 2, 3])),
        declaredBytes: 3,
      }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it("refuses to complete while chunks are missing", async () => {
    const session = await newSession();
    await expect(completeUpload(session.uploadId, workspace.userId)).rejects.toBeInstanceOf(
      AppError,
    );

    // The session must fall back to uploading so the client can resume.
    const status = await getSessionStatus(session.uploadId, workspace.userId);
    expect(status.status).toBe("uploading");
  });

  it("assembles, probes and readies a real video", async () => {
    const session = await newSession();
    const document = await loadSession(session.uploadId, workspace.userId);

    for (let index = 0; index < document.totalChunks; index += 1) {
      const start = index * document.chunkSize;
      const end = Math.min(start + document.chunkSize, fixture.length);
      const current = await loadSession(session.uploadId, workspace.userId);
      await receiveChunk({
        session: current,
        index,
        body: streamOf(fixture.subarray(start, end)),
        declaredBytes: end - start,
      });
    }

    const asset = await completeUpload(session.uploadId, workspace.userId);

    expect(asset.status).toBe("ready");
    expect(asset.byteSize).toBe(fixture.length);
    expect(asset.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(asset.width).toBe(640);
    expect(asset.height).toBe(360);
    expect(asset.durationMs).toBeGreaterThan(4_000);
    expect(asset.durationMs).toBeLessThan(6_000);
    expect(asset.videoCodec).toBe("h264");
    expect(asset.hasAudio).toBe(true);
    expect(asset.streamUrl).toBe(`/api/assets/${asset.id}/stream`);

    // The temporary chunk directory is cleaned up on success.
    const storage = getMediaStorage();
    expect(await storage.listChunks(session.uploadId)).toHaveLength(0);
  });

  it("serves a byte range from the assembled file", async () => {
    const session = await newSession();
    const document = await loadSession(session.uploadId, workspace.userId);

    for (let index = 0; index < document.totalChunks; index += 1) {
      const start = index * document.chunkSize;
      const end = Math.min(start + document.chunkSize, fixture.length);
      const current = await loadSession(session.uploadId, workspace.userId);
      await receiveChunk({
        session: current,
        index,
        body: streamOf(fixture.subarray(start, end)),
        declaredBytes: end - start,
      });
    }

    const asset = await completeUpload(session.uploadId, workspace.userId);

    const assets = await assetsCollection();
    const document2 = await assets.findOne({ _id: ObjectId.createFromHexString(asset.id) });
    const storageKey = document2?.storageKey;
    expect(storageKey).toBeTruthy();

    const storage = getMediaStorage();
    const stat = await storage.stat(storageKey!);
    expect(stat.byteSize).toBe(fixture.length);

    const parsed = parseRangeHeader("bytes=0-99", stat.byteSize);
    expect(parsed.kind).toBe("satisfiable");
    if (parsed.kind !== "satisfiable") return;

    const chunks: Buffer[] = [];
    for await (const piece of storage.createReadStream(storageKey!, parsed.range)) {
      chunks.push(piece as Buffer);
    }
    const served = Buffer.concat(chunks);

    expect(served).toHaveLength(100);
    expect(served.equals(fixture.subarray(0, 100))).toBe(true);
  });

  it("is idempotent when complete is called twice", async () => {
    const session = await newSession();
    const document = await loadSession(session.uploadId, workspace.userId);

    for (let index = 0; index < document.totalChunks; index += 1) {
      const start = index * document.chunkSize;
      const end = Math.min(start + document.chunkSize, fixture.length);
      const current = await loadSession(session.uploadId, workspace.userId);
      await receiveChunk({
        session: current,
        index,
        body: streamOf(fixture.subarray(start, end)),
        declaredBytes: end - start,
      });
    }

    const first = await completeUpload(session.uploadId, workspace.userId);
    const second = await completeUpload(session.uploadId, workspace.userId);

    expect(second.id).toBe(first.id);
    expect(second.status).toBe("ready");
  });

  it("cancels an upload and marks the asset deleted", async () => {
    const session = await newSession();
    await cancelUpload(session.uploadId, workspace.userId);

    const assets = await assetsCollection();
    const asset = await assets.findOne({ _id: ObjectId.createFromHexString(session.assetId) });
    expect(asset?.status).toBe("deleted");

    expect(await getMediaStorage().listChunks(session.uploadId)).toHaveLength(0);
  });

  it("hides another user's upload session behind a 404", async () => {
    const session = await newSession();
    const stranger = new ObjectId().toHexString();

    await expect(loadSession(session.uploadId, stranger)).rejects.toMatchObject({ status: 404 });
  });
});
