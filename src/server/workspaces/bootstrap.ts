import "server-only";
import { ObjectId } from "mongodb";
import {
  workspaceMembersCollection,
  workspacesCollection,
  type WorkspaceDocument,
} from "@/server/db/collections";
import { logger } from "@/lib/logger";

/**
 * Every user owns exactly one personal workspace, created on first sign-up.
 * The MVP has no invitations, so this is the only place memberships appear.
 */

const SLUG_MAX_LENGTH = 40;

export function slugifyWorkspaceName(name: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX_LENGTH);
  return base || "workspace";
}

/** Appends a numeric suffix until the slug is free. */
async function allocateSlug(preferred: string): Promise<string> {
  const workspaces = await workspacesCollection();
  const base = slugifyWorkspaceName(preferred);
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const candidate = attempt === 0 ? base : `${base}-${attempt + 1}`;
    const existing = await workspaces.findOne({ slug: candidate }, { projection: { _id: 1 } });
    if (!existing) return candidate;
  }
  return `${base}-${new ObjectId().toHexString().slice(-6)}`;
}

export interface BootstrapUser {
  id: string;
  name?: string | null;
  email?: string | null;
}

function displayNameFor(user: BootstrapUser): string {
  const name = user.name?.trim();
  if (name) return `${name}'s Account`;
  const local = user.email?.split("@")[0]?.trim();
  return local ? `${local}'s Account` : "My Account";
}

/**
 * Idempotent: returns the existing workspace when the user already owns one,
 * so a retried sign-up or a hook firing twice cannot create duplicates.
 */
export async function ensureWorkspaceForUser(user: BootstrapUser): Promise<WorkspaceDocument> {
  const workspaces = await workspacesCollection();
  const members = await workspaceMembersCollection();

  const existing = await workspaces.findOne({ ownerId: user.id }, { sort: { createdAt: 1 } });
  if (existing) {
    await members.updateOne(
      { workspaceId: existing._id, userId: user.id },
      {
        $setOnInsert: {
          workspaceId: existing._id,
          userId: user.id,
          role: "workspace_owner" as const,
          createdAt: new Date(),
        },
        $set: { updatedAt: new Date() },
      },
      { upsert: true },
    );
    return existing;
  }

  const now = new Date();
  const name = displayNameFor(user);
  const workspace: WorkspaceDocument = {
    _id: new ObjectId(),
    name,
    slug: await allocateSlug(name),
    ownerId: user.id,
    createdAt: now,
    updatedAt: now,
  };

  await workspaces.insertOne(workspace);
  await members.insertOne({
    _id: new ObjectId(),
    workspaceId: workspace._id,
    userId: user.id,
    role: "workspace_owner",
    createdAt: now,
    updatedAt: now,
  });

  logger.info({
    action: "workspace.bootstrap",
    resourceId: workspace._id.toHexString(),
    userId: user.id,
  });

  return workspace;
}
