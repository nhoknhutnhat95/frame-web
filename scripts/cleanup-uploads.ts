import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { config } from "dotenv";
import { ObjectId } from "mongodb";
import { uploadSessionsCollection } from "@/server/db/collections";
import { closeMongoClient } from "@/server/db/mongodb";
import { getMediaStorage, storageRoot } from "@/server/storage/local-media-storage";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

/**
 * Removes abandoned upload sessions and their chunk directories.
 *
 * MongoDB's TTL index expires the session documents on its own; this reclaims
 * the disk they left behind, plus any chunk directory with no session at all.
 * Safe to run on a daily schedule.
 */

const ORPHAN_AGE_MS = 24 * 60 * 60 * 1000;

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
    await sessions.updateOne(
      { _id: session._id },
      { $set: { status: "expired", updatedAt: now } },
    );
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

  console.log(`Expired ${expired.length} upload session(s).`);
  console.log(`Removed ${orphanCount} orphaned chunk director(ies).`);
  await closeMongoClient();
}

main().catch(async (error) => {
  console.error("Cleanup failed:", error instanceof Error ? error.message : error);
  await closeMongoClient().catch(() => undefined);
  process.exit(1);
});
