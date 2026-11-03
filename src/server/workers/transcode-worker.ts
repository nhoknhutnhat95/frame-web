import "server-only";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { ObjectId } from "mongodb";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { assetsCollection, type AssetDocument } from "@/server/db/collections";
import { idToString } from "@/server/db/serialize";
import { getMediaStorage } from "@/server/storage/local-media-storage";
import { renditionKey } from "@/server/storage/paths";
import { CLAIM_KEEPALIVE_MS } from "@/server/video/rendition-claim";
import {
  encodeTimeoutMs,
  generateRenditions,
  planRenditions,
  renditionRules,
} from "@/server/video/renditions";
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

/**
 * How old a claim must be before another worker may take the asset back.
 *
 * Short enough to recover from a kill. It no longer has to outlast an encode:
 * a running encode renews its claim every `CLAIM_KEEPALIVE_MS`, so a claim this
 * old belongs to a worker that stopped, however long the video.
 */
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
  rules: Record<string, string>,
  state?: "paused",
): Promise<void> {
  await recordHeartbeat({
    workerId: WORKER_ID,
    now: new Date(),
    result: state ?? (result.failed > 0 ? "partial" : "ok"),
    counters: { ...result },
    rules,
    intervalSeconds: Number(process.env.TRANSCODE_INTERVAL_SECONDS ?? 15),
  });
}

/**
 * Keeps a running encode's claim, and the worker's heartbeat, fresh.
 *
 * Both used to be written around an encode and never during one, which was
 * fine while ffmpeg was allowed thirty minutes. A long AV1 master copied to
 * H.264 now runs for hours (D138): without this its claim would look abandoned
 * after an hour, letting a second worker start the same encode over the same
 * files, and the admin page would call a worker late for exactly as long as it
 * was busiest. Returns the function that stops it.
 */
export function keepEncodeAlive(
  assetId: ObjectId,
  beat: () => Promise<void>,
  everyMs: number = CLAIM_KEEPALIVE_MS,
): () => void {
  const timer = setInterval(() => {
    void (async () => {
      try {
        const assets = await assetsCollection();
        // Only while it is still ours to renew: a claim released or failed in
        // the meantime is not brought back to life by a late tick.
        await assets.updateOne(
          { _id: assetId, renditionStatus: "running" },
          { $set: { renditionClaimedAt: new Date() } },
        );
      } catch {
        // The next tick tries again; one missed renewal is far inside the window.
      }
      await beat();
    })();
  }, everyMs);
  return () => clearInterval(timer);
}

/**
 * Encodes up to `limit` assets. One pass; the script decides how often to run.
 *
 * `lighterCopies` defaults to `LIGHTER_COPIES`, `transcode` to `TRANSCODE`,
 * `timeoutFor` to `encodeTimeoutMs`, and `keepAliveMs` to
 * `CLAIM_KEEPALIVE_MS`. They are parameters only so the tests can ask for
 * another answer in one process.
 */
export async function runTranscodePass(
  limit = 1,
  options: {
    lighterCopies?: boolean;
    transcode?: boolean;
    timeoutFor?: (durationMs: number | null) => number;
    keepAliveMs?: number;
  } = {},
): Promise<TranscodePassResult> {
  const result: TranscodePassResult = { claimed: 0, encoded: 0, failed: 0, skipped: 0 };
  const lighterCopies = options.lighterCopies ?? env().LIGHTER_COPIES;
  const transcode = options.transcode ?? env().TRANSCODE;
  const rules = renditionRules(lighterCopies, transcode);

  // Before anything is claimed: a paused worker that had already taken an asset
  // would hold the claim until the stale window let somebody else have it.
  if (await isPaused(WORKER_ID)) {
    await writeHeartbeat(result, rules, "paused");
    return result;
  }

  const assets = await assetsCollection();
  const storage = getMediaStorage();

  for (let taken = 0; taken < limit; taken += 1) {
    const asset = await claimNext();
    if (!asset) break;
    result.claimed += 1;

    if (!transcode) {
      // Transcoding is off (D162), so nothing is made, and what was queued
      // before it was turned off is finished here without ffmpeg. A master that
      // plays was waiting only for its lighter copies. One that does not is
      // streamed as it was uploaded from now on, as an upload is while the
      // switch is off — unless it has a copy already, which goes on playing.
      await assets.updateOne(
        { _id: asset._id },
        {
          $set: {
            renditionStatus: "done",
            renditionClaimedAt: null,
            ...((asset.renditions ?? []).length === 0 ? { originalPlayable: true } : {}),
          },
        },
      );
      result.skipped += 1;
      continue;
    }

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
    const stopKeepingAlive = keepEncodeAlive(
      asset._id,
      () => writeHeartbeat(result, rules),
      options.keepAliveMs,
    );

    try {
      await mkdir(path.dirname(storage.resolvePath(keyFor(plans[0].height))), { recursive: true });

      const produced = await generateRenditions({
        sourcePath: storage.resolvePath(asset.storageKey),
        outputPathFor: (height) => storage.resolvePath(keyFor(height)),
        plans,
        timeoutMs: (options.timeoutFor ?? encodeTimeoutMs)(asset.durationMs ?? null),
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
    } finally {
      stopKeepingAlive();
    }
  }

  await writeHeartbeat(result, rules);
  return result;
}
