import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
import { clearTestDatabase, ensureTestDatabase } from "@/test/helpers/db";
import { closeMongoClient, getDb } from "@/server/db/mongodb";
import { splitAssetCards } from "@/server/migrations/split-asset-cards";

/**
 * Giving every asset a card of its own.
 *
 * A card used to hold a script, the cut made from it and anything else, each on
 * a separate line of version numbers within it. The lines are cards now, and
 * the numbers restart — a cut that was v2 of a shared card has nothing before
 * it on a card of its own.
 */
describe("splitting a card that holds several kinds", () => {
  const projectId = new ObjectId();
  const cardId = new ObjectId();
  const scriptId = new ObjectId();
  const cutOne = new ObjectId();
  const cutTwo = new ObjectId();
  const SCRIPT_MIME =
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

  beforeAll(async () => {
    await ensureTestDatabase();
  });

  afterAll(async () => {
    await clearTestDatabase();
    await closeMongoClient();
  });

  beforeEach(async () => {
    await clearTestDatabase();
    const db = await getDb();
    const now = new Date();

    await db.collection("videos").insertOne({
      _id: cardId,
      projectId,
      title: "Summer TVC",
      description: "",
      lifecycleStatus: "active",
      folderId: null,
      tagIds: [],
      internalReviewerIds: ["reviewer"],
      clientReviewerIds: ["client"],
      currentAssetId: cutTwo,
      approvedAssetId: scriptId,
      latestVersionNumber: 3,
      createdBy: "owner",
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      deletedAt: null,
    });

    // Insert order is the order they arrived: the script, then two cuts.
    for (const [id, kind, mimeType, versionNumber, workflowStatus] of [
      [scriptId, "script", SCRIPT_MIME, 1, "approved"],
      [cutOne, "video", "video/mp4", 2, "superseded"],
      [cutTwo, "video", "video/mp4", 3, "draft"],
    ] as const) {
      await db.collection("assets").insertOne({
        _id: id,
        projectId,
        videoId: cardId,
        kind,
        mimeType,
        versionNumber,
        workflowStatus,
        status: "ready",
        createdAt: now,
        updatedAt: now,
      });
    }
  });

  it("leaves the script on the original card and moves the cuts off it", async () => {
    const report = await splitAssetCards();
    const db = await getDb();

    expect(report).toMatchObject({ cardsSplit: 1, cardsCreated: 1, versionsMoved: 2 });

    const script = await db.collection("assets").findOne({ _id: scriptId });
    expect(String(script!.videoId)).toBe(String(cardId));
    // Renumbered as the only thing on its card.
    expect(script!.versionNumber).toBe(1);

    const made = await db.collection("videos").findOne({ scriptVideoId: cardId });
    expect(made).not.toBeNull();
    expect(String((await db.collection("assets").findOne({ _id: cutOne }))!.videoId)).toBe(
      String(made!._id),
    );
  });

  it("restarts the numbering, because nothing precedes them any more", async () => {
    await splitAssetCards();
    const db = await getDb();

    // They were v2 and v3 of a shared card. On their own they are v1 and v2.
    expect((await db.collection("assets").findOne({ _id: cutOne }))!.versionNumber).toBe(1);
    expect((await db.collection("assets").findOne({ _id: cutTwo }))!.versionNumber).toBe(2);
  });

  it("points each card at its own newest and its own approval", async () => {
    await splitAssetCards();
    const db = await getDb();

    const original = await db.collection("videos").findOne({ _id: cardId });
    // The card's approval was the script's, and the script stayed.
    expect(String(original!.currentAssetId)).toBe(String(scriptId));
    expect(String(original!.approvedAssetId)).toBe(String(scriptId));

    const made = await db.collection("videos").findOne({ scriptVideoId: cardId });
    expect(String(made!.currentAssetId)).toBe(String(cutTwo));
    // Nothing on the cut's line was ever approved, so it carries no approval.
    expect(made!.approvedAssetId).toBeNull();
  });

  it("can be run twice", async () => {
    await splitAssetCards();
    const second = await splitAssetCards();

    // Every card holds one kind after the first pass, so there is nothing left
    // that looks like a card needing a split.
    expect(second).toMatchObject({ cardsSplit: 0, cardsCreated: 0, versionsMoved: 0 });
  });
});
