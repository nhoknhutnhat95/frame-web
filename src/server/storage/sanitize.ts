import { MIME_TO_EXTENSION, type AllowedExtension } from "@/lib/constants";

/**
 * Filename handling. The sanitised name is only ever used as a *display*
 * value -- it never reaches the filesystem, which uses generated ids.
 */

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;
// Reserved on Windows and/or meaningful to path parsers.
const UNSAFE_CHARS = /[<>:"/\|?*]/g;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

export function sanitizeDisplayName(rawName: string, maxLength = 200): string {
  const withoutPath = String(rawName ?? "")
    .replace(/\\/g, "/")
    .split("/")
    .pop()!;

  const cleaned = withoutPath
    .replace(CONTROL_CHARS, "")
    .replace(UNSAFE_CHARS, "_")
    .replace(/\.{2,}/g, ".")
    .replace(/^\.+/, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned || WINDOWS_RESERVED.test(cleaned)) return "untitled";
  return cleaned.slice(0, maxLength);
}

export function extensionFromName(fileName: string): string | null {
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(fileName ?? "");
  return match ? match[1].toLowerCase() : null;
}

/**
 * Picks the storage extension. The declared MIME type is a hint only -- the
 * upload pipeline re-checks the assembled file with magic bytes and ffprobe.
 */
export function resolveExtension(
  mimeType: string,
  fileName: string,
): AllowedExtension | null {
  const fromMime = MIME_TO_EXTENSION[mimeType.trim().toLowerCase()];
  if (fromMime) return fromMime;
  const fromName = extensionFromName(fileName);
  if (fromName === "mp4" || fromName === "webm") return fromName;
  return null;
}
