import "server-only";
import type { Collection, ObjectId } from "mongodb";
import { getDb } from "@/server/db/mongodb";
import type { Annotation } from "@/schemas/annotation";
import type { ProjectAccent } from "@/lib/constants";

/** Document shapes as stored. All timestamps are UTC `Date` values. */

export type WorkspaceRole = "owner" | "editor" | "commenter" | "viewer";

export interface WorkspaceDocument {
  _id: ObjectId;
  name: string;
  slug: string;
  ownerId: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface WorkspaceMemberDocument {
  _id: ObjectId;
  workspaceId: ObjectId;
  userId: string;
  role: WorkspaceRole;
  createdAt: Date;
  updatedAt: Date;
}

export type ProjectStatus = "active" | "archived";

export interface ProjectDocument {
  _id: ObjectId;
  workspaceId: ObjectId;
  name: string;
  description: string;
  status: ProjectStatus;
  accent: ProjectAccent;
  coverAssetId: ObjectId | null;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
  archivedAt: Date | null;
}

export type AssetStatus =
  | "uploading"
  | "assembling"
  | "processing"
  | "ready"
  | "error"
  | "deleted";

export interface AssetDocument {
  _id: ObjectId;
  workspaceId: ObjectId;
  projectId: ObjectId;
  uploadedBy: string;

  displayName: string;
  originalName: string;
  safeExtension: "mp4" | "webm";
  mimeType: string;
  byteSize: number;
  sha256: string | null;

  storageKey: string | null;
  posterKey: string | null;

  status: AssetStatus;
  errorCode: string | null;
  errorMessage: string | null;

  durationMs: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  isVariableFrameRate: boolean | null;
  videoCodec: string | null;
  audioCodec: string | null;
  hasAudio: boolean | null;

  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export type UploadSessionStatus =
  | "created"
  | "uploading"
  | "assembling"
  | "completed"
  | "cancelled"
  | "expired"
  | "error";

export interface UploadSessionDocument {
  _id: ObjectId;
  assetId: ObjectId;
  workspaceId: ObjectId;
  projectId: ObjectId;
  userId: string;

  fileName: string;
  mimeType: string;
  byteSize: number;
  chunkSize: number;
  totalChunks: number;
  receivedChunks: number[];
  receivedBytes: number;

  status: UploadSessionStatus;
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date;
}

export type CommentVisibility = "project" | "public";
export type CommentStatus = "open" | "resolved";

export type CommentAuthor =
  | { type: "user"; userId: string }
  | { type: "guest"; name: string };

export interface CommentDocument {
  _id: ObjectId;
  workspaceId: ObjectId;
  projectId: ObjectId;
  assetId: ObjectId;

  author: CommentAuthor;
  body: string;
  timeMs: number;
  visibility: CommentVisibility;
  status: CommentStatus;
  annotation: Annotation | null;

  createdAt: Date;
  updatedAt: Date;
  editedAt: Date | null;
  resolvedAt: Date | null;
  resolvedBy: string | null;
}

export type SharePermission = "view" | "comment";

export interface ShareLinkDocument {
  _id: ObjectId;
  workspaceId: ObjectId;
  projectId: ObjectId;
  assetId: ObjectId;
  createdBy: string;

  tokenHash: string;
  permission: SharePermission;
  expiresAt: Date | null;
  revokedAt: Date | null;

  createdAt: Date;
  updatedAt: Date;
}

/** Better Auth owns these; we only read the user profile for display. */
export interface AuthUserDocument {
  _id: ObjectId | string;
  id?: string;
  name?: string;
  email?: string;
  image?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}

export const COLLECTION_NAMES = {
  workspaces: "workspaces",
  workspaceMembers: "workspace_members",
  projects: "projects",
  assets: "assets",
  uploadSessions: "upload_sessions",
  comments: "comments",
  shareLinks: "share_links",
  authUsers: "user",
} as const;

export async function workspacesCollection(): Promise<Collection<WorkspaceDocument>> {
  return (await getDb()).collection<WorkspaceDocument>(COLLECTION_NAMES.workspaces);
}

export async function workspaceMembersCollection(): Promise<
  Collection<WorkspaceMemberDocument>
> {
  return (await getDb()).collection<WorkspaceMemberDocument>(COLLECTION_NAMES.workspaceMembers);
}

export async function projectsCollection(): Promise<Collection<ProjectDocument>> {
  return (await getDb()).collection<ProjectDocument>(COLLECTION_NAMES.projects);
}

export async function assetsCollection(): Promise<Collection<AssetDocument>> {
  return (await getDb()).collection<AssetDocument>(COLLECTION_NAMES.assets);
}

export async function uploadSessionsCollection(): Promise<Collection<UploadSessionDocument>> {
  return (await getDb()).collection<UploadSessionDocument>(COLLECTION_NAMES.uploadSessions);
}

export async function commentsCollection(): Promise<Collection<CommentDocument>> {
  return (await getDb()).collection<CommentDocument>(COLLECTION_NAMES.comments);
}

export async function shareLinksCollection(): Promise<Collection<ShareLinkDocument>> {
  return (await getDb()).collection<ShareLinkDocument>(COLLECTION_NAMES.shareLinks);
}

export async function authUsersCollection(): Promise<Collection<AuthUserDocument>> {
  return (await getDb()).collection<AuthUserDocument>(COLLECTION_NAMES.authUsers);
}
