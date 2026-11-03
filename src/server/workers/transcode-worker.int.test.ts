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
import {
  assetsCollection,
  workerHeartbeatsCollection,
  type ProjectDocument,
} from "@/server/db/collections";
import { keepEncodeAlive, runTranscodePass, WORKER_ID } from "@/server/workers/transcode-worker";
import { renditionRules } from "@/server/video/renditions";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { getMediaStorage } from "@/server/storage/local-media-storage";
import { originalKey } from "@/server/storage/paths";

const HEVC_FIXTURE = path.resolve("src/test/fixtures/sample-hevc.mp4");
const MPEG4_FIXTURE = path.resolve("src/test/fixtures/sample-mpeg4.mp4");
const MOV_FIXTURE = path.resolve("src/test/fixtures/sample-h264.mov");
// 1280 × 720 H.264: tall enough that the ladder makes a copy below it.
const FIXTURE_720P = path.resolve("src/test/fixtures/sample-720p.mp4");
// The 5-second sample as AV1 in an MP4, and as VP9 with Opus in a WebM.
const AV1_FIXTURE = path.resolve("src/test/fixtures/sample-av1.mp4");
const VP9_FIXTURE = path.resolve("src/test/fixtures/sample-vp9.webm");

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

  /** An asset row shaped like one a finished upload leaves behind. */
  async function makeQueued(overrides: Record<string, unknown> = {}) {
    const assets = await assetsCollection();
    const id = new ObjectId();
    await assets.insertOne({
      _id: id,
      projectId: project._id,
      uploadedBy: owner.userId,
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

  /**
   * The case the queue now exists for as much as for shrinking.
   *
   * A 360p HEVC clip sits below every step of the ladder. Playable, it would be
   * finished with nothing made — and that is still right for H.264. Unplayable,
   * that same answer leaves a version nothing can show, so the plan reaches its
   * own height and ffmpeg is actually run. A real encode, not a stub: this is
   * the one place the whole HEVC path is proven end to end.
   */
  it("encodes a copy at its own height for a master no browser plays", async () => {
    const id = new ObjectId();
    const key = originalKey(project._id.toHexString(), id.toHexString(), "mp4");
    await getMediaStorage().writeFile(key, await readFile(HEVC_FIXTURE));
    await makeQueued({
      _id: id,
      height: 360,
      width: 640,
      videoCodec: "hevc",
      originalPlayable: false,
      storageKey: key,
    });

    const result = await runTranscodePass();

    expect(result).toMatchObject({ claimed: 1, encoded: 1, skipped: 0, failed: 0 });
    const after = await reload(id);
    expect(after?.renditionStatus).toBe("done");
    expect(after?.renditions?.map((rendition) => rendition.height)).toEqual([360]);
    expect(await getMediaStorage().exists(after!.renditions![0].storageKey)).toBe(true);
  }, 120_000);

  it("still makes nothing for a playable source below the ladder", async () => {
    // The same height, the same absence of a plan, the opposite outcome — and
    // the right one, since the original plays.
    const id = await makeQueued({ height: 360, width: 640, originalPlayable: true });
    expect(await runTranscodePass()).toMatchObject({ claimed: 1, skipped: 1 });
    expect((await reload(id))?.renditions).toEqual([]);
  });

  it("encodes a copy of an MPEG-4 Part 2 master the same way", async () => {
    // The other codec that reaches the queue through an .mp4 today. 180p, so
    // the plan is once again the source's own height and nothing else.
    const id = new ObjectId();
    const key = originalKey(project._id.toHexString(), id.toHexString(), "mp4");
    await getMediaStorage().writeFile(key, await readFile(MPEG4_FIXTURE));
    await makeQueued({
      _id: id,
      height: 180,
      width: 320,
      videoCodec: "mpeg4",
      originalPlayable: false,
      storageKey: key,
    });

    expect(await runTranscodePass()).toMatchObject({ claimed: 1, encoded: 1, failed: 0 });
    const after = await reload(id);
    expect(after?.renditions?.map((rendition) => rendition.height)).toEqual([180]);
  }, 120_000);

  /** A real master on disk, queued the way an upload of it would be (D138). */
  async function queueFixture(
    fixture: string,
    extension: "mp4" | "webm",
    fields: Record<string, unknown>,
  ) {
    const id = new ObjectId();
    const key = originalKey(project._id.toHexString(), id.toHexString(), extension);
    await getMediaStorage().writeFile(key, await readFile(fixture));
    await makeQueued({
      _id: id,
      height: 360,
      width: 640,
      safeExtension: extension,
      originalPlayable: false,
      storageKey: key,
      ...fields,
    });
    return id;
  }

  it("encodes an AV1 master into the MP4 that will play", async () => {
    // Chrome plays the master; an iPhone before the 15 Pro does not, so it is
    // copied like HEVC. This is ffmpeg actually decoding AV1 on this machine.
    const id = await queueFixture(AV1_FIXTURE, "mp4", { videoCodec: "av1" });

    expect(await runTranscodePass()).toMatchObject({ claimed: 1, encoded: 1, failed: 0 });
    expect((await reload(id))?.renditions?.map((rendition) => rendition.height)).toEqual([360]);
  }, 120_000);

  it("encodes a VP9 WebM master the same way", async () => {
    const id = await queueFixture(VP9_FIXTURE, "webm", {
      videoCodec: "vp9",
      audioCodec: "opus",
      mimeType: "video/webm",
    });

    expect(await runTranscodePass()).toMatchObject({ claimed: 1, encoded: 1, failed: 0 });
    expect((await reload(id))?.renditions?.map((rendition) => rendition.height)).toEqual([360]);
  }, 120_000);

  it("gives ffmpeg as long as the video's own length allows", async () => {
    // Asked for no time at all, the encode is stopped and the copy called
    // failed — which is only possible if the worker passes on what it is told,
    // and it is told the length of this video.
    const id = await queueFixture(HEVC_FIXTURE, "mp4", { videoCodec: "hevc", durationMs: 5000 });
    const asked: Array<number | null> = [];

    const result = await runTranscodePass(1, {
      timeoutFor: (durationMs) => {
        asked.push(durationMs);
        return 1;
      },
    });

    expect(asked).toEqual([5000]);
    expect(result).toMatchObject({ claimed: 1, encoded: 0, failed: 1 });
    expect((await reload(id))?.renditionStatus).toBe("error");
  }, 120_000);

  it("renews its claim while ffmpeg runs, not only when it takes the asset", async () => {
    // A long AV1 copy outlasts the stale window; without renewal a second
    // worker would take it back mid-encode and write over the same files.
    const id = await queueFixture(HEVC_FIXTURE, "mp4", { videoCodec: "hevc" });
    const claims = new Set<number>();
    let finished = false;

    const pass = runTranscodePass(1, { keepAliveMs: 25 }).finally(() => {
      finished = true;
    });
    while (!finished) {
      const row = await reload(id);
      if (row?.renditionStatus === "running" && row.renditionClaimedAt) {
        claims.add(row.renditionClaimedAt.getTime());
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    expect(await pass).toMatchObject({ encoded: 1 });
    expect(claims.size).toBeGreaterThan(1);
    // Released when done, not left renewed.
    expect((await reload(id))?.renditionClaimedAt).toBeNull();
  }, 120_000);

  it("stops renewing when told to, and never revives a released claim", async () => {
    const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const then = new Date(Date.now() - 10 * 60_000);
    const running = await makeQueued({ renditionStatus: "running", renditionClaimedAt: then });
    const released = await makeQueued({ renditionStatus: "done", renditionClaimedAt: null });
    let beats = 0;

    const stopRunning = keepEncodeAlive(
      running,
      async () => {
        beats += 1;
      },
      20,
    );
    const stopReleased = keepEncodeAlive(released, async () => undefined, 20);
    await pause(200);
    stopRunning();
    stopReleased();

    expect((await reload(running))?.renditionClaimedAt!.getTime()).toBeGreaterThan(then.getTime());
    expect(beats).toBeGreaterThan(0);
    expect((await reload(released))?.renditionClaimedAt).toBeNull();

    // A tick already under way may still land; after that, nothing moves.
    await pause(100);
    const settled = (await reload(running))?.renditionClaimedAt?.getTime();
    await pause(200);
    expect((await reload(running))?.renditionClaimedAt?.getTime()).toBe(settled);
  });

  it("encodes from a QuickTime master into the MP4 that will play", async () => {
    const id = new ObjectId();
    const key = originalKey(project._id.toHexString(), id.toHexString(), "mov");
    await getMediaStorage().writeFile(key, await readFile(MOV_FIXTURE));
    await makeQueued({
      _id: id,
      height: 360,
      width: 640,
      safeExtension: "mov",
      mimeType: "video/quicktime",
      videoCodec: "h264",
      originalPlayable: false,
      storageKey: key,
    });

    expect(await runTranscodePass()).toMatchObject({ claimed: 1, encoded: 1, failed: 0 });
    expect((await reload(id))?.renditions?.map((rendition) => rendition.height)).toEqual([360]);
  }, 120_000);

  /**
   * `LIGHTER_COPIES=false`, asked for directly rather than through the
   * environment, which is parsed once per process.
   */
  describe("with the lighter copies off", () => {
    it("finishes a video that already plays without running ffmpeg", async () => {
      // 1080p and playable: the ladder would make 720 and 480. The source file
      // does not exist, so had ffmpeg been run this would end in "error" —
      // "done" is the proof that it was not.
      const id = await makeQueued();

      const result = await runTranscodePass(1, { lighterCopies: false });

      expect(result).toMatchObject({ claimed: 1, skipped: 1, encoded: 0, failed: 0 });
      const after = await reload(id);
      expect(after?.renditionStatus).toBe("done");
      expect(after?.renditions).toEqual([]);
    });

    it("makes one copy at the master's own size, where the ladder makes two", async () => {
      // A real 720p file standing in for a master no browser plays. With the
      // ladder this is 720 and 480; here it is the one copy that plays.
      const id = new ObjectId();
      const key = originalKey(project._id.toHexString(), id.toHexString(), "mp4");
      await getMediaStorage().writeFile(key, await readFile(FIXTURE_720P));
      await makeQueued({
        _id: id,
        height: 720,
        width: 1280,
        originalPlayable: false,
        storageKey: key,
      });

      const result = await runTranscodePass(1, { lighterCopies: false });

      expect(result).toMatchObject({ claimed: 1, encoded: 1, failed: 0 });
      const after = await reload(id);
      expect(after?.renditionStatus).toBe("done");
      expect(after?.renditions?.map((r) => [r.width, r.height])).toEqual([[1280, 720]]);
      expect(await getMediaStorage().exists(after!.renditions![0].storageKey)).toBe(true);
    }, 120_000);

    it("says in its heartbeat which rules it ran, so a mismatch shows", async () => {
      await runTranscodePass(1, { lighterCopies: false, transcode: true });
      const heartbeats = await workerHeartbeatsCollection();
      expect((await heartbeats.findOne({ _id: WORKER_ID }))?.rules).toEqual(
        renditionRules(false, true),
      );

      await runTranscodePass(1, { lighterCopies: true, transcode: true });
      expect((await heartbeats.findOne({ _id: WORKER_ID }))?.rules).toEqual(
        renditionRules(true, true),
      );
    });
  });

  /**
   * `TRANSCODE=false` (D162), asked for directly like the lighter copies. In
   * every case the source file does not exist, so an ffmpeg run would end in
   * "error": "done" is the proof that none was made.
   */
  describe("with transcoding off", () => {
    const off = { transcode: false } as const;

    it("streams a master no browser is trusted with as it was uploaded", async () => {
      const id = await makeQueued({ originalPlayable: false, videoCodec: "hevc" });

      const result = await runTranscodePass(1, off);

      expect(result).toMatchObject({ claimed: 1, skipped: 1, encoded: 0, failed: 0 });
      const after = await reload(id);
      expect(after?.renditionStatus).toBe("done");
      expect(after?.renditionClaimedAt).toBeNull();
      expect(after?.originalPlayable).toBe(true);
      expect(after?.renditions).toEqual([]);
    });

    it("finishes a playable master's lighter copies without making them", async () => {
      const id = await makeQueued({ originalPlayable: true });

      const result = await runTranscodePass(1, { ...off, lighterCopies: true });

      expect(result).toMatchObject({ claimed: 1, skipped: 1, encoded: 0, failed: 0 });
      const after = await reload(id);
      expect(after?.renditionStatus).toBe("done");
      expect(after?.originalPlayable).toBe(true);
    });

    it("leaves a master with a copy already playing that copy", async () => {
      const copy = { height: 720, width: 1280, byteSize: 10, storageKey: "copy/720.mp4" };
      const id = await makeQueued({ originalPlayable: false, renditions: [copy] });

      await runTranscodePass(1, off);

      const after = await reload(id);
      expect(after?.renditionStatus).toBe("done");
      expect(after?.originalPlayable).toBe(false);
      expect(after?.renditions).toEqual([copy]);
    });

    it("takes back a claim a dead worker left, the same way", async () => {
      const id = await makeQueued({
        originalPlayable: false,
        renditionStatus: "running",
        renditionClaimedAt: new Date(Date.now() - 2 * 60 * 60_000),
      });

      await runTranscodePass(1, off);

      const after = await reload(id);
      expect(after?.renditionStatus).toBe("done");
      expect(after?.originalPlayable).toBe(true);
    });

    it("leaves a copy that failed as it was", async () => {
      // Its original is what ffmpeg could not read; the way out is still a
      // re-export, and the screen already says so.
      const id = await makeQueued({ originalPlayable: false, renditionStatus: "error" });

      expect(await runTranscodePass(1, off)).toMatchObject({ claimed: 0 });
      const after = await reload(id);
      expect(after?.renditionStatus).toBe("error");
      expect(after?.originalPlayable).toBe(false);
    });

    it("says in its heartbeat that it is off, so a worker left on shows", async () => {
      await runTranscodePass(1, off);
      const heartbeats = await workerHeartbeatsCollection();
      const reported = (await heartbeats.findOne({ _id: WORKER_ID }))?.rules;

      expect(reported).toEqual(renditionRules(true, false));
      expect(reported).not.toEqual(renditionRules(true, true));
    });
  });
});
