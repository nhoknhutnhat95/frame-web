import { UPLOAD_MAX_CONCURRENT_CHUNKS, UPLOAD_MAX_RETRIES } from "@/lib/constants";
import { ApiClientError, apiFetch } from "@/lib/api-client";
import { ERROR_CODES } from "@/lib/errors";
import { mimeTypeForFile } from "@/lib/media-kind";
import type { AssetDto } from "@/types/dto";
import type { UploadSessionResponse } from "@/schemas/upload";

/**
 * Browser-side chunked uploader.
 *
 * `File.slice` returns a lazy view, so only the chunks currently in flight are
 * ever read into memory -- a 5 GB file never lands in the tab's heap.
 */

export type UploadPhase =
  "queued" | "preparing" | "uploading" | "finalizing" | "done" | "error" | "cancelled";

export interface UploadProgress {
  phase: UploadPhase;
  uploadedBytes: number;
  totalBytes: number;
  error: string | null;
  asset: AssetDto | null;
  /**
   * The card this upload fills, once the server has said which — a new card is
   * made when the session opens — so the card can show how far it has got
   * (D163).
   */
  videoId: string | null;
}

export interface UploadHandle {
  cancel: () => void;
  promise: Promise<AssetDto | null>;
}

/** Which video this upload belongs to, and what it says about itself. */
export interface UploadOptions {
  videoId?: string;
  /** The folder on screen when the file was dropped. */
  folderId?: string | null;
  videoTitle?: string;
  /** Tags for a card this upload creates. A version inherits its card's. */
  tagIds?: string[];
  changeSummary?: string;
}

interface StartUploadOptions {
  file: File;
  projectId: string;
  options?: UploadOptions;
  onProgress: (progress: UploadProgress) => void;
}

const sleep = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

class CancelledError extends Error {
  constructor() {
    super("Đã huỷ tải lên");
    this.name = "CancelledError";
  }
}

/** A wait that ends early, as a cancellation, when the upload is cancelled. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new CancelledError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new CancelledError());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * How long to keep asking a server that is still finishing a file.
 *
 * Finishing is the one slow request: the chunks are assembled and hashed, then
 * the file is probed and its poster cut. A big file on a slow server outlasts
 * the proxy in front of it — Cloudflare stops waiting at 125 seconds and
 * answers 524 — while the server carries on and finishes anyway.
 * Half an hour is far beyond any finish measured here.
 */
const FINISH_WAIT_MS = 30 * 60_000;
const FINISH_POLL_MS = 3_000;

/** A gateway that gave up, rather than the app answering: 502–504, or 520–527. */
const GATEWAY_STATUSES = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527]);

/** Where a session has stopped for good; asking again cannot change it. */
const ENDED_STATUSES = new Set(["error", "cancelled", "expired"]);

/**
 * Whether a failed request left its question open instead of answering it.
 *
 * A dropped connection, or a gateway's error page, says nothing about the
 * upload: the request may have been carried out in full behind it. A refusal
 * from the app itself comes as JSON with a code of its own, and is an answer.
 */
function answerWasLost(error: unknown): boolean {
  if (!(error instanceof ApiClientError)) return false;
  return error.code === "NETWORK_ERROR" || GATEWAY_STATUSES.has(error.status);
}

/**
 * Asks the server to finish an upload, and keeps asking until it has.
 *
 * `/complete` can be asked again safely. Once the session is completed it hands
 * back the same asset, and while an earlier call is still at work it answers
 * 409 with UPLOAD_SESSION_STATE. So a lost answer is followed by a look at the
 * session — the server's own record, not a proxy's — and then by asking again,
 * which returns the finished asset, says it is still going, or starts a finish
 * whose first request never arrived.
 *
 * Before this, a 524 read as a failed upload. The tray said so and offered a
 * retry, which would have sent the whole file again as a second copy of it,
 * while a reload showed the first had been there all along.
 */
export async function finishUpload(
  uploadId: string,
  signal: AbortSignal,
  timing: { waitMs?: number; pollMs?: number } = {},
): Promise<AssetDto> {
  const deadline = Date.now() + (timing.waitMs ?? FINISH_WAIT_MS);
  const pollMs = timing.pollMs ?? FINISH_POLL_MS;

  for (;;) {
    try {
      return await apiFetch<AssetDto>(`/api/uploads/${uploadId}/complete`, { method: "POST" });
    } catch (error) {
      if (signal.aborted) throw new CancelledError();
      const stillFinishing =
        error instanceof ApiClientError && error.code === ERROR_CODES.UPLOAD_SESSION_STATE;
      if (!stillFinishing && !answerWasLost(error)) throw error;
    }

    if (Date.now() >= deadline) {
      throw new ApiClientError(
        ERROR_CODES.INTERNAL_ERROR,
        "Máy chủ vẫn đang xử lý tệp này. Tải lại trang sau ít phút để xem nó.",
        0,
      );
    }
    await pause(pollMs, signal);

    const session = await apiFetch<UploadSessionResponse>(`/api/uploads/${uploadId}`, {
      signal,
    }).catch((error: unknown) => {
      if (signal.aborted) throw new CancelledError();
      if (answerWasLost(error)) return null;
      throw error;
    });
    if (session && ENDED_STATUSES.has(session.status)) {
      throw new ApiClientError(
        ERROR_CODES.UPLOAD_SESSION_STATE,
        "Máy chủ không xử lý được tệp này. Lý do hiện trên thẻ nội dung.",
        409,
      );
    }
  }
}

/** PUTs one chunk, retrying transient failures with exponential backoff. */
async function putChunk(
  uploadId: string,
  index: number,
  blob: Blob,
  signal: AbortSignal,
): Promise<void> {
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= UPLOAD_MAX_RETRIES; attempt += 1) {
    if (signal.aborted) throw new CancelledError();
    try {
      const response = await fetch(`/api/uploads/${uploadId}/chunks/${index}`, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: blob,
        signal,
      });

      if (response.ok) return;

      // A conflict means the server disagrees about this chunk; retrying the
      // same bytes will not help.
      if (response.status === 409 || response.status === 413 || response.status === 422) {
        const payload = await response.json().catch(() => null);
        throw new ApiClientError(
          payload?.error?.code ?? "CONFLICT",
          payload?.error?.message ?? "Mảnh dữ liệu này bị từ chối",
          response.status,
        );
      }

      lastError = new ApiClientError(
        "INTERNAL_ERROR",
        `Mảnh ${index} thất bại với mã ${response.status}`,
        response.status,
      );
    } catch (error) {
      if (signal.aborted) throw new CancelledError();
      if (error instanceof ApiClientError && error.status >= 400 && error.status < 500) throw error;
      lastError = error;
    }

    if (attempt < UPLOAD_MAX_RETRIES) await sleep(2 ** attempt * 500);
  }

  throw lastError instanceof Error ? lastError : new Error(`Mảnh ${index} thất bại`);
}

export function startUpload({
  file,
  projectId,
  options,
  onProgress,
}: StartUploadOptions): UploadHandle {
  const controller = new AbortController();
  const totalBytes = file.size;
  // Known from the start for a new version; for a new card, once the session
  // that makes it is open. Carried on every report from then on.
  let videoId: string | null = options?.videoId ?? null;

  const report = (partial: Partial<UploadProgress> & { phase: UploadPhase }) =>
    onProgress({
      uploadedBytes: 0,
      totalBytes,
      error: null,
      asset: null,
      videoId,
      ...partial,
    });

  const promise = (async (): Promise<AssetDto | null> => {
    try {
      report({ phase: "preparing" });

      const session = await apiFetch<UploadSessionResponse>("/api/uploads", {
        method: "POST",
        body: {
          projectId,
          fileName: file.name,
          // Windows browsers report an empty type for formats they do not
          // recognise. Naming it from the extension is what the server does
          // anyway, and beats calling everything an MP4.
          mimeType: mimeTypeForFile(file),
          byteSize: file.size,
          lastModified: file.lastModified,
          videoId: options?.videoId,
          folderId: options?.folderId,
          videoTitle: options?.videoTitle,
          tagIds: options?.tagIds,
          changeSummary: options?.changeSummary ?? "",
        },
        signal: controller.signal,
      });
      videoId = session.videoId ?? videoId;

      // Resume: skip anything the server already has.
      const alreadyHave = new Set(session.receivedChunks);
      const pending: number[] = [];
      for (let index = 0; index < session.totalChunks; index += 1) {
        if (!alreadyHave.has(index)) pending.push(index);
      }

      let uploadedBytes = session.receivedBytes;
      report({ phase: "uploading", uploadedBytes });

      // A small fixed pool keeps the connection busy without saturating it.
      let cursor = 0;
      const worker = async () => {
        while (cursor < pending.length) {
          if (controller.signal.aborted) throw new CancelledError();
          const index = pending[cursor];
          cursor += 1;

          const start = index * session.chunkSize;
          const end = Math.min(start + session.chunkSize, file.size);
          const blob = file.slice(start, end);

          await putChunk(session.uploadId, index, blob, controller.signal);

          uploadedBytes += end - start;
          report({ phase: "uploading", uploadedBytes });
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(UPLOAD_MAX_CONCURRENT_CHUNKS, pending.length || 1) }, worker),
      );

      report({ phase: "finalizing", uploadedBytes: totalBytes });

      // Not one request but however many it takes: see finishUpload.
      const asset = await finishUpload(session.uploadId, controller.signal);

      // Every byte arrived, but the server may still have rejected the file —
      // an unplayable codec comes back as a completed request describing a
      // failed asset. Reporting that as "Ready" would be the transfer talking,
      // not the outcome.
      if (asset.status === "error") {
        report({
          phase: "error",
          uploadedBytes: totalBytes,
          asset,
          error: asset.errorMessage ?? "Không xử lý được tệp này.",
        });
        return asset;
      }

      report({ phase: "done", uploadedBytes: totalBytes, asset });
      return asset;
    } catch (error) {
      if (error instanceof CancelledError || controller.signal.aborted) {
        report({ phase: "cancelled" });
        return null;
      }
      report({
        phase: "error",
        error: error instanceof Error ? error.message : "Tải lên thất bại",
      });
      return null;
    }
  })();

  return { cancel: () => controller.abort(), promise };
}
