import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
import {
  clearTestDatabase,
  ensureTestDatabase,
  makeAsset,
  makeOwner,
  makeProject,
  type TestOwner,
} from "@/test/helpers/db";
import { closeMongoClient } from "@/server/db/mongodb";
import { videosCollection, type ProjectDocument } from "@/server/db/collections";
import { allocateVersionNumber, kindOfCard } from "@/server/videos/version-service";

/**
 * How version numbers are handed out.
 *
 * A card holds one kind of asset and one line of versions of it, so the number
 * belongs to the card. They briefly ran per kind within a shared card, which
 * made a card's script and its first cut both v1 and forced every list that
 * crossed them to spell out the kind.
 */
describe("version numbering", () => {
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

  async function makeCard(): Promise<ObjectId> {
    const videoId = new ObjectId();
    await (
      await videosCollection()
    ).insertOne({
      _id: videoId,
      projectId: project._id,
      title: "Card",
      description: "",
      lifecycleStatus: "active",
      folderId: null,
      tagIds: [],
      internalReviewerIds: [],
      clientReviewerIds: [],
      currentAssetId: null,
      approvedAssetId: null,
      latestVersionNumber: 0,
      scriptVideoId: null,
      createdBy: owner.userId,
      createdAt: new Date(),
      updatedAt: new Date(),
      archivedAt: null,
      deletedAt: null,
    });
    return videoId;
  }

  const put = (
    videoId: ObjectId,
    kind: string,
    mimeType: string,
    versionNumber: number,
    extra = {},
  ) =>
    makeAsset(project, owner.userId, {
      videoId,
      versionNumber,
      kind,
      mimeType,
      workflowStatus: "draft",
      ...extra,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

  const SCRIPT_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

  it("counts within the card, so every asset starts at v1", async () => {
    const script = await makeCard();
    const cut = await makeCard();
    await put(script, "script", SCRIPT_MIME, 1);

    // The cut is a card of its own, so it is v1 — not v2 of the words.
    expect(await allocateVersionNumber(cut)).toBe(1);
    expect(await allocateVersionNumber(script)).toBe(2);
  });

  it("does not hand out a number that a deleted version already used", async () => {
    const card = await makeCard();
    await put(card, "video", "video/mp4", 1, { status: "deleted" });
    await put(card, "video", "video/mp4", 2);

    // Counting what survives says "one video, so the next is v2" — and v2 is
    // taken. The line remembers how far it got, not how much of it is left.
    expect(await allocateVersionNumber(card)).toBe(3);
  });

  it("reads what kind of asset a card is from what is on it", async () => {
    const script = await makeCard();
    const cut = await makeCard();
    const empty = await makeCard();

    await put(script, "script", SCRIPT_MIME, 1);
    await put(cut, "video", "video/mp4", 1);

    expect(await kindOfCard(script)).toBe("script");
    expect(await kindOfCard(cut)).toBe("video");
    // A card with nothing on it yet has no kind, and the first upload decides.
    expect(await kindOfCard(empty)).toBeNull();
  });
});
