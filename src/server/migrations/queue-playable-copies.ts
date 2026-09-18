import "server-only";
import type { Db } from "mongodb";
import { COLLECTION_NAMES, type AssetDocument } from "@/server/db/collections";
import { getMediaStorage } from "@/server/storage/local-media-storage";
import { checkCompatibility } from "@/server/video/compatibility";

/**
 * Queues an H.264 copy for every version still streamed from an original that
 * not every player plays.
 *
 * Until D138, AV1, VP9 and VP8 — and anything in a WebM — were streamed as
 * uploaded, because Chrome plays them. Those rows say `originalPlayable: true`
 * and were queued for no copy at all, or only for the lighter ones. This puts
 * each of them to the question an upload is asked now and, where the answer
 * has changed, marks the original as not streamed and queues the worker to make
 * the copy that plays everywhere. Copies a version already has are kept, so one
 * that had its lighter copies goes on playing from the largest of them
 * meanwhile.
 *
 * Idempotent by construction: a row it has changed says `originalPlayable:
 * false` and is not looked at again. A row a worker is encoding right now is
 * left for the next run rather than pulled out from under it, and a row whose
 * source file is gone is reported and left as it is — queueing it would only
 * move the failure from the card to the worker.
 *
 * A function over a `Db` rather than a script body, so the thing that touches
 * real data can be run against the test database first.
 */

export interface QueuedReport {
  /** Rows whose original is no longer streamed, before any limit. */
  found: number;
  queued: number;
  skipped: number;
  outcomes: QueuedOutcome[];
}

export interface QueuedOutcome {
  id: string;
  displayName: string;
  /** What the original is, so the report says why each row was chosen. */
  source: string;
  outcome: "queued" | "missing-file" | "busy";
}

export async function queuePlayableCopies(
  db: Db,
  options: { limit?: number } = {},
): Promise<QueuedReport> {
  const assets = db.collection<AssetDocument>(COLLECTION_NAMES.assets);
  const storage = getMediaStorage();

  const streamed = await assets
    .find({
      status: "ready",
      storageKey: { $ne: null },
      originalPlayable: { $ne: false },
      // Rows from before `kind` existed are all video.
      $or: [{ kind: "video" }, { kind: { $exists: false } }, { kind: null }],
    })
    .sort({ createdAt: 1 })
    .toArray();

  // The rule itself, not a copy of it in a query: whatever an upload would be
  // told today is what these are told.
  const due = streamed.filter((asset) => {
    const verdict = checkCompatibility(
      { videoCodec: asset.videoCodec, audioCodec: asset.audioCodec, formatName: null },
      "video",
      { container: asset.safeExtension },
    );
    return !verdict.playable && verdict.transcodable;
  });

  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  const todo = due.slice(0, Number.isFinite(limit) ? limit : due.length);
  const report: QueuedReport = { found: due.length, queued: 0, skipped: 0, outcomes: [] };

  for (const asset of todo) {
    const outcome = (result: QueuedOutcome["outcome"]): QueuedOutcome => ({
      id: asset._id.toHexString(),
      displayName: asset.displayName,
      source: `${asset.videoCodec ?? "?"} in .${asset.safeExtension}`,
      outcome: result,
    });

    if (asset.renditionStatus === "running") {
      report.skipped += 1;
      report.outcomes.push(outcome("busy"));
      continue;
    }

    if (!(await storage.exists(asset.storageKey as string))) {
      report.skipped += 1;
      report.outcomes.push(outcome("missing-file"));
      continue;
    }

    const now = new Date();
    const changed = await assets.updateOne(
      // Checked again as it is written: a worker may have taken it since it
      // was read.
      { _id: asset._id, originalPlayable: { $ne: false }, renditionStatus: { $ne: "running" } },
      {
        $set: {
          originalPlayable: false,
          renditionStatus: "pending",
          renditionQueuedAt: now,
          renditionClaimedAt: null,
          updatedAt: now,
        },
      },
    );

    if (changed.modifiedCount === 1) {
      report.queued += 1;
      report.outcomes.push(outcome("queued"));
    } else {
      report.skipped += 1;
      report.outcomes.push(outcome("busy"));
    }
  }

  return report;
}
