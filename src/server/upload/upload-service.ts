import "server-only";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { ObjectId } from "mongodb";
import { fileTypeFromFile } from "file-type";
import { env } from "@/lib/env";
import { AppError, conflict, ERROR_CODES, notFound, payloadTooLarge } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { recordActivity } from "@/server/activity/activity-service";
import {
  assetsCollection,
  uploadSessionsCollection,
  videosCollection,
  type AssetDocument,
  type UploadSessionDocument,
} from "@/server/db/collections";
import { idToString, serializeAsset } from "@/server/db/serialize";
import { getMediaStorage } from "@/server/storage/local-media-storage";
import {
  posterKey as buildPosterKey,
  waveformKey as buildWaveformKey,
} from "@/server/storage/paths";
import { resolveFormat, sanitizeDisplayName } from "@/server/storage/sanitize";
import { checkCompatibility } from "@/server/video/compatibility";
import { probeMedia } from "@/server/video/metadata";
import { generatePoster } from "@/server/video/poster";
import { generateWaveform } from "@/server/video/waveform";
import { planRenditions } from "@/server/video/renditions";
import { extractScript } from "@/server/script/document-extract";
import { resolveScriptSourceFor } from "@/server/script/script-link";
import {
  ACCEPTED_FORMATS_SENTENCE,
  canonicalMimeFor,
  capabilitiesOf,
  describeKind,
  kindFromContentType,
  mediaKindOf,
  type MediaFormat,
} from "@/lib/media-kind";
import { claimAssetAsVersion } from "@/server/upload/version-upload";
import { submitOnUpload } from "@/server/workflow/workflow-service";
import type { UploadSessionResponse } from "@/schemas/upload";
import type { AssetDto } from "@/types/dto";

/**
 * Chunked upload lifecycle.
 *
 * The video never passes through memory as a whole: chunks stream to disk, and
 * assembly concatenates them with a streaming SHA-256.
 */

export interface CreateSessionInput {
  projectId: ObjectId;
  userId: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  /** Video this upload becomes a version of, resolved before any bytes arrive. */
  videoId?: ObjectId;
  basedOnAssetId?: ObjectId | null;
  changeSummary?: string;
}

function serializeSession(session: UploadSessionDocument): UploadSessionResponse {
  return {
    uploadId: idToString(session._id),
    assetId: idToString(session.assetId),
    chunkSize: session.chunkSize,
    totalChunks: session.totalChunks,
    receivedChunks: [...session.receivedChunks].sort((a, b) => a - b),
    receivedBytes: session.receivedBytes,
    status: session.status,
    expiresAt: session.expiresAt.toISOString(),
  };
}

/**
 * Whether a file may be uploaded at all, judged from what the browser declares.
 *
 * The upload route asks this before it resolves the card the file will land on,
 * because resolving can create one: a new asset, or something made from a
 * script. Refused after that, the file left an empty card on the board with
 * nothing to clean it up. Asked here as well, because a session is what would
 * hold the bytes, whoever calls it.
 *
 * The declared MIME is only a hint; the assembled file is re-checked with magic
 * bytes and ffprobe before the asset is marked ready.
 */
export function assertAcceptableFile(input: {
  fileName: string;
  mimeType: string;
  byteSize: number;
}): MediaFormat {
  const config = env();

  if (input.byteSize > config.MAX_UPLOAD_BYTES) {
    throw payloadTooLarge(
      `Tệp này lớn hơn giới hạn ${Math.floor(config.MAX_UPLOAD_BYTES / 1024 ** 3)} GB`,
    );
  }

  const format = resolveFormat(input.mimeType, input.fileName);
  const narrowing = config.ALLOWED_UPLOAD_MIME;
  const withinNarrowing =
    narrowing.length === 0 || narrowing.includes(input.mimeType.trim().toLowerCase());
  if (!format || !withinNarrowing) {
    throw new AppError(ERROR_CODES.UNSUPPORTED_MIME, ACCEPTED_FORMATS_SENTENCE, 422);
  }
  return format;
}

export async function createUploadSession(
  input: CreateSessionInput,
): Promise<UploadSessionResponse> {
  const config = env();
  const format = assertAcceptableFile(input);
  const extension = format.extension;

  const displayName = sanitizeDisplayName(input.fileName);
  const now = new Date();
  const chunkSize = config.UPLOAD_CHUNK_BYTES;
  const totalChunks = Math.max(1, Math.ceil(input.byteSize / chunkSize));

  const assets = await assetsCollection();
  const asset: AssetDocument = {
    _id: new ObjectId(),
    projectId: input.projectId,
    uploadedBy: input.userId,
    displayName,
    originalName: displayName,
    safeExtension: extension,
    // The canonical spelling, not whatever the browser sent: this is served
    // back as the Content-Type, and "audio/mp3" is not a real media type.
    mimeType: canonicalMimeFor(format),
    kind: format.kind,
    byteSize: input.byteSize,
    sha256: null,
    storageKey: null,
    posterKey: null,
    status: "uploading",
    errorCode: null,
    errorMessage: null,
    durationMs: null,
    width: null,
    height: null,
    fps: null,
    isVariableFrameRate: null,
    videoCodec: null,
    audioCodec: null,
    hasAudio: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  await assets.insertOne(asset);

  const sessions = await uploadSessionsCollection();
  const session: UploadSessionDocument = {
    _id: new ObjectId(),
    assetId: asset._id,
    projectId: input.projectId,
    userId: input.userId,
    fileName: displayName,
    mimeType: input.mimeType,
    byteSize: input.byteSize,
    chunkSize,
    totalChunks,
    receivedChunks: [],
    receivedBytes: 0,
    status: "created",
    createdAt: now,
    updatedAt: now,
    expiresAt: new Date(now.getTime() + config.UPLOAD_SESSION_TTL_HOURS * 60 * 60 * 1000),

    videoId: input.videoId ?? null,
    basedOnAssetId: input.basedOnAssetId ?? null,
    changeSummary: input.changeSummary ?? "",
  };
  await sessions.insertOne(session);

  await getMediaStorage().ensureUploadSession(idToString(session._id));

  logger.info({
    action: "upload.session.create",
    resourceId: idToString(session._id),
    userId: input.userId,
    totalChunks,
    byteSize: input.byteSize,
  });

  return serializeSession(session);
}

/** Loads a session and rejects expired or foreign ones. */
export async function loadSession(
  uploadId: string,
  userId: string,
): Promise<UploadSessionDocument> {
  if (!ObjectId.isValid(uploadId)) {
    throw notFound(ERROR_CODES.UPLOAD_SESSION_NOT_FOUND, "Không tìm thấy phiên tải lên");
  }

  const sessions = await uploadSessionsCollection();
  const session = await sessions.findOne({ _id: new ObjectId(uploadId) });
  if (!session) {
    throw notFound(ERROR_CODES.UPLOAD_SESSION_NOT_FOUND, "Không tìm thấy phiên tải lên");
  }
  if (session.userId !== userId) {
    // Hide the existence of another user's session behind a 404.
    throw notFound(ERROR_CODES.UPLOAD_SESSION_NOT_FOUND, "Không tìm thấy phiên tải lên");
  }
  if (session.expiresAt.getTime() <= Date.now()) {
    throw new AppError(
      ERROR_CODES.UPLOAD_SESSION_EXPIRED,
      "Phiên tải lên này đã hết hạn. Hãy tải lại từ đầu.",
      409,
    );
  }
  return session;
}

export async function getSessionStatus(
  uploadId: string,
  userId: string,
): Promise<UploadSessionResponse> {
  return serializeSession(await loadSession(uploadId, userId));
}

export interface ReceiveChunkInput {
  session: UploadSessionDocument;
  index: number;
  body: ReadableStream<Uint8Array>;
  declaredBytes: number | null;
}

/** Expected size of a given chunk; the final chunk is usually shorter. */
export function expectedChunkBytes(session: UploadSessionDocument, index: number): number {
  const isLast = index === session.totalChunks - 1;
  if (!isLast) return session.chunkSize;
  const remainder = session.byteSize % session.chunkSize;
  return remainder === 0 ? session.chunkSize : remainder;
}

export async function receiveChunk(input: ReceiveChunkInput): Promise<UploadSessionResponse> {
  const { session, index, body, declaredBytes } = input;

  if (index < 0 || index >= session.totalChunks) {
    throw new AppError(
      ERROR_CODES.BAD_REQUEST,
      "Chỉ số phần tệp nằm ngoài phạm vi của phiên tải lên.",
      400,
    );
  }
  if (session.status === "completed") {
    throw conflict(ERROR_CODES.UPLOAD_SESSION_STATE, "Lượt tải lên này đã hoàn tất");
  }
  if (session.status === "cancelled") {
    throw conflict(ERROR_CODES.UPLOAD_SESSION_STATE, "Lượt tải lên này đã bị huỷ");
  }

  const expected = expectedChunkBytes(session, index);
  if (declaredBytes != null && declaredBytes !== expected) {
    throw conflict(ERROR_CODES.CHUNK_SIZE_MISMATCH, `Mảnh ${index} phải có ${expected} byte`);
  }

  const uploadId = idToString(session._id);
  const result = await getMediaStorage().writeChunk({
    uploadId,
    index,
    body,
    expectedBytes: expected,
    // A little slack over the nominal size guards against a lying header
    // without rejecting a legitimate final chunk.
    maxBytes: session.chunkSize + 1024,
  });

  const sessions = await uploadSessionsCollection();
  // $addToSet keeps a retried PUT from double-counting the chunk.
  const updated = await sessions.findOneAndUpdate(
    { _id: session._id },
    {
      $addToSet: { receivedChunks: index },
      $set: { status: "uploading", updatedAt: new Date() },
    },
    { returnDocument: "after" },
  );
  if (!updated) {
    throw notFound(ERROR_CODES.UPLOAD_SESSION_NOT_FOUND, "Không tìm thấy phiên tải lên");
  }

  // Recompute from what is actually on disk rather than accumulating, so a
  // retry or a partial failure cannot drift the progress total.
  const chunks = await getMediaStorage().listChunks(uploadId);
  const receivedBytes = chunks.reduce((total, chunk) => total + chunk.byteSize, 0);
  await sessions.updateOne({ _id: session._id }, { $set: { receivedBytes } });

  logger.debug({
    action: "upload.chunk.write",
    resourceId: uploadId,
    userId: session.userId,
    chunkIndex: index,
    alreadyPresent: result.alreadyPresent,
  });

  return serializeSession({ ...updated, receivedBytes });
}

/**
 * Assembles, verifies and processes the upload.
 *
 * The `uploading -> assembling` transition is a conditional update, so two
 * concurrent complete requests cannot both run the assembly.
 */
export async function completeUpload(uploadId: string, userId: string): Promise<AssetDto> {
  const session = await loadSession(uploadId, userId);
  const sessions = await uploadSessionsCollection();
  const assets = await assetsCollection();
  const storage = getMediaStorage();

  if (session.status === "completed") {
    const existing = await assets.findOne({ _id: session.assetId });
    if (existing) return serializeAsset(existing);
    throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Không tìm thấy nội dung");
  }

  const claimed = await sessions.findOneAndUpdate(
    { _id: session._id, status: { $in: ["created", "uploading"] } },
    { $set: { status: "assembling", updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!claimed) {
    throw conflict(ERROR_CODES.UPLOAD_SESSION_STATE, "Lượt tải lên này đang được hoàn tất");
  }

  const projectId = idToString(session.projectId);
  const assetId = idToString(session.assetId);

  const failSession = async (code: string, message: string, status = 409) => {
    await sessions.updateOne(
      { _id: session._id },
      { $set: { status: "error", updatedAt: new Date() } },
    );
    await assets.updateOne(
      { _id: session.assetId },
      { $set: { status: "error", errorCode: code, errorMessage: message, updatedAt: new Date() } },
    );

    // A card that never becomes playable is the support question this answers.
    // The reason was written onto the asset and nowhere a person looks: the
    // feed said the upload started and then simply stopped talking about it.
    await recordActivity({
      projectId: session.projectId,
      videoId: session.videoId ?? undefined,
      assetId: session.assetId,
      actor: { type: "user", userId: session.userId },
      action: "version.processing_failed",
      entityType: "version",
      entityId: assetId,
      summary: `Không xử lý được "${session.fileName}": ${message}`,
      metadata: { code },
    });

    return new AppError(code as never, message, status);
  };

  // Every chunk must be present and the byte total must match exactly.
  const chunks = await storage.listChunks(uploadId);
  const presentIndexes = new Set(chunks.map((chunk) => chunk.index));
  const missing: number[] = [];
  for (let index = 0; index < session.totalChunks; index += 1) {
    if (!presentIndexes.has(index)) missing.push(index);
  }
  if (missing.length > 0) {
    await sessions.updateOne(
      { _id: session._id },
      { $set: { status: "uploading", updatedAt: new Date() } },
    );
    throw new AppError(
      ERROR_CODES.UPLOAD_INCOMPLETE,
      `Còn thiếu ${missing.length} mảnh dữ liệu`,
      409,
      { missing: missing.slice(0, 50) },
    );
  }

  const totalBytes = chunks.reduce((total, chunk) => total + chunk.byteSize, 0);
  if (totalBytes !== session.byteSize) {
    throw await failSession(
      ERROR_CODES.UPLOAD_INCOMPLETE,
      "Dữ liệu tải lên không khớp kích thước tệp đã khai",
    );
  }

  const assembling = await assets.findOneAndUpdate(
    { _id: session.assetId },
    { $set: { status: "assembling", updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!assembling) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Không tìm thấy nội dung");

  const kind = mediaKindOf(assembling);
  const capabilities = capabilitiesOf(kind);

  const assembled = await storage.finalizeUpload({
    uploadId,
    projectId,
    assetId,
    // Settled when the session was created, from the declared MIME type.
    // Re-deriving it from the filename was close enough while only two formats
    // existed; across a dozen it stores a FLAC under the name "original.mp4".
    extension: assembling.safeExtension,
    totalChunks: session.totalChunks,
    expectedBytes: session.byteSize,
  });

  await assets.updateOne(
    { _id: session.assetId },
    {
      $set: {
        status: "processing",
        storageKey: assembled.storageKey,
        sha256: assembled.sha256,
        byteSize: assembled.byteSize,
        updatedAt: new Date(),
      },
    },
  );

  const absolutePath = storage.resolvePath(assembled.storageKey);

  // Magic bytes, not the client's Content-Type, decide what this file is.
  // The question here is agreement, not admission: the format gate already
  // accepted the declared type, so all that is left is catching a file whose
  // contents are something else entirely.
  const detected = await fileTypeFromFile(absolutePath);
  const detectedKind = detected ? kindFromContentType(detected.mime) : null;
  if (detectedKind !== kind) {
    throw await failSession(
      ERROR_CODES.UNSUPPORTED_MIME,
      `Tệp này được tải lên như ${describeKind(kind)}, nhưng nội dung bên trong thì không phải.`,
      422,
    );
  }

  // A script is words, not streams: ffprobe has nothing to say about it, and
  // the thing that has to be read out of it is the text a reviewer will comment
  // on. Extracted here, once, for the reason `document-extract` explains.
  let script: Awaited<ReturnType<typeof extractScript>> | null = null;
  let metadata;
  try {
    if (capabilities.hasText) {
      script = await extractScript(absolutePath);
      metadata = {
        durationMs: null,
        width: null,
        height: null,
        fps: null,
        isVariableFrameRate: false,
        videoCodec: null,
        audioCodec: null,
        hasAudio: false,
        formatName: "docx",
      };
    } else {
      metadata = await probeMedia(absolutePath, kind);
    }
  } catch (error) {
    const message =
      error instanceof AppError
        ? error.message
        : `Không đọc được tệp này như ${describeKind(kind)}`;
    throw await failSession(ERROR_CODES.MEDIA_PROBE_FAILED, message, 422);
  }

  // The container as well as the codec: ffprobe cannot tell a .mov from an
  // .mp4, and a .mov is transcoded whatever it holds.
  const compatibility = checkCompatibility(metadata, kind, {
    container: assembling.safeExtension,
  });

  const metadataFields = {
    durationMs: metadata.durationMs,
    width: metadata.width,
    height: metadata.height,
    fps: metadata.fps,
    isVariableFrameRate: metadata.isVariableFrameRate,
    videoCodec: metadata.videoCodec,
    audioCodec: metadata.audioCodec,
    hasAudio: metadata.hasAudio,
  };

  if (!compatibility.transcodable) {
    // Nothing here can decode it. The file is kept so the owner can download
    // or delete it deliberately. A codec that merely fails to play in a browser
    // is not this case any more: it goes on to be readied like any other, with
    // originalPlayable false and the worker queued to make the copies.
    await sessions.updateOne(
      { _id: session._id },
      { $set: { status: "completed", updatedAt: new Date() } },
    );
    await storage.deleteUploadSession(uploadId);

    const errored = await assets.findOneAndUpdate(
      { _id: session.assetId },
      {
        $set: {
          ...metadataFields,
          status: "error",
          errorCode: ERROR_CODES.UNSUPPORTED_CODEC,
          errorMessage: compatibility.reason,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" },
    );
    if (!errored) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Không tìm thấy nội dung");

    // Link it anyway. A rejected file that is not a version of anything leaves
    // its video with nothing to show but a spinner, and the reason it was
    // rejected — already written, and the one useful thing here — never reaches
    // the screen. As a version it is visible, explains itself, and can be
    // replaced by uploading again.
    await linkVersion(session, errored._id);

    return serializeAsset(errored);
  }

  // What gets made depends on what this is. Sound has no frame to put on a card;
  // a photograph has nothing worth transcoding. Each is asked for by capability
  // rather than by kind, so a fourth kind added later inherits sensible answers.
  const posterStorageKey = buildPosterKey(projectId, assetId);
  const posterPath = storage.resolvePath(posterStorageKey);
  await mkdir(path.dirname(posterPath), { recursive: true });
  const posterCreated = capabilities.hasPicture
    ? await generatePoster({
        sourcePath: absolutePath,
        outputPath: posterPath,
        durationMs: metadata.durationMs,
      })
    : false;

  // No frame strip for a video's timeline: it was dropped, as D137 explains.
  // Sound gets its waveform, because without it an audio timeline has nothing
  // on it to aim at.
  const waveformStorageKey = buildWaveformKey(projectId, assetId);
  const waveform = capabilities.hasWaveform
    ? await generateWaveform({
        sourcePath: absolutePath,
        outputPath: storage.resolvePath(waveformStorageKey),
      })
    : null;

  // With transcoding off nothing is made (D162). A master not every browser
  // plays is then streamed as it was uploaded, for whichever browsers decode
  // it, rather than waiting for a copy no worker will make.
  const transcode = env().TRANSCODE;

  const ready = await assets.findOneAndUpdate(
    { _id: session.assetId },
    {
      $set: {
        ...metadataFields,
        posterKey: posterCreated ? posterStorageKey : null,
        waveformKey: waveform ? waveformStorageKey : null,
        waveform,
        script: script ? { blocks: script.blocks, characterCount: script.characterCount } : null,
        // Queued, not done here: transcoding a long video takes minutes, and
        // the version is playable from its original in the meantime. Anything
        // with nothing to transcode is done on arrival rather than sitting in a
        // queue no worker will act on, because a spinner for work that is not
        // happening is worse than no spinner.
        //
        // An unplayable original changes the plan, not the mechanism: it is
        // always queued, and the plan reaches its own height so that there is
        // at least one copy to play. With the lighter copies off, that copy is
        // the only reason anything is queued at all; with transcoding off,
        // nothing is.
        renditionStatus:
          transcode &&
          capabilities.hasRenditions &&
          planRenditions(metadata.height, {
            originalPlayable: compatibility.playable,
            sourceWidth: metadata.width,
            lighterCopies: env().LIGHTER_COPIES,
          }).length > 0
            ? "pending"
            : "done",
        originalPlayable: compatibility.playable || !transcode,
        renditionQueuedAt: new Date(),
        renditions: [],
        status: "ready",
        errorCode: null,
        errorMessage: null,
        updatedAt: new Date(),
      },
    },
    { returnDocument: "after" },
  );
  if (!ready) throw notFound(ERROR_CODES.ASSET_NOT_FOUND, "Không tìm thấy nội dung");

  await sessions.updateOne(
    { _id: session._id },
    { $set: { status: "completed", updatedAt: new Date() } },
  );
  await storage.deleteUploadSession(uploadId);

  // The file is ready; claim it as the newest version of its video.
  await linkVersion(session, ready._id);

  logger.info({
    action: "upload.complete",
    resourceId: assetId,
    userId,
    byteSize: assembled.byteSize,
    durationMs: metadata.durationMs ?? undefined,
  });

  return serializeAsset(ready);
}

/**
 * Attaches a finished asset to its video as the newest version.
 *
 * Failure is logged rather than thrown: the file is already stored and probed,
 * so the upload itself succeeded. `reconcile:storage` reports any asset left
 * without a parent video.
 */
async function linkVersion(session: UploadSessionDocument, assetId: ObjectId): Promise<void> {
  if (!session.videoId) return;
  let claimed = false;

  try {
    const videos = await videosCollection();
    const video = await videos.findOne({ _id: session.videoId });
    if (!video) return;

    // Which script this came from, recorded now rather than worked out later.
    // A script is not made from a script, so it carries none.
    const asset = await (await assetsCollection()).findOne({ _id: assetId });
    if (asset && mediaKindOf(asset) !== "script") {
      const scriptAssetId = await resolveScriptSourceFor(video._id);
      if (scriptAssetId) {
        await (await assetsCollection()).updateOne({ _id: assetId }, { $set: { scriptAssetId } });
      }
    }

    await claimAssetAsVersion({
      assetId,
      video,
      basedOnAssetId: session.basedOnAssetId ?? null,
      changeSummary: session.changeSummary ?? "",
      userId: session.userId,
    });
    claimed = true;
  } catch (error) {
    logger.error({
      action: "upload.version_link_failed",
      resourceId: idToString(assetId),
      resultCode: error instanceof Error ? error.name : "unknown",
      // The name alone said "MongoServerError" and nothing else, which is a
      // whole class of causes. What broke belongs in the line that reports it.
      reason: error instanceof Error ? error.message : String(error),
    });
  }

  if (claimed) await submitIfReady(assetId, session.userId);
}

/**
 * Uploading is sending (D143): a version that is ready goes to the internal
 * reviewers now. One that failed processing has nothing to review, and stays
 * a draft that says why.
 *
 * Logged rather than thrown, for the reason linking is: the upload itself has
 * succeeded, and the version is on its card either way. A version left in
 * draft by a failure here is one the next upload replaces.
 */
async function submitIfReady(assetId: ObjectId, userId: string): Promise<void> {
  const assets = await assetsCollection();
  const asset = await assets.findOne({ _id: assetId }, { projection: { status: 1 } });
  if (asset?.status !== "ready") return;

  try {
    await submitOnUpload(assetId, userId);
  } catch (error) {
    logger.error({
      action: "upload.submit_failed",
      resourceId: idToString(assetId),
      userId,
      resultCode: error instanceof Error ? error.name : "unknown",
      reason: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function cancelUpload(uploadId: string, userId: string): Promise<void> {
  const session = await loadSession(uploadId, userId);
  const sessions = await uploadSessionsCollection();
  const assets = await assetsCollection();

  if (session.status === "completed") {
    throw conflict(ERROR_CODES.UPLOAD_SESSION_STATE, "Lượt tải lên này đã xong nên không huỷ được");
  }

  await sessions.updateOne(
    { _id: session._id },
    { $set: { status: "cancelled", updatedAt: new Date() } },
  );
  await assets.updateOne(
    { _id: session.assetId },
    { $set: { status: "deleted", deletedAt: new Date(), updatedAt: new Date() } },
  );
  await getMediaStorage().deleteUploadSession(uploadId);

  logger.info({ action: "upload.cancel", resourceId: uploadId, userId });
}
