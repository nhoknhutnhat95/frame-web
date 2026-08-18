import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { ObjectId } from "mongodb";
import { AppError, ERROR_CODES, notFound } from "@/lib/errors";
import { logger } from "@/lib/logger";
import {
  assetsCollection,
  projectsCollection,
  shareLinksCollection,
  type AssetDocument,
  type ProjectDocument,
  type SharePermission,
  type ShareLinkDocument,
} from "@/server/db/collections";
import { idToString, serializeShareLink } from "@/server/db/serialize";
import type { CreatedShareLinkDto, ShareLinkDto } from "@/types/dto";

/**
 * Public share links.
 *
 * The raw token exists only in the creation response and in the URL the user
 * copies. MongoDB stores nothing but its SHA-256, so a database leak cannot be
 * turned into working links, and tokens are never logged.
 */

const TOKEN_BYTES = 32;

export function generateShareToken(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

export function hashShareToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Constant-time comparison, so timing cannot be used to probe tokens. */
export function shareTokenMatches(token: string, storedHash: string): boolean {
  const candidate = Buffer.from(hashShareToken(token), "hex");
  let stored: Buffer;
  try {
    stored = Buffer.from(storedHash, "hex");
  } catch {
    return false;
  }
  if (candidate.length !== stored.length) return false;
  return timingSafeEqual(candidate, stored);
}

export function isShareLinkUsable(link: ShareLinkDocument, now = new Date()): boolean {
  if (link.revokedAt != null) return false;
  if (link.expiresAt != null && link.expiresAt.getTime() <= now.getTime()) return false;
  return true;
}

export interface CreateShareLinkInput {
  asset: AssetDocument;
  permission: SharePermission;
  expiresAt: Date | null;
  createdBy: string;
  appUrl: string;
}

export async function createShareLink(
  input: CreateShareLinkInput,
): Promise<CreatedShareLinkDto> {
  const token = generateShareToken();
  const now = new Date();

  const document: ShareLinkDocument = {
    _id: new ObjectId(),
    workspaceId: input.asset.workspaceId,
    projectId: input.asset.projectId,
    assetId: input.asset._id,
    createdBy: input.createdBy,
    tokenHash: hashShareToken(token),
    permission: input.permission,
    expiresAt: input.expiresAt,
    revokedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  const links = await shareLinksCollection();
  await links.insertOne(document);

  // Deliberately logs the link id, never the token.
  logger.info({
    action: "share.create",
    resourceId: idToString(document._id),
    userId: input.createdBy,
    permission: input.permission,
  });

  return {
    ...serializeShareLink(document, now),
    token,
    url: `${input.appUrl.replace(/\/+$/, "")}/review/${token}`,
  };
}

export async function listShareLinks(assetId: ObjectId): Promise<ShareLinkDto[]> {
  const links = await shareLinksCollection();
  const documents = await links
    .find({ assetId, revokedAt: null })
    .sort({ createdAt: -1 })
    .limit(50)
    .toArray();
  const now = new Date();
  return documents.map((link) => serializeShareLink(link, now));
}

export async function revokeShareLink(shareLinkId: ObjectId, actorId: string): Promise<void> {
  const links = await shareLinksCollection();
  const now = new Date();
  const result = await links.findOneAndUpdate(
    { _id: shareLinkId, revokedAt: null },
    { $set: { revokedAt: now, updatedAt: now } },
    { returnDocument: "after" },
  );
  if (!result) throw notFound(ERROR_CODES.SHARE_LINK_NOT_FOUND, "Share link not found");

  logger.info({ action: "share.revoke", resourceId: idToString(shareLinkId), userId: actorId });
}

export interface PublicReviewAccess {
  link: ShareLinkDocument;
  asset: AssetDocument;
  project: ProjectDocument;
  permission: SharePermission;
}

/**
 * Resolves a raw token to the single asset it grants access to.
 *
 * A revoked link reports 410 so the recipient learns it was withdrawn; an
 * unknown token reports 404 and reveals nothing.
 */
export async function resolvePublicReviewAccess(token: string): Promise<PublicReviewAccess> {
  const links = await shareLinksCollection();
  const link = await links.findOne({ tokenHash: hashShareToken(token) });

  if (!link || !shareTokenMatches(token, link.tokenHash)) {
    throw notFound(ERROR_CODES.SHARE_LINK_NOT_FOUND, "This link is not valid");
  }

  if (link.revokedAt != null) {
    throw new AppError(ERROR_CODES.SHARE_LINK_REVOKED, "This link has been revoked", 410);
  }
  if (link.expiresAt != null && link.expiresAt.getTime() <= Date.now()) {
    throw new AppError(ERROR_CODES.SHARE_LINK_EXPIRED, "This link has expired", 410);
  }

  const assets = await assetsCollection();
  const asset = await assets.findOne({ _id: link.assetId, status: { $ne: "deleted" } });
  if (!asset) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "This video is no longer available");

  const projects = await projectsCollection();
  const project = await projects.findOne({ _id: link.projectId });
  if (!project) throw notFound(ERROR_CODES.PROJECT_NOT_FOUND, "This project is no longer available");

  return { link, asset, project, permission: link.permission };
}
