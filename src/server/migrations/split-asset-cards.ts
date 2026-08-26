import "server-only";
import { ObjectId } from "mongodb";
import { getDb } from "@/server/db/mongodb";
import { logger } from "@/lib/logger";
import { mediaKindOf, type MediaKind } from "@/lib/media-kind";

/**
 * Splits cards that hold more than one kind of asset.
 *
 * A card used to carry a script, the cut made from it and anything else, each
 * on its own line of version numbers. One card is one asset now: the script
 * keeps the card, and everything made from it moves to a card of its own that
 * points back at the script.
 *
 * The numbers move with them. A cut that was v2 of a shared card becomes v1 of
 * its own, because there is nothing before it on that card any more.
 */

export interface SplitReport {
  cardsSplit: number;
  cardsCreated: number;
  versionsMoved: number;
}

interface VersionRow {
  _id: ObjectId;
  videoId: ObjectId;
  versionNumber: number;
  kind?: MediaKind | null;
  mimeType?: string;
  workflowStatus?: string;
  status?: string;
}

export async function splitAssetCards(): Promise<SplitReport> {
  const db = await getDb();
  const videos = db.collection("videos");
  const assets = db.collection("assets");

  const report: SplitReport = { cardsSplit: 0, cardsCreated: 0, versionsMoved: 0 };

  for (const video of await videos.find({ lifecycleStatus: { $ne: "deleted" } }).toArray()) {
    const rows = (await assets
      .find({ videoId: video._id, status: { $ne: "deleted" } })
      .sort({ _id: 1 })
      .toArray()) as unknown as VersionRow[];

    const byKind = new Map<MediaKind, VersionRow[]>();
    for (const row of rows) {
      const kind = mediaKindOf(row);
      if (!byKind.has(kind)) byKind.set(kind, []);
      byKind.get(kind)!.push(row);
    }
    if (byKind.size < 2) continue;

    // The card keeps whichever kind arrived first — the script, in every card
    // this migration exists for.
    const keeps = mediaKindOf(rows[0]);
    report.cardsSplit += 1;

    for (const [kind, versions] of byKind) {
      if (kind === keeps) continue;

      const newId = new ObjectId();
      const now = new Date();
      await videos.insertOne({
        _id: newId,
        projectId: video.projectId,
        title: video.title,
        description: "",
        lifecycleStatus: "active",
        folderId: video.folderId ?? null,
        tagIds: video.tagIds ?? [],
        internalReviewerIds: video.internalReviewerIds ?? [],
        clientReviewerIds: video.clientReviewerIds ?? [],
        currentAssetId: null,
        approvedAssetId: null,
        latestVersionNumber: versions.length,
        scriptVideoId: video._id,
        createdBy: video.createdBy,
        createdAt: video.createdAt ?? now,
        updatedAt: now,
        archivedAt: null,
        deletedAt: null,
      });
      report.cardsCreated += 1;

      // Renumbered from one: a cut that was v2 of a shared card has nothing
      // before it on a card of its own.
      let number = 0;
      let approved: ObjectId | null = null;
      for (const version of versions) {
        number += 1;
        await assets.updateOne(
          { _id: version._id },
          { $set: { videoId: newId, versionNumber: number, updatedAt: now } },
        );
        if (version.workflowStatus === "approved") approved = version._id;
        report.versionsMoved += 1;
      }

      await videos.updateOne(
        { _id: newId },
        {
          $set: {
            currentAssetId: versions[versions.length - 1]._id,
            approvedAssetId: approved,
            latestVersionNumber: number,
          },
        },
      );
    }

    // What the original card still holds, renumbered the same way and pointed
    // at its own newest.
    const kept = byKind.get(keeps) ?? [];
    let number = 0;
    let approved: ObjectId | null = null;
    for (const version of kept) {
      number += 1;
      await assets.updateOne(
        { _id: version._id },
        { $set: { versionNumber: number, updatedAt: new Date() } },
      );
      if (version.workflowStatus === "approved") approved = version._id;
    }
    await videos.updateOne(
      { _id: video._id },
      {
        $set: {
          currentAssetId: kept.length > 0 ? kept[kept.length - 1]._id : null,
          approvedAssetId: approved,
          latestVersionNumber: number,
        },
      },
    );
  }

  logger.info({ action: "migration.split_asset_cards", resultCode: "done", ...report });
  return report;
}
