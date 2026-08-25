import {
  formatForExtension,
  formatForMime,
  type MediaExtension,
  type MediaFormat,
} from "@/lib/media-kind";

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
 * Works out what an upload claims to be, from its MIME type and failing that
 * its name. The declared MIME type is a hint only -- the upload pipeline
 * re-checks the assembled file with magic bytes and ffprobe.
 *
 * The name is consulted second rather than not at all because browsers send
 * `application/octet-stream` for files they do not recognise, which on Windows
 * includes several perfectly ordinary formats.
 */
export function resolveFormat(mimeType: string, fileName: string): MediaFormat | null {
  const fromMime = formatForMime(mimeType);
  if (fromMime) return fromMime;
  const fromName = extensionFromName(fileName);
  return fromName ? formatForExtension(fromName) : null;
}

/** Just the storage extension, for callers that do not care what kind it is. */
export function resolveExtension(mimeType: string, fileName: string): MediaExtension | null {
  return resolveFormat(mimeType, fileName)?.extension ?? null;
}
