import path from "node:path";
import { readFile } from "node:fs/promises";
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
  completeUpload,
  createUploadSession,
  loadSession,
  receiveChunk,
} from "@/server/upload/upload-service";
import { resolveScriptSourceFor } from "@/server/script/script-link";
import { mayUploadNewVersion } from "@/lib/video-versioning";

/**
 * A script through the pipeline, and the media that comes from it.
 *
 * The interesting parts are the ones that had to be taught what a script is:
 * ffprobe is never asked about it, the text is extracted once and stored, and
 * what a later version records as its source is the *approved* script rather
 * than whichever one happens to be newest.
 */

const SCRIPT = path.resolve("src/test/fixtures/sample-script.docx");
const VIDEO = path.resolve("src/test/fixtures/sample-5s.mp4");

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

describe("a script and what comes after it", () => {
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

  async function upload(fileName: string, mimeType: string, filePath: string) {
    const bytes = await readFile(filePath);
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

  const uploadScript = () =>
    upload(
      "sample-script.docx",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      SCRIPT,
    );

  it("reads a Word document into blocks and asks ffprobe nothing", async () => {
    const asset = await uploadScript();

    expect(asset.status).toBe("ready");
    expect(asset.kind).toBe("script");

    // The blocks are not sent to the screen any more — the browser renders the
    // original file — but they are still written, because reading the document
    // once at upload is what refuses one nobody can open.
    const stored = await (await assetsCollection()).findOne({ _id: new ObjectId(asset.id) });
    const blocks = stored?.script?.blocks as Array<{ type: string; text: string }> | undefined;
    expect(blocks).toBeDefined();
    expect(blocks!.length).toBeGreaterThan(3);
    expect(blocks![0]).toEqual({ type: "h1", text: "MÙA HÈ RỰC RỠ — Kịch bản TVC 30s" });
    // The text survives as text, accents and all.
    expect(blocks!.some((block) => block.text.includes("BÃI BIỂN"))).toBe(true);

    // Nothing about streams, because there are none. Reading these off a
    // document would put a duration on a screenplay.
    expect(asset.durationMs).toBeNull();
    expect(asset.width).toBeNull();
    expect(asset.videoCodec).toBeNull();
    expect(asset.hasAudio).toBe(false);

    // And none of the derived media artefacts were attempted.
    expect(asset.posterUrl).toBeNull();
    expect(asset.storyboard).toBeNull();
    expect(asset.waveform).toBeNull();
    expect(asset.renditionStatus).toBe("done");
  });

  it("refuses the old Word format rather than guessing at it", async () => {
    // `.doc` is a different file entirely, and the gate has to say so before
    // any bytes are sent rather than failing after the upload.
    await expect(
      createUploadSession({
        projectId: project._id,
        userId: owner.userId,
        fileName: "old-script.doc",
        mimeType: "application/msword",
        byteSize: 1024,
      }),
    ).rejects.toThrow();
  });

  it("records the approved script as the source, not merely the newest", async () => {
    const assets = await assetsCollection();

    const approvedScript = await uploadScript();
    const laterDraft = await uploadScript();

    // Two scripts on one video: an approved one and a rewrite still in draft.
    const videoId = new ObjectId();
    await assets.updateOne(
      { _id: new ObjectId(approvedScript.id) },
      { $set: { videoId, versionNumber: 1, workflowStatus: "approved" } },
    );
    await assets.updateOne(
      { _id: new ObjectId(laterDraft.id) },
      { $set: { videoId, versionNumber: 3, workflowStatus: "draft" } },
    );

    // The signed-off one is what anybody shot from.
    expect(String(await resolveScriptSourceFor(videoId))).toBe(approvedScript.id);
  });

  it("falls back to the newest script when none has been approved yet", async () => {
    const assets = await assetsCollection();
    const first = await uploadScript();
    const second = await uploadScript();

    const videoId = new ObjectId();
    await assets.updateOne(
      { _id: new ObjectId(first.id) },
      { $set: { videoId, versionNumber: 1, workflowStatus: "draft" } },
    );
    await assets.updateOne(
      { _id: new ObjectId(second.id) },
      { $set: { videoId, versionNumber: 2, workflowStatus: "pending_internal_review" } },
    );

    expect(String(await resolveScriptSourceFor(videoId))).toBe(second.id);
  });

  it("says there is no script when a video has none", async () => {
    const assets = await assetsCollection();
    const video = await upload("sample-5s.mp4", "video/mp4", VIDEO);
    const videoId = new ObjectId();
    await assets.updateOne(
      { _id: new ObjectId(video.id) },
      { $set: { videoId, versionNumber: 1, workflowStatus: "draft" } },
    );

    // Everything uploaded before scripts existed is in exactly this state, and
    // it is not an error — it is a video whose script was never recorded.
    expect(await resolveScriptSourceFor(videoId)).toBeNull();
  });

  it("locks an approved version of any kind, script included", async () => {
    // Approving a script does not open a slot on the script's own line — it
    // opens the *video's* line, which is a different question and lives in
    // `resolveUploadTarget`. Anything approved is finished as itself.
    const script = await uploadScript();
    expect(script.kind).toBe("script");
    expect(mayUploadNewVersion("approved")).toBe(false);
    expect(mayUploadNewVersion("draft")).toBe(true);
    expect(mayUploadNewVersion("client_changes_requested")).toBe(true);
    expect(mayUploadNewVersion("pending_client_review")).toBe(false);
  });
});
