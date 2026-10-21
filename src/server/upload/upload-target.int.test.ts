import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
  assetsCollection,
  videosCollection,
  type ProjectDocument,
  type VideoVersionWorkflowStatus,
} from "@/server/db/collections";
import { resolveUploadTarget } from "@/server/upload/version-upload";
import { getVideoDto } from "@/server/videos/video-service";
import type { MediaKind } from "@/lib/media-kind";

/**
 * Where an upload lands, decided before any bytes move.
 *
 * Work used to start from a script: a video, a sound or a picture could only be
 * made from a script the client had approved. Neither holds any more (D141). A
 * file of any kind starts a card of its own, and one made from a script may say
 * so whatever stage the script's review has reached — which files it beside the
 * words on the board and records which version of them it came from.
 */

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const EVERY_STAGE: VideoVersionWorkflowStatus[] = [
  "draft",
  "pending_internal_review",
  "internal_changes_requested",
  "pending_client_review",
  "client_changes_requested",
  "approved",
];

describe("where an upload lands", () => {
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

  /** A card holding one version of the given kind, at the given stage. */
  async function cardOf(kind: MediaKind, workflowStatus: VideoVersionWorkflowStatus = "draft") {
    const video = await makeVideo(project, { createdBy: owner.userId, title: `Một ${kind}` });
    const version = await makeVersion(project, video, { uploadedBy: owner.userId, workflowStatus });
    if (kind === "script") {
      await (
        await assetsCollection()
      ).updateOne({ _id: version._id }, { $set: { kind: "script", mimeType: DOCX } });
    }
    return video;
  }

  const upload = (kind: MediaKind, videoId?: string) =>
    resolveUploadTarget({
      project,
      kind,
      videoId,
      displayName: "Bản dựng",
      userId: owner.userId,
    });

  it("starts a card of its own for a video, a sound or a picture with no script", async () => {
    for (const kind of ["video", "audio", "image"] as const) {
      const { video, basedOn } = await upload(kind);

      expect(basedOn, kind).toBeNull();
      expect(video.scriptVideoId ?? null, kind).toBeNull();
      const stored = await (await videosCollection()).findOne({ _id: video._id });
      expect(stored?.title, kind).toBe("Bản dựng");
    }
    expect(await (await videosCollection()).countDocuments({ projectId: project._id })).toBe(3);
  });

  it("files a cut under a script at any stage of the script's review", async () => {
    for (const stage of EVERY_STAGE) {
      const script = await cardOf("script", stage);

      const { video, basedOn } = await upload("video", script._id.toHexString());

      // A card of its own, pointing back at the words — not a version of them.
      expect(video._id.equals(script._id), stage).toBe(false);
      expect(video.scriptVideoId?.equals(script._id), stage).toBe(true);
      expect(basedOn, stage).toBeNull();
    }
  });

  it("still refuses a sound filed under a video", async () => {
    // Only a script is something other work is made from. Naming a cut's card
    // for a sound is a mistake, not a looser rule.
    const cut = await cardOf("video");
    await expect(upload("audio", cut._id.toHexString())).rejects.toThrow(
      /thuộc về một thẻ của riêng nó/,
    );
    expect(await (await videosCollection()).countDocuments({ projectId: project._id })).toBe(1);
  });

  it("offers to start something from every script, and from nothing else", async () => {
    // The flag the card menu and the upload dialog read. It used to be true
    // only once the client had approved the script.
    for (const stage of EVERY_STAGE) {
      const script = await cardOf("script", stage);
      expect((await getVideoDto(script)).canStartAssets, `script, ${stage}`).toBe(true);
    }
    for (const kind of ["video", "audio", "image"] as const) {
      const card = await cardOf(kind, "approved");
      expect((await getVideoDto(card)).canStartAssets, kind).toBe(false);
    }
  });
});
