import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { config } from "dotenv";
import { ObjectId } from "mongodb";
import {
  assetsCollection,
  uploadSessionsCollection,
  videosCollection,
} from "@/server/db/collections";
import { ERROR_CODES } from "@/lib/errors";
import { closeMongoClient } from "@/server/db/mongodb";
import { getMediaStorage, storageRoot } from "@/server/storage/local-media-storage";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

/**
 * Removes what an abandoned upload leaves behind.
 *
 * MongoDB's TTL index expires the session documents on its own; this reclaims
 * the disk they left behind, plus any chunk directory with no session at all.
 *
 * It also closes off the two states that otherwise sit in the project grid
 * saying "Processing…" for ever, because nothing was ever coming: a version
 * stuck part-way through assembly or probing, and a video whose first upload
 * never produced one. Safe to run on a daily schedule.
 */

const ORPHAN_AGE_MS = 24 * 60 * 60 * 1000;
/** How long a version may sit mid-processing before it is called a failure. */
const STUCK_AGE_MS = 60 * 60 * 1000;

async function main() {
  const sessions = await uploadSessionsCollection();
  const storage = getMediaStorage();
  const now = new Date();

  // 1. Sessions past their expiry that were never finished.
  const expired = await sessions
    .find({
      expiresAt: { $lte: now },
      status: { $nin: ["completed", "cancelled"] },
    })
    .toArray();

  for (const session of expired) {
    const uploadId = session._id.toHexString();
    await storage.deleteUploadSession(uploadId);
    await sessions.updateOne({ _id: session._id }, { $set: { status: "expired", updatedAt: now } });
  }

  // 2. Chunk directories on disk with no live session behind them.
  const tmpRoot = path.join(storageRoot(), "tmp", "uploads");
  let orphanCount = 0;
  let directories: string[] = [];
  try {
    directories = await readdir(tmpRoot);
  } catch {
    directories = [];
  }

  for (const entry of directories) {
    if (!/^[0-9a-f]{24}$/i.test(entry)) continue;

    const live = await sessions.findOne({
      _id: ObjectId.createFromHexString(entry),
      status: { $in: ["created", "uploading", "assembling"] },
    });
    if (live) continue;

    // Give an in-flight upload whose session row is not yet visible some grace.
    const info = await stat(path.join(tmpRoot, entry)).catch(() => null);
    if (info && now.getTime() - info.mtimeMs < ORPHAN_AGE_MS) continue;

    await storage.deleteUploadSession(entry);
    orphanCount += 1;
  }

  // 3. Versions stuck part-way through. Processing happens inline, so nothing
  // resumes one of these: whichever request was doing the work is long gone.
  const assets = await assetsCollection();
  const stuck = await assets.updateMany(
    {
      status: { $in: ["uploading", "assembling", "processing"] },
      updatedAt: { $lte: new Date(now.getTime() - STUCK_AGE_MS) },
    },
    {
      $set: {
        status: "error" as const,
        errorCode: ERROR_CODES.ASSET_NOT_READY,
        errorMessage: "Processing stopped before it finished. Upload the file again.",
        updatedAt: now,
      },
    },
  );

  // 4. Videos whose first upload never produced a version. Only the ones with
  // no versions at all, so a video that lost a later upload keeps its history.
  const videos = await videosCollection();
  const empties = await videos
    .find({
      currentAssetId: null,
      createdAt: { $lte: new Date(now.getTime() - STUCK_AGE_MS) },
    })
    .toArray();

  let discarded = 0;
  for (const video of empties) {
    if ((await assets.countDocuments({ videoId: video._id })) > 0) continue;
    await videos.deleteOne({ _id: video._id, currentAssetId: null });
    discarded += 1;
  }

  console.log(`Expired ${expired.length} upload session(s).`);
  console.log(`Removed ${orphanCount} orphaned chunk director(ies).`);
  console.log(`Failed ${stuck.modifiedCount} version(s) stuck mid-processing.`);
  console.log(`Discarded ${discarded} video(s) that never received one.`);
  await closeMongoClient();
}

main().catch(async (error) => {
  console.error("Cleanup failed:", error instanceof Error ? error.message : error);
  await closeMongoClient().catch(() => undefined);
  process.exit(1);
});
