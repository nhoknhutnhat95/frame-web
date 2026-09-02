import "server-only";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Db } from "mongodb";
import { TRANSCODABLE_VIDEO_CODECS } from "@/lib/constants";
import { ERROR_CODES } from "@/lib/errors";
import { COLLECTION_NAMES, type AssetDocument } from "@/server/db/collections";
import { getMediaStorage } from "@/server/storage/local-media-storage";
import {
  posterKey as buildPosterKey,
  storyboardKey as buildStoryboardKey,
} from "@/server/storage/paths";
import { generatePoster } from "@/server/video/poster";
import { generateStoryboard } from "@/server/video/storyboard";

/**
 * Readies the uploads that were refused for a codec the worker can now read.
 *
 * Before the transcode worker existed, an HEVC file was stored, marked `error`
 * and shown with instructions to re-export. Those rows are still there, the
 * files are still there, and nothing about them is wrong except the verdict.
 * This flips the verdict: the version becomes ready with `originalPlayable`
 * false, the copies are queued for the worker, and the poster and storyboard
 * the error path skipped are made now — ffmpeg reads HEVC without help.
 *
 * Idempotent by construction: it only looks at rows still marked with the
 * codec refusal, so a second run finds nothing. A row whose source file is
 * gone is counted and skipped rather than stopping the sweep, and stays
 * refused — readying a version with no bytes behind it would only move the
 * failure from the card to the player.
 *
 * A function over a `Db` rather than a script body, so the thing that touches
 * real data can be run against the test database first.
 */

export interface ReadiedReport {
  /** Rows still carrying the refusal, before any limit. */
  found: number;
  readied: number;
  skipped: number;
  /**
   * What happened to each row the sweep reached, in order. Data rather than
   * printed lines, so the caller decides how to say it: the script prints,
   * the test reads.
   */
  outcomes: ReadiedOutcome[];
}

export interface ReadiedOutcome {
  id: string;
  displayName: string;
  outcome: "readied" | "missing-file" | "failed";
  /** The thrown message, for a failed row. */
  error?: string;
}

export async function readyTranscodableUploads(
  db: Db,
  options: { limit?: number } = {},
): Promise<ReadiedReport> {
  const assets = db.collection<AssetDocument>(COLLECTION_NAMES.assets);
  const storage = getMediaStorage();

  const refused = await assets
    .find({
      status: "error",
      errorCode: ERROR_CODES.UNSUPPORTED_CODEC,
      storageKey: { $ne: null },
      videoCodec: { $in: [...TRANSCODABLE_VIDEO_CODECS] },
    })
    .sort({ createdAt: 1 })
    .toArray();

  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  const todo = refused.slice(0, Number.isFinite(limit) ? limit : refused.length);
  const report: ReadiedReport = { found: refused.length, readied: 0, skipped: 0, outcomes: [] };

  for (const asset of todo) {
    const projectId = asset.projectId.toHexString();
    const assetId = asset._id.toHexString();
    const storageKey = asset.storageKey as string;

    if (!(await storage.exists(storageKey))) {
      report.skipped += 1;
      report.outcomes.push({
        id: assetId,
        displayName: asset.displayName,
        outcome: "missing-file",
      });
      continue;
    }

    try {
      const sourcePath = storage.resolvePath(storageKey);

      // What the error path never made. Best-effort, as it is on upload: a
      // failure here costs the preview, never the rescue.
      const posterStorageKey = buildPosterKey(projectId, assetId);
      const posterPath = storage.resolvePath(posterStorageKey);
      await mkdir(path.dirname(posterPath), { recursive: true });
      const posterCreated = await generatePoster({
        sourcePath,
        outputPath: posterPath,
        durationMs: asset.durationMs,
      });

      const storyboardStorageKey = buildStoryboardKey(projectId, assetId);
      const storyboard = await generateStoryboard({
        sourcePath,
        outputPath: storage.resolvePath(storyboardStorageKey),
        durationMs: asset.durationMs,
      });

      await assets.updateOne(
        { _id: asset._id },
        {
          $set: {
            status: "ready",
            errorCode: null,
            errorMessage: null,
            originalPlayable: false,
            posterKey: posterCreated ? posterStorageKey : null,
            storyboardKey: storyboard ? storyboardStorageKey : null,
            storyboard,
            renditionStatus: "pending",
            renditionQueuedAt: new Date(),
            renditions: [],
            updatedAt: new Date(),
          },
        },
      );

      report.readied += 1;
      report.outcomes.push({ id: assetId, displayName: asset.displayName, outcome: "readied" });
    } catch (error) {
      report.skipped += 1;
      report.outcomes.push({
        id: assetId,
        displayName: asset.displayName,
        outcome: "failed",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return report;
}
