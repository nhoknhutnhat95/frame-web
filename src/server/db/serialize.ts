import "server-only";
import type { ObjectId } from "mongodb";
import type {
  AssetDocument,
  CommentDocument,
  ProjectDocument,
  ShareLinkDocument,
} from "@/server/db/collections";
import type { AssetDto, CommentDto, ProjectDto, ShareLinkDto } from "@/types/dto";
import { mediaKindOf } from "@/lib/media-kind";
import { reportedRenditionStatus } from "@/server/video/rendition-claim";

/**
 * Document to DTO conversion.
 *
 * This is the boundary that keeps storageKey, tokenHash and raw ObjectIds from
 * reaching the browser.
 */

export const idToString = (id: ObjectId): string => id.toHexString();
export const dateToIso = (date: Date): string => date.toISOString();
export const nullableDate = (date: Date | null): string | null =>
  date ? date.toISOString() : null;

export function serializeProject(
  project: ProjectDocument,
  extra: {
    assetCount?: number;
    coverAssetId?: ObjectId | null;
    canEdit?: boolean;
    canDelete?: boolean;
    isClientProject?: boolean;
  } = {},
): ProjectDto {
  const coverId = extra.coverAssetId ?? project.coverAssetId;
  return {
    id: idToString(project._id),
    name: project.name,
    description: project.description,
    status: project.status,
    accent: project.accent,
    assetCount: extra.assetCount ?? 0,
    // Absent means no, so a caller that does not know who is looking cannot
    // accidentally offer the edit and delete controls to everyone.
    canEdit: extra.canEdit ?? false,
    canDelete: extra.canDelete ?? false,
    isClientProject: extra.isClientProject ?? false,
    coverPosterUrl: coverId ? `/api/assets/${idToString(coverId)}/poster` : null,
    defaultInternalReviewerIds: project.defaultInternalReviewerIds ?? [],
    defaultClientReviewerIds: project.defaultClientReviewerIds ?? [],
    createdAt: dateToIso(project.createdAt),
    updatedAt: dateToIso(project.updatedAt),
    archivedAt: nullableDate(project.archivedAt),
  };
}

export function serializeAsset(
  asset: AssetDocument,
  extra: { uploadedByName?: string | null } = {},
): AssetDto {
  const id = idToString(asset._id);
  return {
    id,
    projectId: idToString(asset.projectId),
    displayName: asset.displayName,
    originalName: asset.originalName,
    extension: asset.safeExtension,
    mimeType: asset.mimeType,
    kind: mediaKindOf(asset),
    byteSize: asset.byteSize,
    sha256: asset.sha256,

    status: asset.status,
    errorCode: asset.errorCode,
    errorMessage: asset.errorMessage,

    durationMs: asset.durationMs,
    width: asset.width,
    height: asset.height,
    fps: asset.fps,
    isVariableFrameRate: asset.isVariableFrameRate,
    videoCodec: asset.videoCodec,
    audioCodec: asset.audioCodec,
    hasAudio: asset.hasAudio,
    originalPlayable: asset.originalPlayable ?? true,

    posterUrl: asset.posterKey ? `/api/assets/${id}/poster` : null,
    renditions: (asset.renditions ?? []).map((rendition) => ({
      height: rendition.height,
      width: rendition.width,
      byteSize: rendition.byteSize,
      url: `/api/assets/${id}/stream?height=${rendition.height}`,
    })),
    // "running" only while the worker keeps renewing its claim; see rendition-claim.
    renditionStatus: reportedRenditionStatus(asset),
    renditionQueuedAt: asset.renditionQueuedAt ? dateToIso(asset.renditionQueuedAt) : null,
    waveform:
      asset.waveformKey && asset.waveform
        ? { url: `/api/assets/${id}/waveform`, ...asset.waveform }
        : null,
    scriptAssetId: asset.scriptAssetId ? idToString(asset.scriptAssetId) : null,
    streamUrl: asset.status === "ready" ? `/api/assets/${id}/stream` : null,

    uploadedBy: asset.uploadedBy,
    uploadedByName: extra.uploadedByName ?? null,
    createdAt: dateToIso(asset.createdAt),
    updatedAt: dateToIso(asset.updatedAt),
  };
}

/**
 * What the viewer may do with a comment, resolved from capabilities before
 * serialisation. Expressed as plain booleans so this layer stays independent of
 * the role model.
 */
export interface CommentViewer {
  userId: string | null;
  /** May act on any comment in the project (a project admin). */
  canModerate: boolean;
  /** May write comments at all, and so may act on their own. */
  canComment: boolean;
}

export function serializeComment(
  comment: CommentDocument,
  viewer: CommentViewer,
  authorNames: Map<string, string> = new Map(),
): CommentDto {
  const isOwn =
    comment.author.type === "user" &&
    viewer.userId != null &&
    comment.author.userId === viewer.userId;

  const authorName =
    comment.author.type === "guest"
      ? comment.author.name
      : (authorNames.get(comment.author.userId) ?? "Unknown user");

  return {
    id: idToString(comment._id),
    assetId: idToString(comment.assetId),
    author: {
      type: comment.author.type,
      id: comment.author.type === "user" ? comment.author.userId : null,
      name: authorName,
    },
    body: comment.body,
    timeMs: comment.timeMs,
    textAnchor: comment.textAnchor ?? null,
    audience: comment.audience,
    status: comment.status,
    annotation: comment.annotation,
    createdAt: dateToIso(comment.createdAt),
    updatedAt: dateToIso(comment.updatedAt),
    editedAt: nullableDate(comment.editedAt),
    resolvedAt: nullableDate(comment.resolvedAt),
    // Moderators act on anything; everyone else only on their own comment, and
    // only if they may comment at all.
    canEdit: viewer.canModerate || (isOwn && viewer.canComment),
    canDelete: viewer.canModerate || (isOwn && viewer.canComment),
    canResolve: viewer.canModerate || (isOwn && viewer.canComment),
  };
}

/** Builds a comment viewer from a resolved permission context. */
export function commentViewerFor(context: {
  user?: { id: string };
  capabilities: Set<import("@/server/permissions/role-definitions").Capability>;
}): CommentViewer {
  return {
    userId: context.user?.id ?? null,
    canModerate: context.capabilities.has("comment.moderateAny"),
    canComment:
      context.capabilities.has("comment.internal") || context.capabilities.has("comment.client"),
  };
}

export function serializeShareLink(link: ShareLinkDocument, now = new Date()): ShareLinkDto {
  const expired = link.expiresAt != null && link.expiresAt.getTime() <= now.getTime();
  return {
    id: idToString(link._id),
    assetId: idToString(link.assetId),
    permission: link.permission,
    expiresAt: nullableDate(link.expiresAt),
    revokedAt: nullableDate(link.revokedAt),
    createdAt: dateToIso(link.createdAt),
    isActive: link.revokedAt == null && !expired,
  };
}
