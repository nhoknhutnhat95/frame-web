import { config } from "dotenv";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { TRANSCODABLE_VIDEO_CODECS } from "@/lib/constants";
import { ERROR_CODES } from "@/lib/errors";
import { assetsCollection } from "@/server/db/collections";
import { closeMongoClient } from "@/server/db/mongodb";
import { getMediaStorage } from "@/server/storage/local-media-storage";
import {
  posterKey as buildPosterKey,
  storyboardKey as buildStoryboardKey,
} from "@/server/storage/paths";
import { generatePoster } from "@/server/video/poster";
import { generateStoryboard } from "@/server/video/storyboard";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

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
 * Safe to stop and re-run: it only looks at versions still marked with the
 * codec refusal, so a second run picks up where the first left off. A version
 * whose source file is missing is counted and skipped rather than stopping the
 * sweep.
 *
 *   pnpm backfill:transcodable            # every refused version it can rescue
 *   pnpm backfill:transcodable --limit 5  # a first batch, to see the cost
 */
async function main() {
  const limitFlag = process.argv.indexOf("--limit");
  const limit = limitFlag > -1 ? Number(process.argv[limitFlag + 1]) : Number.POSITIVE_INFINITY;

  const assets = await assetsCollection();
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

  const todo = refused.slice(0, Number.isFinite(limit) ? limit : refused.length);
  console.log(
    `${refused.length} version${refused.length === 1 ? "" : "s"} refused for a codec the worker reads` +
      (todo.length < refused.length ? `, taking ${todo.length}` : ""),
  );

  let readied = 0;
  let skipped = 0;

  for (const asset of todo) {
    const label = `${asset.displayName} (${asset._id.toHexString()})`;
    const projectId = asset.projectId.toHexString();
    const assetId = asset._id.toHexString();
    const sourcePath = storage.resolvePath(asset.storageKey!);

    if (!(await storage.exists(asset.storageKey!))) {
      console.log(`  skip  ${label}: source file is missing`);
      skipped += 1;
      continue;
    }

    try {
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

      readied += 1;
      console.log(`  ready ${label}: queued for the worker`);
    } catch (error) {
      skipped += 1;
      console.log(`  skip  ${label}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  console.log(`Readied ${readied}, skipped ${skipped}. The transcode worker makes the copies.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closeMongoClient());
