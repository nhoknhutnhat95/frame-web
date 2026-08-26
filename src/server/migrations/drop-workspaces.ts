import "server-only";
import { ObjectId } from "mongodb";
import { getDb } from "@/server/db/mongodb";
import { logger } from "@/lib/logger";
import { mkdir, rename } from "node:fs/promises";
import path from "node:path";
import { getMediaStorage } from "@/server/storage/local-media-storage";

/**
 * Removes the workspace layer from a database that still has one.
 *
 * The project is the top of the tree now. Three things have to happen in this
 * order, and the first is the one that matters: a workspace administrator held
 * every project inside their workspace *without* a `project_members` row, so
 * dropping the layer first would lock them out of their own work. Their access
 * is written down as real membership before anything is deleted.
 */

export interface DropWorkspacesReport {
  adminsMaterialised: number;
  fieldsUnset: Record<string, number>;
  filesMoved: number;
  collectionsDropped: string[];
}

const SCOPED_COLLECTIONS = [
  "projects",
  "assets",
  "upload_sessions",
  "comments",
  "share_links",
  "project_members",
  "project_invitations",
  "videos",
  "client_review_requests",
  "review_decisions",
  "feedback_resolutions",
  "tags",
  "activity_logs",
  "notifications",
  "notification_preferences",
  "folders",
  "ratings",
];

const ADMIN_ROLES = ["workspace_owner", "workspace_admin", "owner"];

export async function dropWorkspaces(): Promise<DropWorkspacesReport> {
  const db = await getDb();
  const report: DropWorkspacesReport = {
    adminsMaterialised: 0,
    fieldsUnset: {},
    filesMoved: 0,
    collectionsDropped: [],
  };

  const names = new Set((await db.listCollections().toArray()).map((entry) => entry.name));

  // 1. Implicit access becomes explicit, before the evidence for it is deleted.
  if (names.has("workspace_members")) {
    const admins = await db
      .collection("workspace_members")
      .find({ role: { $in: ADMIN_ROLES } })
      .toArray();

    const projects = db.collection("projects");
    const members = db.collection("project_members");
    const now = new Date();

    for (const admin of admins) {
      const owned = await projects
        .find({ workspaceId: admin.workspaceId }, { projection: { _id: 1 } })
        .toArray();

      for (const project of owned) {
        const result = await members.updateOne(
          { projectId: project._id, userId: admin.userId },
          {
            $setOnInsert: {
              _id: new ObjectId(),
              projectId: project._id,
              userId: admin.userId,
              roles: ["project_admin"],
              status: "active",
              invitedBy: admin.userId,
              createdAt: now,
              updatedAt: now,
            },
          },
          { upsert: true },
        );
        if (result.upsertedCount > 0) report.adminsMaterialised += 1;
      }
    }
  }

  // 2. Files move out from under the workspace directory, and the keys that
  //    point at them move with them. A key that still says `workspaces/...`
  //    after this would resolve to nothing.
  report.filesMoved = await moveStorage(db);

  // 3. The field goes everywhere it appears.
  for (const name of SCOPED_COLLECTIONS) {
    if (!names.has(name)) continue;
    const result = await db
      .collection(name)
      .updateMany({ workspaceId: { $exists: true } }, { $unset: { workspaceId: "" } });
    if (result.modifiedCount > 0) report.fieldsUnset[name] = result.modifiedCount;
  }

  for (const name of ["workspaces", "workspace_members"]) {
    if (!names.has(name)) continue;
    await db.collection(name).drop();
    report.collectionsDropped.push(name);
  }

  logger.info({
    action: "migration.drop_workspaces",
    resultCode: "done",
    adminsMaterialised: report.adminsMaterialised,
    filesMoved: report.filesMoved,
  });

  return report;
}

/**
 * `workspaces/{w}/projects/{p}/...` becomes `projects/{p}/...`, keys included.
 *
 * The whole asset directory moves, not a list of known keys. Renditions live
 * beside the original under names this migration has no reason to know, and
 * moving four named files left them behind in a directory nothing points at.
 */
async function moveStorage(db: Awaited<ReturnType<typeof getDb>>): Promise<number> {
  const storage = getMediaStorage();
  const assets = db.collection("assets");
  const shorten = (key: string) => key.split("/").slice(2).join("/");

  let moved = 0;
  const rows = await assets.find({ storageKey: { $regex: "^workspaces/" } }).toArray();

  for (const row of rows) {
    const from = path.dirname(storage.resolvePath(row.storageKey as string));
    const to = path.dirname(storage.resolvePath(shorten(row.storageKey as string)));

    try {
      await mkdir(path.dirname(to), { recursive: true });
      await rename(from, to);
      moved += 1;
    } catch {
      // A directory that is already gone is not a reason to abandon the
      // migration; `reconcile:storage` reports orphans separately.
    }

    const updates: Record<string, unknown> = {};
    for (const field of ["storageKey", "posterKey", "storyboardKey", "waveformKey"]) {
      const key = row[field];
      if (typeof key === "string" && key.startsWith("workspaces/")) updates[field] = shorten(key);
    }

    // Renditions carry their own keys, one per height.
    if (Array.isArray(row.renditions)) {
      updates.renditions = row.renditions.map((rendition: { storageKey: string }) =>
        typeof rendition.storageKey === "string" && rendition.storageKey.startsWith("workspaces/")
          ? { ...rendition, storageKey: shorten(rendition.storageKey) }
          : rendition,
      );
    }

    if (Object.keys(updates).length > 0) {
      await assets.updateOne({ _id: row._id }, { $set: updates });
    }
  }

  return moved;
}
