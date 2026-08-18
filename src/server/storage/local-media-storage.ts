import "server-only";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, readdir, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform, type Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { env } from "@/lib/env";
import { ERROR_CODES, AppError, payloadTooLarge } from "@/lib/errors";
import type { ByteRange } from "@/server/http/range";
import {
  assetDirectoryKey,
  chunkKey,
  keyToAbsolutePath,
  originalKey,
  uploadSessionKey,
} from "@/server/storage/paths";
import type {
  ChunkInfo,
  DeleteAssetInput,
  FinalizeUploadInput,
  FinalizeUploadResult,
  MediaStorage,
  StorageStat,
  WriteChunkInput,
  WriteChunkResult,
} from "@/server/storage/media-storage";

/**
 * Filesystem-backed media storage.
 *
 * Deliberately never inside `public/`: every byte is served through a route
 * handler that checks authorization first.
 */

export function storageRoot(): string {
  // STORAGE_ROOT is resolved at runtime (./storage locally, /data/media in
  // Docker) and holds no build inputs. The ignore comment stops Turbopack from
  // tracing the entire project into the standalone output because of it.
  return path.resolve(/* turbopackIgnore: true */ process.cwd(), env().STORAGE_ROOT);
}

async function ensureDir(absolutePath: string): Promise<void> {
  await mkdir(absolutePath, { recursive: true });
}

/**
 * Streams a web ReadableStream to a Node writable, aborting past `maxBytes`
 * so a lying Content-Length cannot fill the disk.
 */
async function pipeWithLimit(
  body: ReadableStream<Uint8Array>,
  destination: Writable,
  maxBytes: number,
): Promise<number> {
  let written = 0;
  const source = Readable.fromWeb(body as Parameters<typeof Readable.fromWeb>[0]);

  const counter = new TransformCounter((chunk) => {
    written += chunk;
    if (written > maxBytes) {
      throw payloadTooLarge("Chunk exceeds the permitted size");
    }
  });

  await pipeline(source, counter, destination);
  return written;
}

/** Minimal pass-through transform that reports byte counts as they flow. */
class TransformCounter extends Transform {
  private readonly onBytes: (count: number) => void;

  constructor(onBytes: (count: number) => void) {
    super();
    this.onBytes = onBytes;
  }

  _transform(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: (error?: Error | null, data?: Buffer) => void,
  ): void {
    try {
      this.onBytes(chunk.length);
      callback(null, chunk);
    } catch (error) {
      callback(error as Error);
    }
  }
}

export class LocalMediaStorage implements MediaStorage {
  private readonly root: string;

  constructor(root: string = storageRoot()) {
    this.root = root;
  }

  resolvePath(storageKey: string): string {
    return keyToAbsolutePath(this.root, storageKey);
  }

  async ensureUploadSession(uploadId: string): Promise<void> {
    await ensureDir(this.resolvePath(uploadSessionKey(uploadId)));
  }

  async writeChunk(input: WriteChunkInput): Promise<WriteChunkResult> {
    const { uploadId, index, body, expectedBytes, maxBytes } = input;
    const targetKey = chunkKey(uploadId, index);
    const targetPath = this.resolvePath(targetKey);
    await ensureDir(path.dirname(targetPath));

    // Idempotency: a retried PUT for a chunk we already hold is a no-op when
    // the size matches, and a conflict when it does not.
    const existing = await this.getChunkInfo(uploadId, index);
    if (existing) {
      if (expectedBytes == null || existing.byteSize === expectedBytes) {
        await body.cancel().catch(() => undefined);
        return { bytesWritten: existing.byteSize, alreadyPresent: true };
      }
      await body.cancel().catch(() => undefined);
      throw new AppError(
        ERROR_CODES.CHUNK_SIZE_MISMATCH,
        "This chunk was already uploaded with a different size",
        409,
      );
    }

    // Write to a temp file and rename, so a torn transfer never leaves a
    // partial chunk that looks complete to the assembler.
    const tempPath = `${targetPath}.${process.pid}.tmp`;
    const destination = createWriteStream(tempPath);
    try {
      const bytesWritten = await pipeWithLimit(body, destination, maxBytes);

      if (expectedBytes != null && bytesWritten !== expectedBytes) {
        await unlink(tempPath).catch(() => undefined);
        throw new AppError(
          ERROR_CODES.CHUNK_SIZE_MISMATCH,
          "Uploaded chunk size did not match Content-Length",
          409,
        );
      }

      await rename(tempPath, targetPath);
      return { bytesWritten, alreadyPresent: false };
    } catch (error) {
      await unlink(tempPath).catch(() => undefined);
      throw error;
    }
  }

  async getChunkInfo(uploadId: string, index: number): Promise<ChunkInfo | null> {
    try {
      const info = await stat(this.resolvePath(chunkKey(uploadId, index)));
      return { index, byteSize: info.size };
    } catch {
      return null;
    }
  }

  async listChunks(uploadId: string): Promise<ChunkInfo[]> {
    const directory = this.resolvePath(uploadSessionKey(uploadId));
    let entries: string[];
    try {
      entries = await readdir(directory);
    } catch {
      return [];
    }

    const chunks: ChunkInfo[] = [];
    for (const entry of entries) {
      const match = /^(\d{6})\.part$/.exec(entry);
      if (!match) continue;
      const info = await stat(path.join(directory, entry));
      chunks.push({ index: Number(match[1]), byteSize: info.size });
    }
    return chunks.sort((a, b) => a.index - b.index);
  }

  async finalizeUpload(input: FinalizeUploadInput): Promise<FinalizeUploadResult> {
    const { uploadId, workspaceId, projectId, assetId, extension, totalChunks, expectedBytes } =
      input;

    const finalKey = originalKey(workspaceId, projectId, assetId, extension);
    const finalPath = this.resolvePath(finalKey);
    await ensureDir(path.dirname(finalPath));

    const assemblingPath = `${finalPath}.assembling`;
    const hash = createHash("sha256");
    let byteSize = 0;

    const handle = await open(assemblingPath, "w");
    try {
      const output = handle.createWriteStream();
      for (let index = 0; index < totalChunks; index += 1) {
        const chunkPath = this.resolvePath(chunkKey(uploadId, index));
        await new Promise<void>((resolve, reject) => {
          const source = createReadStream(chunkPath);
          source.on("data", (piece) => {
            hash.update(piece);
            byteSize += piece.length;
          });
          source.on("error", reject);
          source.on("end", resolve);
          source.pipe(output, { end: false });
        });
      }

      await new Promise<void>((resolve, reject) => {
        output.end((error?: Error | null) => (error ? reject(error) : resolve()));
      });

      // Durability before the rename makes the file visible under its real name.
      await handle.sync();
    } finally {
      await handle.close();
    }

    if (byteSize !== expectedBytes) {
      await unlink(assemblingPath).catch(() => undefined);
      throw new AppError(
        ERROR_CODES.UPLOAD_INCOMPLETE,
        "Assembled file size did not match the declared upload size",
        409,
      );
    }

    await rename(assemblingPath, finalPath);
    return { storageKey: finalKey, byteSize, sha256: hash.digest("hex") };
  }

  async stat(storageKey: string): Promise<StorageStat> {
    try {
      const info = await stat(this.resolvePath(storageKey));
      return { byteSize: info.size, modifiedAt: info.mtime };
    } catch {
      throw new AppError(
        ERROR_CODES.STORAGE_FILE_MISSING,
        "The media file is no longer available on disk",
        404,
      );
    }
  }

  async exists(storageKey: string): Promise<boolean> {
    try {
      await stat(this.resolvePath(storageKey));
      return true;
    } catch {
      return false;
    }
  }

  createReadStream(storageKey: string, range?: ByteRange) {
    const absolute = this.resolvePath(storageKey);
    return range
      ? createReadStream(absolute, { start: range.start, end: range.end })
      : createReadStream(absolute);
  }

  async writeFile(storageKey: string, data: Uint8Array): Promise<void> {
    const absolute = this.resolvePath(storageKey);
    await ensureDir(path.dirname(absolute));
    await writeFile(absolute, data);
  }

  async deleteAssetDirectory(input: DeleteAssetInput): Promise<void> {
    const key = assetDirectoryKey(input.workspaceId, input.projectId, input.assetId);
    await rm(this.resolvePath(key), { recursive: true, force: true });
  }

  async deleteUploadSession(uploadId: string): Promise<void> {
    await rm(this.resolvePath(uploadSessionKey(uploadId)), { recursive: true, force: true });
  }
}

let cachedStorage: MediaStorage | null = null;

/** The single storage instance used across the app. */
export function getMediaStorage(): MediaStorage {
  cachedStorage ??= new LocalMediaStorage();
  return cachedStorage;
}
