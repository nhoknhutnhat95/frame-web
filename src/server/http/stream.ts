import "server-only";
import { Readable } from "node:stream";
import { ERROR_CODES, AppError } from "@/lib/errors";
import {
  contentRangeHeader,
  parseRangeHeader,
  unsatisfiedContentRangeHeader,
  type ByteRange,
} from "@/server/http/range";
import { getMediaStorage } from "@/server/storage/local-media-storage";
import { mimeForExtension } from "@/lib/media-kind";

/**
 * Range-aware media responses.
 *
 * The file is never read into memory: a Node read stream for exactly the
 * requested byte window is converted to a web stream and handed to the runtime,
 * so seeking a 5 GB video costs a few hundred kilobytes.
 */

/**
 * The Content-Type each stored extension is served as.
 *
 * Read from the format table rather than listed again here. The old list held
 * three entries, so an MP3 or a PNG would have been served as
 * `application/octet-stream` — which a browser downloads rather than plays.
 */

export interface StreamOptions {
  storageKey: string;
  request: Request;
  contentType: string;
  /** Posters are immutable per asset and may be cached privately. */
  cacheControl?: string;
  /** HEAD returns headers only. */
  headOnly?: boolean;
  /**
   * Set to turn the response into a download rather than something the browser
   * plays inline. Pass the name the file should be saved as.
   */
  downloadAs?: string;
}

/**
 * A `Content-Disposition` a browser will accept whatever the name contains.
 *
 * The header is Latin-1, so a title with diacritics — which most of them have
 * here — cannot go in the plain `filename`. RFC 5987's `filename*` carries the
 * real name, and the quoted fallback is there for anything that ignores it.
 */
export function attachmentDisposition(fileName: string): string {
  // Printable ASCII only, and neither a quote nor a backslash, or the quoted
  // form terminates early and the rest of the name becomes header syntax.
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(fileName);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export function contentTypeForExtension(extension: string): string {
  return mimeForExtension(extension) ?? "application/octet-stream";
}

function toWebStream(range: ByteRange | undefined, storageKey: string, signal: AbortSignal) {
  const nodeStream = getMediaStorage().createReadStream(storageKey, range);

  // Stop reading as soon as the client goes away, rather than paying for the
  // rest of the window.
  signal.addEventListener("abort", () => nodeStream.destroy(), { once: true });

  return Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;
}

export async function streamMedia(options: StreamOptions): Promise<Response> {
  const { storageKey, request, contentType } = options;
  const cacheControl = options.cacheControl ?? "private, no-store";

  const storage = getMediaStorage();
  let stat;
  try {
    stat = await storage.stat(storageKey);
  } catch {
    throw new AppError(
      ERROR_CODES.STORAGE_FILE_MISSING,
      "This media file is no longer available",
      404,
    );
  }

  const totalSize = stat.byteSize;
  const parsed = parseRangeHeader(request.headers.get("range"), totalSize);

  const baseHeaders: Record<string, string> = {
    "Accept-Ranges": "bytes",
    "Content-Type": contentType,
    "Cache-Control": cacheControl,
    "X-Content-Type-Options": "nosniff",
    ...(options.downloadAs
      ? { "Content-Disposition": attachmentDisposition(options.downloadAs) }
      : {}),
  };

  if (parsed.kind === "unsatisfiable") {
    return new Response(null, {
      status: 416,
      headers: { ...baseHeaders, "Content-Range": unsatisfiedContentRangeHeader(totalSize) },
    });
  }

  const isHead = options.headOnly || request.method === "HEAD";

  if (parsed.kind === "none") {
    const headers = { ...baseHeaders, "Content-Length": String(totalSize) };
    if (isHead) return new Response(null, { status: 200, headers });
    return new Response(toWebStream(undefined, storageKey, request.signal), {
      status: 200,
      headers,
    });
  }

  const { range } = parsed;
  const headers = {
    ...baseHeaders,
    "Content-Range": contentRangeHeader(range, totalSize),
    "Content-Length": String(range.length),
  };

  if (isHead) return new Response(null, { status: 206, headers });
  return new Response(toWebStream(range, storageKey, request.signal), { status: 206, headers });
}
