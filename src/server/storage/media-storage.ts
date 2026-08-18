import "server-only";
import type { Readable } from "node:stream";
import type { ByteRange } from "@/server/http/range";

/**
 * Storage abstraction.
 *
 * Everything that touches media goes through this interface so that swapping
 * the local filesystem for S3/R2 later is a single new implementation rather
 * than a change spread across the app.
 */

export interface WriteChunkInput {
  uploadId: string;
  index: number;
  /** Web stream from `request.body`; written straight to disk, never buffered. */
  body: ReadableStream<Uint8Array>;
  expectedBytes: number | null;
  maxBytes: number;
}

export interface WriteChunkResult {
  bytesWritten: number;
  /** True when an identical chunk already existed, making the PUT a no-op. */
  alreadyPresent: boolean;
}

export interface ChunkInfo {
  index: number;
  byteSize: number;
}

export interface FinalizeUploadInput {
  uploadId: string;
  workspaceId: string;
  projectId: string;
  assetId: string;
  extension: string;
  totalChunks: number;
  expectedBytes: number;
}

export interface FinalizeUploadResult {
  storageKey: string;
  byteSize: number;
  sha256: string;
}

export interface StorageStat {
  byteSize: number;
  modifiedAt: Date;
}

export interface DeleteAssetInput {
  workspaceId: string;
  projectId: string;
  assetId: string;
}

export interface MediaStorage {
  ensureUploadSession(uploadId: string): Promise<void>;
  writeChunk(input: WriteChunkInput): Promise<WriteChunkResult>;
  getChunkInfo(uploadId: string, index: number): Promise<ChunkInfo | null>;
  listChunks(uploadId: string): Promise<ChunkInfo[]>;
  finalizeUpload(input: FinalizeUploadInput): Promise<FinalizeUploadResult>;
  stat(storageKey: string): Promise<StorageStat>;
  exists(storageKey: string): Promise<boolean>;
  createReadStream(storageKey: string, range?: ByteRange): Readable;
  writeFile(storageKey: string, data: Uint8Array): Promise<void>;
  /** Absolute path, for handing to ffmpeg/ffprobe as an argv entry. */
  resolvePath(storageKey: string): string;
  deleteAssetDirectory(input: DeleteAssetInput): Promise<void>;
  deleteUploadSession(uploadId: string): Promise<void>;
}
