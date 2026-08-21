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
import { runTranscodePass } from "@/server/workers/transcode-worker";

/**
 * The queue behind the encoder.
 *
 * The encoding itself is ffmpeg's problem; what this has to get right is
 * everything around it. Two workers must never take the same file, a worker
 * that dies holding one must not strand it forever, and a file that cannot be
 * encoded must not stop the queue behind it — an encode is a convenience, and
 * the original is always there to play.
 */

describe("the transcode queue", () => {
  let workspace: TestWorkspace;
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
    workspace = await makeWorkspace();
    project = await makeProject(workspace.workspaceId, workspace.userId);
  });

  /** An asset row shaped like one a finished upload leaves behind. */
  async function makeQueued(overrides: Record<string, unknown> = {}) {
    const assets = await assetsCollection();
    const id = new ObjectId();
    await assets.insertOne({
      _id: id,
      workspaceId: project.workspaceId,
      projectId: project._id,
      uploadedBy: workspace.userId,
      displayName: "clip.mp4",
      originalName: "clip.mp4",
      safeExtension: "mp4",
      mimeType: "video/mp4",
      byteSize: 1024,
      sha256: null,
      storageKey: "does/not/exist/original.mp4",
      posterKey: null,
      status: "ready",
      errorCode: null,
      errorMessage: null,
      durationMs: 5000,
      width: 1920,
      height: 1080,
      fps: 30,
      isVariableFrameRate: false,
      videoCodec: "h264",
      audioCodec: "aac",
      hasAudio: true,
      renditionStatus: "pending",
      renditions: [],
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test fixture
      ...(overrides as any),
    } as never);
    return id;
  }

  const reload = async (id: ObjectId) => (await assetsCollection()).findOne({ _id: id });

  it("does nothing when the queue is empty", async () => {
    expect(await runTranscodePass()).toEqual({ claimed: 0, encoded: 0, failed: 0, skipped: 0 });
  });

  it("finishes a source too small to shrink without running ffmpeg", async () => {
    // The 240p masters in the demo project: there is nothing below them worth
    // making, and claiming them repeatedly would spin forever.
    const id = await makeQueued({ height: 240, width: 426 });

    const result = await runTranscodePass();

    expect(result).toMatchObject({ claimed: 1, skipped: 1, encoded: 0 });
    const after = await reload(id);
    expect(after?.renditionStatus).toBe("done");
    expect(after?.renditions).toEqual([]);
  });

  it("records a failure on the asset rather than throwing", async () => {
    // The source file is not there, which is what a half-cleaned storage or a
    // restored database looks like.
    const id = await makeQueued();

    const result = await runTranscodePass();

    expect(result).toMatchObject({ claimed: 1, failed: 1 });
    expect((await reload(id))?.renditionStatus).toBe("error");
  });

  it("does not pick a failed asset up again", async () => {
    await makeQueued();
    await runTranscodePass();

    // Retrying forever would burn a core on a file that cannot be encoded.
    expect(await runTranscodePass()).toMatchObject({ claimed: 0 });
  });

  it("releases the claim so a later run is not blocked by it", async () => {
    const id = await makeQueued({ height: 240 });
    await runTranscodePass();
    expect((await reload(id))?.renditionClaimedAt).toBeNull();
  });

  it("never hands the same asset to two workers", async () => {
    await makeQueued({ height: 240 });

    // Both passes race for one row; exactly one may claim it.
    const [first, second] = await Promise.all([runTranscodePass(), runTranscodePass()]);

    expect(first.claimed + second.claimed).toBe(1);
  });

  it("takes back a claim from a worker that died holding it", async () => {
    const id = await makeQueued({
      height: 240,
      renditionStatus: "running",
      renditionClaimedAt: new Date(Date.now() - 2 * 60 * 60_000),
    });

    expect(await runTranscodePass()).toMatchObject({ claimed: 1 });
    expect((await reload(id))?.renditionStatus).toBe("done");
  });

  it("leaves a claim alone while it is still fresh", async () => {
    await makeQueued({
      height: 240,
      renditionStatus: "running",
      renditionClaimedAt: new Date(),
    });

    // Another worker is encoding it right now; stealing it would produce two
    // ffmpeg processes writing the same output files.
    expect(await runTranscodePass()).toMatchObject({ claimed: 0 });
  });

  it("ignores a version that is not ready to be read yet", async () => {
    await makeQueued({ status: "processing" });
    expect(await runTranscodePass()).toMatchObject({ claimed: 0 });
  });

  it("works through several in one pass when asked", async () => {
    await makeQueued({ height: 240 });
    await makeQueued({ height: 240 });
    await makeQueued({ height: 240 });

    expect(await runTranscodePass(3)).toMatchObject({ claimed: 3, skipped: 3 });
  });
});
