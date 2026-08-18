import "server-only";
import type { Db } from "mongodb";
import { COLLECTION_NAMES } from "@/server/db/collections";
import { getDb } from "@/server/db/mongodb";

/**
 * Index definitions, applied by `pnpm db:indexes` and by the seed script.
 * `createIndex` is idempotent, so running this repeatedly is safe.
 */
export async function createIndexes(database?: Db): Promise<string[]> {
  const db = database ?? (await getDb());
  const created: string[] = [];

  const record = async (name: string, run: () => Promise<string>) => {
    await run();
    created.push(name);
  };

  const workspaces = db.collection(COLLECTION_NAMES.workspaces);
  await record("workspaces.slug", () => workspaces.createIndex({ slug: 1 }, { unique: true }));
  await record("workspaces.owner", () => workspaces.createIndex({ ownerId: 1, updatedAt: -1 }));

  const members = db.collection(COLLECTION_NAMES.workspaceMembers);
  await record("workspace_members.unique", () =>
    members.createIndex({ workspaceId: 1, userId: 1 }, { unique: true }),
  );
  await record("workspace_members.byUser", () =>
    members.createIndex({ userId: 1, updatedAt: -1 }),
  );

  const projects = db.collection(COLLECTION_NAMES.projects);
  await record("projects.listing", () =>
    projects.createIndex({ workspaceId: 1, status: 1, updatedAt: -1 }),
  );
  await record("projects.text", () =>
    projects.createIndex(
      { name: "text", description: "text" },
      { name: "projects_text", weights: { name: 10, description: 3 } },
    ),
  );

  const assets = db.collection(COLLECTION_NAMES.assets);
  await record("assets.byProject", () =>
    assets.createIndex({ projectId: 1, status: 1, updatedAt: -1 }),
  );
  await record("assets.byWorkspace", () => assets.createIndex({ workspaceId: 1, updatedAt: -1 }));
  await record("assets.text", () =>
    assets.createIndex(
      { displayName: "text", originalName: "text" },
      { name: "assets_text", weights: { displayName: 10, originalName: 5 } },
    ),
  );

  const uploads = db.collection(COLLECTION_NAMES.uploadSessions);
  // TTL cleanup: Mongo removes abandoned sessions once they pass expiresAt.
  await record("upload_sessions.ttl", () =>
    uploads.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
  );
  await record("upload_sessions.byAsset", () => uploads.createIndex({ assetId: 1 }));
  await record("upload_sessions.byUser", () =>
    uploads.createIndex({ userId: 1, status: 1, updatedAt: -1 }),
  );

  const comments = db.collection(COLLECTION_NAMES.comments);
  await record("comments.timeline", () =>
    comments.createIndex({ assetId: 1, timeMs: 1, createdAt: 1 }),
  );
  await record("comments.byStatus", () =>
    comments.createIndex({ assetId: 1, status: 1, updatedAt: -1 }),
  );
  await record("comments.byAuthor", () =>
    comments.createIndex({ "author.userId": 1, updatedAt: -1 }),
  );

  const shareLinks = db.collection(COLLECTION_NAMES.shareLinks);
  await record("share_links.tokenHash", () =>
    shareLinks.createIndex({ tokenHash: 1 }, { unique: true }),
  );
  await record("share_links.byAsset", () =>
    shareLinks.createIndex({ assetId: 1, revokedAt: 1, updatedAt: -1 }),
  );

  return created;
}
