import { UPLOAD_MAX_CONCURRENT_CHUNKS, UPLOAD_MAX_RETRIES } from "@/lib/constants";
import { ApiClientError, apiFetch } from "@/lib/api-client";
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
}

export interface UploadHandle {
  cancel: () => void;
  promise: Promise<AssetDto | null>;
}

/** Which video this upload belongs to, and how it should be reviewed. */
export interface UploadOptions {
  videoId?: string;
  /** The folder on screen when the file was dropped. */
  folderId?: string | null;
  videoTitle?: string;
  /** Tags for a card this upload creates. A version inherits its card's. */
  tagIds?: string[];
  changeSummary?: string;
  clientReviewType?: "standard" | "urgent";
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
    super("Upload cancelled");
    this.name = "CancelledError";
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
          payload?.error?.message ?? "This chunk was rejected",
          response.status,
        );
      }

      lastError = new ApiClientError(
        "INTERNAL_ERROR",
        `Chunk ${index} failed with status ${response.status}`,
        response.status,
      );
    } catch (error) {
      if (signal.aborted) throw new CancelledError();
      if (error instanceof ApiClientError && error.status >= 400 && error.status < 500) throw error;
      lastError = error;
    }

    if (attempt < UPLOAD_MAX_RETRIES) await sleep(2 ** attempt * 500);
  }

  throw lastError instanceof Error ? lastError : new Error(`Chunk ${index} failed`);
}

export function startUpload({
  file,
  projectId,
  options,
  onProgress,
}: StartUploadOptions): UploadHandle {
  const controller = new AbortController();
  const totalBytes = file.size;

  const report = (partial: Partial<UploadProgress> & { phase: UploadPhase }) =>
    onProgress({
      uploadedBytes: 0,
      totalBytes,
      error: null,
      asset: null,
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
          clientReviewType: options?.clientReviewType ?? "standard",
        },
        signal: controller.signal,
      });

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

      const asset = await apiFetch<AssetDto>(`/api/uploads/${session.uploadId}/complete`, {
        method: "POST",
      });

      // Every byte arrived, but the server may still have rejected the file —
      // an unplayable codec comes back as a completed request describing a
      // failed asset. Reporting that as "Ready" would be the transfer talking,
      // not the outcome.
      if (asset.status === "error") {
        report({
          phase: "error",
          uploadedBytes: totalBytes,
          asset,
          error: asset.errorMessage ?? "This file could not be processed.",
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
        error: error instanceof Error ? error.message : "Upload failed",
      });
      return null;
    }
  })();

  return { cancel: () => controller.abort(), promise };
}
