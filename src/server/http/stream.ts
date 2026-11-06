import "server-only";
import type { Readable } from "node:stream";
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

/**
 * A Node read stream as a web stream, for a response body.
 *
 * Written out rather than `Readable.toWeb`, whose adapter enqueues every chunk
 * the Node stream emits without asking whether the web stream is still open.
 * A chunk already on its way when the browser goes away — and a video player
 * abandons requests all the time: every seek, every quality switch, every
 * closed tab — throws ERR_INVALID_STATE, "Controller is already closed", from
 * inside a stream event where nothing can catch it, and production logged an
 * uncaughtException for each (nodejs/node#62773). Here nothing is handed on
 * once the stream is finished, whichever side finished it.
 */
export function webStreamFrom(source: Readable, signal?: AbortSignal): ReadableStream<Uint8Array> {
  let finished = false;

  const settle = () => {
    finished = true;
    signal?.removeEventListener("abort", stop);
  };
  // Stop reading as soon as the client goes away, rather than paying for the
  // rest of the window.
  function stop() {
    settle();
    source.destroy();
  }
  signal?.addEventListener("abort", stop, { once: true });

  return new ReadableStream<Uint8Array>({
    start(controller) {
      source.on("data", (chunk: Buffer) => {
        if (finished) return;
        try {
          // A copy: the chunk may be a view into memory the stream reuses.
          controller.enqueue(new Uint8Array(chunk));
        } catch {
          // Closed some other way after all; nobody is reading any more.
          stop();
          return;
        }
        // No further ahead of the client than the chunk it has not taken yet.
        if ((controller.desiredSize ?? 0) <= 0) source.pause();
      });
      source.once("end", () => {
        if (finished) return;
        settle();
        controller.close();
      });
      // Not `once`: a stream may report a second error, and one nobody listens
      // for is thrown.
      source.on("error", (error) => {
        if (finished) return;
        settle();
        controller.error(error);
      });
      source.once("close", () => {
        if (finished) return;
        settle();
        controller.error(new Error("Tệp ngừng được đọc khi chưa tới cuối"));
      });
    },
    pull() {
      source.resume();
    },
    cancel() {
      stop();
    },
  });
}

function toWebStream(range: ByteRange | undefined, storageKey: string, signal: AbortSignal) {
  return webStreamFrom(getMediaStorage().createReadStream(storageKey, range), signal);
}

export async function streamMedia(options: StreamOptions): Promise<Response> {
  const { storageKey, request, contentType } = options;
  const cacheControl = options.cacheControl ?? "private, no-store";

  const storage = getMediaStorage();
  let stat;
  try {
    stat = await storage.stat(storageKey);
  } catch {
    throw new AppError(ERROR_CODES.STORAGE_FILE_MISSING, "Tệp media này không còn nữa", 404);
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
