import path from "node:path";
import { ALLOWED_EXTENSIONS, type AllowedExtension } from "@/lib/constants";

/**
 * Path construction and containment checks for the media root.
 *
 * User-supplied names never appear in a path: every directory segment is a
 * server-generated id and every file extension comes from a whitelist.
 */

const OBJECT_ID_PATTERN = /^[0-9a-f]{24}$/i;
const UPLOAD_ID_PATTERN = /^[0-9a-f]{24}$/i;

export class UnsafePathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafePathError";
  }
}

function assertId(value: string, label: string, pattern: RegExp): string {
  if (typeof value !== "string" || !pattern.test(value)) {
    throw new UnsafePathError(`Invalid ${label}`);
  }
  return value.toLowerCase();
}

export function assertAllowedExtension(value: string): AllowedExtension {
  const normalized = value.replace(/^\./, "").toLowerCase();
  if (!(ALLOWED_EXTENSIONS as readonly string[]).includes(normalized)) {
    throw new UnsafePathError("Unsupported file extension");
  }
  return normalized as AllowedExtension;
}

/**
 * Resolves a relative storage key against the root and refuses anything that
 * escapes it, defeating `..`, absolute paths and symlink-style tricks in input.
 */
export function resolveWithinRoot(root: string, ...segments: string[]): string {
  const absoluteRoot = path.resolve(root);
  const target = path.resolve(absoluteRoot, ...segments);
  const relative = path.relative(absoluteRoot, target);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new UnsafePathError("Resolved path escapes the storage root");
  }
  return target;
}

/** Storage keys are always POSIX-style so they are portable across platforms. */
export function assetDirectoryKey(
  workspaceId: string,
  projectId: string,
  assetId: string,
): string {
  return [
    "workspaces",
    assertId(workspaceId, "workspace id", OBJECT_ID_PATTERN),
    "projects",
    assertId(projectId, "project id", OBJECT_ID_PATTERN),
    "assets",
    assertId(assetId, "asset id", OBJECT_ID_PATTERN),
  ].join("/");
}

export function originalKey(
  workspaceId: string,
  projectId: string,
  assetId: string,
  extension: string,
): string {
  return `${assetDirectoryKey(workspaceId, projectId, assetId)}/original.${assertAllowedExtension(extension)}`;
}

export function posterKey(workspaceId: string, projectId: string, assetId: string): string {
  return `${assetDirectoryKey(workspaceId, projectId, assetId)}/poster.jpg`;
}

export function storyboardKey(workspaceId: string, projectId: string, assetId: string): string {
  return `${assetDirectoryKey(workspaceId, projectId, assetId)}/storyboard.jpg`;
}

/**
 * The waveform strip. PNG rather than JPEG because it is drawn white on a
 * transparent background, so the screen can tint it to match either theme.
 */
export function waveformKey(workspaceId: string, projectId: string, assetId: string): string {
  return `${assetDirectoryKey(workspaceId, projectId, assetId)}/waveform.png`;
}

/** A transcoded copy. The height is the name, so the set is self-describing. */
export function renditionKey(
  workspaceId: string,
  projectId: string,
  assetId: string,
  height: number,
): string {
  if (!Number.isInteger(height) || height < 120 || height > 4320) {
    throw new UnsafePathError("Invalid rendition height");
  }
  return `${assetDirectoryKey(workspaceId, projectId, assetId)}/rendition-${height}.mp4`;
}

export function uploadSessionKey(uploadId: string): string {
  return `tmp/uploads/${assertId(uploadId, "upload id", UPLOAD_ID_PATTERN)}`;
}

export function chunkKey(uploadId: string, index: number): string {
  if (!Number.isInteger(index) || index < 0 || index > 200_000) {
    throw new UnsafePathError("Invalid chunk index");
  }
  return `${uploadSessionKey(uploadId)}/${index.toString().padStart(6, "0")}.part`;
}

/** Converts a POSIX storage key into an absolute, root-contained filesystem path. */
export function keyToAbsolutePath(root: string, key: string): string {
  if (typeof key !== "string" || key.length === 0) {
    throw new UnsafePathError("Empty storage key");
  }
  if (path.isAbsolute(key) || /^[A-Za-z]:/.test(key)) {
    throw new UnsafePathError("Storage key must be relative");
  }
  if (key.includes("\0")) throw new UnsafePathError("Storage key contains a null byte");
  return resolveWithinRoot(root, ...key.split("/"));
}
