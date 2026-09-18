import "server-only";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { assetsCollection, type AssetDocument } from "@/server/db/collections";
import { idToString } from "@/server/db/serialize";
import { getMediaStorage } from "@/server/storage/local-media-storage";
import { renditionKey } from "@/server/storage/paths";
import { generateRenditions, planRenditions, renditionRules } from "@/server/video/renditions";
import { recordHeartbeat } from "@/server/workers/heartbeat";
import { isPaused } from "@/server/workers/worker-control";

/**
 * Makes the smaller copies of a version, one asset at a time.
 *
 * Claimed with an atomic update, so two workers on the same database never
 * encode the same file twice. Safe to kill mid-encode: a claim older than the
 * stale window is taken back, and ffmpeg simply runs again over a part-written
 * output it will overwrite.
 *
 * A failure is recorded on the asset rather than thrown. Renditions are a
 * convenience — the original is always there to play — and one unencodable file
 * must not stop the queue behind it.
 */

/** Long enough for a feature-length encode; short enough to recover from a kill. */
const STALE_CLAIM_MS = 60 * 60_000;

export const WORKER_ID = "transcode-worker";

export interface TranscodePassResult {
  claimed: number;
  encoded: number;
  failed: number;
  skipped: number;
}

/** Takes one asset for this worker, or returns null when there is nothing to do. */
async function claimNext(): Promise<AssetDocument | null> {
  const assets = await assetsCollection();
  const now = new Date();
  const staleBefore = new Date(now.getTime() - STALE_CLAIM_MS);

  return assets.findOneAndUpdate(
    {
      status: "ready",
      storageKey: { $ne: null },
      // Only video has a ladder. Upload already marks everything else "done"
      // so it never reaches the queue, but a backfill or a hand-edited row
      // could put one here, and the worker would spend its pass asking ffmpeg
      // to make smaller copies of a photograph. Rows from before `kind`
      // existed are all video.
      $and: [{ $or: [{ kind: "video" }, { kind: { $exists: false } }, { kind: null }] }],
      $or: [
        { renditionStatus: "pending" },
        // Abandoned by a worker that died holding it.
        { renditionStatus: "running", renditionClaimedAt: { $lt: staleBefore } },
      ],
    },
    { $set: { renditionStatus: "running", renditionClaimedAt: now } },
    { returnDocument: "after", sort: { createdAt: 1 } },
  );
}

/**
 * Written on every pass, including the empty ones and the paused ones.
 *
 * A worker with nothing to do and a worker that died look identical from the
 * outside, and the second is the one that leaves uploads on "đang xử lý"
 * indefinitely.
 */
async function writeHeartbeat(
  result: TranscodePassResult,
  lighterCopies: boolean,
  state?: "paused",
): Promise<void> {
  await recordHeartbeat({
    workerId: WORKER_ID,
    now: new Date(),
    result: state ?? (result.failed > 0 ? "partial" : "ok"),
    counters: { ...result },
    rules: renditionRules(lighterCopies),
    intervalSeconds: Number(process.env.TRANSCODE_INTERVAL_SECONDS ?? 15),
  });
}

/**
 * Encodes up to `limit` assets. One pass; the script decides how often to run.
 *
 * `lighterCopies` defaults to `LIGHTER_COPIES`, and is a parameter only so the
 * tests can ask for either answer in one process.
 */
export async function runTranscodePass(
  limit = 1,
  options: { lighterCopies?: boolean } = {},
): Promise<TranscodePassResult> {
  const result: TranscodePassResult = { claimed: 0, encoded: 0, failed: 0, skipped: 0 };
  const lighterCopies = options.lighterCopies ?? env().LIGHTER_COPIES;

  // Before anything is claimed: a paused worker that had already taken an asset
  // would hold the claim until the stale window let somebody else have it.
  if (await isPaused(WORKER_ID)) {
    await writeHeartbeat(result, lighterCopies, "paused");
    return result;
  }

  const assets = await assetsCollection();
  const storage = getMediaStorage();

  for (let taken = 0; taken < limit; taken += 1) {
    const asset = await claimNext();
    if (!asset) break;
    result.claimed += 1;

    const assetId = idToString(asset._id);
    // Absent on rows from before the field existed, all of which were refused
    // unless playable, so absent reads as playable and the plan stays strictly
    // below the source as it always was.
    const plans = planRenditions(asset.height, {
      originalPlayable: asset.originalPlayable ?? true,
      sourceWidth: asset.width,
      lighterCopies,
    });

    if (plans.length === 0 || !asset.storageKey) {
      // Nothing worth making: a source already smaller than the ladder, or one
      // that plays as it is while the lighter copies are off. The second is
      // how a queue filled before the switch was turned off drains — each is
      // finished here without ffmpeg ever being run.
      await assets.updateOne(
        { _id: asset._id },
        { $set: { renditionStatus: "done", renditions: [], renditionClaimedAt: null } },
      );
      result.skipped += 1;
      continue;
    }

    const startedAt = Date.now();
    const keyFor = (height: number) => renditionKey(idToString(asset.projectId), assetId, height);

    try {
      await mkdir(path.dirname(storage.resolvePath(keyFor(plans[0].height))), { recursive: true });

      const produced = await generateRenditions({
        sourcePath: storage.resolvePath(asset.storageKey),
        outputPathFor: (height) => storage.resolvePath(keyFor(height)),
        plans,
      });

      if (produced.length === 0) {
        await assets.updateOne(
          { _id: asset._id },
          { $set: { renditionStatus: "error", renditionClaimedAt: null } },
        );
        result.failed += 1;
        logger.warn({ action: "rendition.pass", resourceId: assetId, resultCode: "EMPTY" });
        continue;
      }

      await assets.updateOne(
        { _id: asset._id },
        {
          $set: {
            renditionStatus: "done",
            renditionClaimedAt: null,
            renditions: produced.map((rendition) => ({
              ...rendition,
              storageKey: keyFor(rendition.height),
            })),
            updatedAt: new Date(),
          },
        },
      );

      result.encoded += 1;
      logger.info({
        action: "rendition.pass",
        resourceId: assetId,
        heights: produced.map((rendition) => rendition.height).join(","),
        durationMs: Date.now() - startedAt,
      });
    } catch (error) {
      await assets.updateOne(
        { _id: asset._id },
        { $set: { renditionStatus: "error", renditionClaimedAt: null } },
      );
      result.failed += 1;
      logger.error({
        action: "rendition.pass",
        resourceId: assetId,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  await writeHeartbeat(result, lighterCopies);
  return result;
}
