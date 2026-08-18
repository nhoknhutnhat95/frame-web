import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { config } from "dotenv";
import { ObjectId } from "mongodb";
import { assetsCollection } from "@/server/db/collections";
import { closeMongoClient } from "@/server/db/mongodb";
import { storageRoot } from "@/server/storage/local-media-storage";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

/**
 * Reconciles the database against the media directory in both directions:
 *
 * - asset directories on disk with no matching database row (left behind when
 *   a delete succeeded in Mongo but the filesystem removal failed)
 * - assets marked ready whose file is gone, which are flagged so the UI can
 *   explain the problem instead of serving a broken player
 *
 * Pass --apply to delete orphaned directories; the default is a dry run.
 */

const APPLY = process.argv.includes("--apply");

async function listDirectories(target: string): Promise<string[]> {
  try {
    const entries = await readdir(target, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return [];
  }
}

async function main() {
  const assets = await assetsCollection();
  const root = storageRoot();

  const knownAssetIds = new Set(
    (await assets.find({}, { projection: { _id: 1 } }).toArray()).map((asset) =>
      asset._id.toHexString(),
    ),
  );

  const orphans: string[] = [];
  const workspacesDir = path.join(root, "workspaces");

  for (const workspaceId of await listDirectories(workspacesDir)) {
    const projectsDir = path.join(workspacesDir, workspaceId, "projects");
    for (const projectId of await listDirectories(projectsDir)) {
      const assetsDir = path.join(projectsDir, projectId, "assets");
      for (const assetId of await listDirectories(assetsDir)) {
        if (knownAssetIds.has(assetId.toLowerCase())) continue;
        orphans.push(path.join(assetsDir, assetId));
      }
    }
  }

  // Assets whose media file has vanished from disk.
  const missing: string[] = [];
  const readyAssets = await assets.find({ status: "ready", storageKey: { $ne: null } }).toArray();
  for (const asset of readyAssets) {
    if (!asset.storageKey) continue;
    const absolute = path.join(root, ...asset.storageKey.split("/"));
    try {
      await readdir(path.dirname(absolute));
      const { access } = await import("node:fs/promises");
      await access(absolute);
    } catch {
      missing.push(asset._id.toHexString());
    }
  }

  console.log(`Orphaned asset directories: ${orphans.length}`);
  for (const orphan of orphans) console.log(`  ${path.relative(root, orphan)}`);

  console.log(`Ready assets with a missing file: ${missing.length}`);
  for (const id of missing) console.log(`  ${id}`);

  if (APPLY) {
    for (const orphan of orphans) await rm(orphan, { recursive: true, force: true });
    if (missing.length > 0) {
      await assets.updateMany(
        { _id: { $in: missing.map((id) => ObjectId.createFromHexString(id)) } },
        {
          $set: {
            status: "error",
            errorCode: "STORAGE_FILE_MISSING",
            errorMessage: "The video file is no longer available on the server.",
            updatedAt: new Date(),
          },
        },
      );
    }
    console.log("Applied changes.");
  } else {
    console.log("Dry run. Re-run with --apply to make these changes.");
  }

  await closeMongoClient();
}

main().catch(async (error) => {
  console.error("Reconcile failed:", error instanceof Error ? error.message : error);
  await closeMongoClient().catch(() => undefined);
  process.exit(1);
});
