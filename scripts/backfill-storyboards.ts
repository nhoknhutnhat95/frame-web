import { config } from "dotenv";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { assetsCollection } from "@/server/db/collections";
import { closeMongoClient } from "@/server/db/mongodb";
import { getMediaStorage } from "@/server/storage/local-media-storage";
import { storyboardKey as buildStoryboardKey } from "@/server/storage/paths";
import { generateStoryboard } from "@/server/video/storyboard";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

/**
 * Builds the scrubbing storyboard for versions uploaded before it existed.
 *
 * Safe to stop and re-run: it only looks at versions that have none, so a
 * second run picks up where the first left off. A version whose source file is
 * missing or whose ffmpeg run fails is counted and skipped rather than
 * stopping the sweep — one unreadable file should not hold up the rest.
 *
 *   pnpm backfill:storyboards            # every version missing one
 *   pnpm backfill:storyboards --limit 20 # a first batch, to see the cost
 */
async function main() {
  const limitFlag = process.argv.indexOf("--limit");
  const limit = limitFlag > -1 ? Number(process.argv[limitFlag + 1]) : Number.POSITIVE_INFINITY;

  const assets = await assetsCollection();
  const storage = getMediaStorage();

  const pending = await assets
    .find({
      status: "ready",
      storageKey: { $ne: null },
      durationMs: { $gt: 0 },
      // Audio has a duration too, and no frames to strip. Without this the
      // backfill would spend a minute per voiceover asking ffmpeg for pictures
      // that are not there. Rows from before `kind` existed are all video.
      $and: [{ $or: [{ kind: "video" }, { kind: { $exists: false } }, { kind: null }] }],
      $or: [{ storyboardKey: { $exists: false } }, { storyboardKey: null }],
    })
    .sort({ createdAt: 1 })
    .toArray();

  const todo = pending.slice(0, Number.isFinite(limit) ? limit : pending.length);
  console.log(
    `${pending.length} version${pending.length === 1 ? "" : "s"} without a storyboard` +
      (todo.length < pending.length ? `, taking ${todo.length}` : ""),
  );

  let built = 0;
  let skipped = 0;

  for (const asset of todo) {
    const label = `${asset.displayName} (${asset._id.toHexString()})`;
    const started = Date.now();

    try {
      const storyboardStorageKey = buildStoryboardKey(
        asset.workspaceId.toHexString(),
        asset.projectId.toHexString(),
        asset._id.toHexString(),
      );
      const outputPath = storage.resolvePath(storyboardStorageKey);
      await mkdir(path.dirname(outputPath), { recursive: true });

      const storyboard = await generateStoryboard({
        sourcePath: storage.resolvePath(asset.storageKey!),
        outputPath,
        durationMs: asset.durationMs,
      });

      if (!storyboard) {
        skipped += 1;
        console.log(`  skipped  ${label}`);
        continue;
      }

      await assets.updateOne(
        { _id: asset._id },
        { $set: { storyboardKey: storyboardStorageKey, storyboard, updatedAt: new Date() } },
      );
      built += 1;
      console.log(`  built    ${label} — ${storyboard.count} frames in ${Date.now() - started}ms`);
    } catch (error) {
      skipped += 1;
      console.log(`  failed   ${label}: ${error instanceof Error ? error.message : error}`);
    }
  }

  console.log(`\nBuilt ${built}, skipped ${skipped}.`);
  await closeMongoClient();
}

main().catch(async (error) => {
  console.error("Backfill failed:", error instanceof Error ? error.message : error);
  await closeMongoClient().catch(() => undefined);
  process.exit(1);
});
