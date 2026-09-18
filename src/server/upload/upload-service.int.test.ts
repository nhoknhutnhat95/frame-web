import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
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
// JPEG rather than PNG on purpose: ffprobe reports a duration for a JPEG and
// none at all for a PNG, so only the JPEG exercises the guard that keeps a
// photograph off the timeline.
const IMAGE_FIXTURE = path.resolve("src/test/fixtures/sample-image.jpg");
const PNG_FIXTURE = path.resolve("src/test/fixtures/sample-image.png");
const AUDIO_FIXTURE = path.resolve("src/test/fixtures/sample-audio.mp3");
const WAV_FIXTURE = path.resolve("src/test/fixtures/sample-audio.wav");
// The 5-second sample re-encoded as HEVC, which is what an iPhone hands over.
const HEVC_FIXTURE = path.resolve("src/test/fixtures/sample-hevc.mp4");
// MPEG-4 Part 2 in an .mp4: what an older phone or camera wrote.
const MPEG4_FIXTURE = path.resolve("src/test/fixtures/sample-mpeg4.mp4");
// H.264 in QuickTime: the codec is fine, the container is what gets it transcoded.
const MOV_FIXTURE = path.resolve("src/test/fixtures/sample-h264.mov");
// The 5-second sample as AV1 in an MP4, and as VP9 with Opus in a WebM.
const AV1_FIXTURE = path.resolve("src/test/fixtures/sample-av1.mp4");
const VP9_FIXTURE = path.resolve("src/test/fixtures/sample-vp9.webm");

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

describe("upload service", () => {
  let owner: TestOwner;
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
    owner = await makeOwner();
    project = await makeProject(owner.userId);
  });

  async function newSession(byteSize = fixture.length) {
    return createUploadSession({
      projectId: project._id,
      userId: owner.userId,
      fileName: "sample-5s.mp4",
      mimeType: "video/mp4",
      byteSize,
    });
  }

  /** Pushes a whole file through create -> chunks -> complete. */
  async function uploadFile(fileName: string, mimeType: string, bytes: Buffer) {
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
      const current = await loadSession(session.uploadId, owner.userId);
      await receiveChunk({
        session: current,
        index,
        body: streamOf(bytes.subarray(start, end)),
        declaredBytes: end - start,
      });
    }

    return completeUpload(session.uploadId, owner.userId);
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
        projectId: project._id,
        userId: owner.userId,
        fileName: "clip.mkv",
        mimeType: "video/x-matroska",
        byteSize: 1024,
      }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it("sanitises the stored display name", async () => {
    const session = await createUploadSession({
      projectId: project._id,
      userId: owner.userId,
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
    const document = await loadSession(session.uploadId, owner.userId);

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
    const document = await loadSession(session.uploadId, owner.userId);
    const size = expectedChunkBytes(document, 0);

    await receiveChunk({
      session: document,
      index: 0,
      body: streamOf(fixture.subarray(0, size)),
      declaredBytes: size,
    });

    const again = await loadSession(session.uploadId, owner.userId);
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
    const document = await loadSession(session.uploadId, owner.userId);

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
    const document = await loadSession(session.uploadId, owner.userId);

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
    await expect(completeUpload(session.uploadId, owner.userId)).rejects.toBeInstanceOf(AppError);

    // The session must fall back to uploading so the client can resume.
    const status = await getSessionStatus(session.uploadId, owner.userId);
    expect(status.status).toBe("uploading");
  });

  it("assembles, probes and readies a real video", async () => {
    const session = await newSession();
    const document = await loadSession(session.uploadId, owner.userId);

    for (let index = 0; index < document.totalChunks; index += 1) {
      const start = index * document.chunkSize;
      const end = Math.min(start + document.chunkSize, fixture.length);
      const current = await loadSession(session.uploadId, owner.userId);
      await receiveChunk({
        session: current,
        index,
        body: streamOf(fixture.subarray(start, end)),
        declaredBytes: end - start,
      });
    }

    const asset = await completeUpload(session.uploadId, owner.userId);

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

    // What finishing writes for a video is the file and its poster. The frame
    // strip that used to sit beside them is gone (D137), and so are its fields.
    const stored = await (await assetsCollection()).findOne({ _id: new ObjectId(asset.id) });
    expect(stored).not.toHaveProperty("storyboardKey");
    expect(stored).not.toHaveProperty("storyboard");
    expect(asset).not.toHaveProperty("storyboard");
    const directory = path.dirname(storage.resolvePath(stored!.storageKey!));
    expect((await readdir(directory)).sort()).toEqual(["original.mp4", "poster.jpg"]);
  });

  it("readies an image, with no timeline and nothing queued to transcode", async () => {
    const asset = await uploadFile("sample-image.jpg", "image/jpeg", await readFile(IMAGE_FIXTURE));

    expect(asset.status).toBe("ready");
    expect(asset.kind).toBe("image");
    expect(asset.width).toBe(800);
    expect(asset.height).toBe(600);

    // ffprobe reports a still JPEG as a video stream lasting a fraction of a
    // second. Taking that at face value would give a photograph a timeline.
    expect(asset.durationMs).toBeNull();
    expect(asset.fps).toBeNull();
    expect(asset.hasAudio).toBe(false);

    // A picture is its own preview, so there is a poster and nothing more.
    expect(asset.posterUrl).not.toBeNull();
    expect(asset.waveform).toBeNull();

    // And the poster is a file that exists. Recording the key is not the same
    // as writing the bytes: asked to seek to 0 in a single-frame image, ffmpeg
    // writes nothing and still exits 0, which read as success and left every
    // image card pointing at a poster that was never there.
    const assets = await assetsCollection();
    const stored = await assets.findOne({ _id: new ObjectId(asset.id) });
    expect(stored?.posterKey).toBeTruthy();
    expect(await getMediaStorage().exists(stored!.posterKey!)).toBe(true);
    expect((await getMediaStorage().stat(stored!.posterKey!)).byteSize).toBeGreaterThan(0);

    // Nothing to shrink, so nothing sits in a queue claiming to be working.
    expect(asset.renditionStatus).toBe("done");
    expect(asset.renditions).toEqual([]);
  });

  it("readies a PNG as well as a JPEG", async () => {
    const asset = await uploadFile("sample-image.png", "image/png", await readFile(PNG_FIXTURE));
    expect(asset.status).toBe("ready");
    expect(asset.kind).toBe("image");
    expect(asset.width).toBe(800);
    expect(asset.durationMs).toBeNull();
  });

  it("readies an audio file, with a waveform instead of frames", async () => {
    const asset = await uploadFile("sample-audio.mp3", "audio/mpeg", await readFile(AUDIO_FIXTURE));

    expect(asset.status).toBe("ready");
    expect(asset.kind).toBe("audio");
    expect(asset.durationMs).toBeGreaterThan(4_000);
    expect(asset.audioCodec).toBe("mp3");
    expect(asset.hasAudio).toBe(true);

    // No picture: leaving these null is what stops the review screen offering
    // zoom, guides and annotations for something there is nothing to draw on.
    expect(asset.width).toBeNull();
    expect(asset.height).toBeNull();
    expect(asset.videoCodec).toBeNull();
    expect(asset.posterUrl).toBeNull();

    // What audio has on its timeline instead of a picture, and its bytes are
    // really there.
    expect(asset.waveform).not.toBeNull();
    expect(asset.waveform!.width).toBeGreaterThan(0);
    expect(asset.waveform!.url).toBe(`/api/assets/${asset.id}/waveform`);

    const assets = await assetsCollection();
    const stored = await assets.findOne({ _id: new ObjectId(asset.id) });
    expect(stored?.waveformKey).toBeTruthy();
    expect((await getMediaStorage().stat(stored!.waveformKey!)).byteSize).toBeGreaterThan(0);

    expect(asset.renditionStatus).toBe("done");
  });

  it("accepts uncompressed WAV, which a video container could not carry", async () => {
    // PCM is perfectly playable from a WAV and unplayable from an MP4, so the
    // codec check has to know which of the two it is looking at.
    const asset = await uploadFile("sample-audio.wav", "audio/wav", await readFile(WAV_FIXTURE));

    expect(asset.status).toBe("ready");
    expect(asset.kind).toBe("audio");
    expect(asset.audioCodec).toContain("pcm");
    expect(asset.errorCode).toBeNull();
  });

  it("refuses a file whose contents are not what it claimed to be", async () => {
    // Audio bytes offered as a PNG. The declared type passes the format gate;
    // only reading the actual bytes catches it.
    await expect(
      uploadFile("not-really.png", "image/png", await readFile(AUDIO_FIXTURE)),
    ).rejects.toBeInstanceOf(AppError);

    const assets = await assetsCollection();
    const stored = await assets.findOne({ displayName: "not-really.png" });
    expect(stored?.status).toBe("error");
  });

  it("serves a byte range from the assembled file", async () => {
    const session = await newSession();
    const document = await loadSession(session.uploadId, owner.userId);

    for (let index = 0; index < document.totalChunks; index += 1) {
      const start = index * document.chunkSize;
      const end = Math.min(start + document.chunkSize, fixture.length);
      const current = await loadSession(session.uploadId, owner.userId);
      await receiveChunk({
        session: current,
        index,
        body: streamOf(fixture.subarray(start, end)),
        declaredBytes: end - start,
      });
    }

    const asset = await completeUpload(session.uploadId, owner.userId);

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
    const document = await loadSession(session.uploadId, owner.userId);

    for (let index = 0; index < document.totalChunks; index += 1) {
      const start = index * document.chunkSize;
      const end = Math.min(start + document.chunkSize, fixture.length);
      const current = await loadSession(session.uploadId, owner.userId);
      await receiveChunk({
        session: current,
        index,
        body: streamOf(fixture.subarray(start, end)),
        declaredBytes: end - start,
      });
    }

    const first = await completeUpload(session.uploadId, owner.userId);
    const second = await completeUpload(session.uploadId, owner.userId);

    expect(second.id).toBe(first.id);
    expect(second.status).toBe("ready");
  });

  it("cancels an upload and marks the asset deleted", async () => {
    const session = await newSession();
    await cancelUpload(session.uploadId, owner.userId);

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

  /**
   * The codec no browser plays and every iPhone records.
   *
   * Refused outright before the worker existed. Now it is kept, marked as not
   * playable from its original, and queued — with a poster, because ffmpeg
   * reads HEVC without help and the card should not be blank while it waits.
   */
  it("readies an HEVC upload for the worker instead of refusing it", async () => {
    const asset = await uploadFile("sample-hevc.mp4", "video/mp4", await readFile(HEVC_FIXTURE));

    expect(asset.status).toBe("ready");
    expect(asset.videoCodec).toBe("hevc");
    expect(asset.originalPlayable).toBe(false);
    expect(asset.errorCode).toBeNull();

    // Queued although the source is only 360p: below the whole ladder, a
    // playable file would get nothing, but this one needs a copy to play at all.
    expect(asset.renditionStatus).toBe("pending");
    expect(asset.renditions).toEqual([]);

    expect(asset.posterUrl).not.toBeNull();
    const assets = await assetsCollection();
    const stored = await assets.findOne({ _id: new ObjectId(asset.id) });
    expect(await getMediaStorage().exists(stored!.posterKey!)).toBe(true);
  });

  it("readies an MPEG-4 Part 2 upload for the worker as well", async () => {
    const asset = await uploadFile("sample-mpeg4.mp4", "video/mp4", await readFile(MPEG4_FIXTURE));

    expect(asset.status).toBe("ready");
    expect(asset.videoCodec).toBe("mpeg4");
    expect(asset.originalPlayable).toBe(false);
    expect(asset.renditionStatus).toBe("pending");
    expect(asset.height).toBe(180);
  });

  it("readies a QuickTime upload for the worker even though it holds H.264", async () => {
    const asset = await uploadFile(
      "sample-h264.mov",
      "video/quicktime",
      await readFile(MOV_FIXTURE),
    );

    // Every gate on the way: the MIME table, the magic-byte agreement, the
    // probe, and then the container rule rather than the codec verdict.
    expect(asset.status).toBe("ready");
    expect(asset.extension).toBe("mov");
    expect(asset.videoCodec).toBe("h264");
    expect(asset.originalPlayable).toBe(false);
    expect(asset.renditionStatus).toBe("pending");
    expect(asset.posterUrl).not.toBeNull();
  });

  it("readies an AV1 upload for the worker rather than streaming it", async () => {
    // Chrome plays it; an iPhone before the 15 Pro does not, and that is where
    // somebody was reviewing when this changed (D138).
    const asset = await uploadFile("sample-av1.mp4", "video/mp4", await readFile(AV1_FIXTURE));

    expect(asset.status).toBe("ready");
    expect(asset.videoCodec).toBe("av1");
    expect(asset.originalPlayable).toBe(false);
    expect(asset.renditionStatus).toBe("pending");
    expect(asset.posterUrl).not.toBeNull();
  });

  it("readies a VP9 WebM for the worker as well", async () => {
    const asset = await uploadFile("sample-vp9.webm", "video/webm", await readFile(VP9_FIXTURE));

    expect(asset.status).toBe("ready");
    expect(asset.extension).toBe("webm");
    expect(asset.videoCodec).toBe("vp9");
    expect(asset.originalPlayable).toBe(false);
    expect(asset.renditionStatus).toBe("pending");
  });
});
