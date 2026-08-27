import { ObjectId } from "mongodb";
import { createUploadSessionSchema } from "@/schemas/upload";
import { assertCan, requireProjectContext } from "@/server/permissions/permission-service";
import { createUploadSession } from "@/server/upload/upload-service";
import { resolveUploadTarget } from "@/server/upload/version-upload";
import { resolveFolder } from "@/server/folders/folder-service";
import { resolveFormat, sanitizeDisplayName } from "@/server/storage/sanitize";
import { handleRouteError, jsonCreated, readJsonBody } from "@/server/http/respond";
import { AppError, ERROR_CODES } from "@/lib/errors";
import { SCRIPT_FIRST_REFUSAL } from "@/lib/media-kind";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const input = createUploadSessionSchema.parse(await readJsonBody(request));

    const context = await requireProjectContext(input.projectId);
    assertCan(context, "version.upload");

    // Work starts from words. Naming no video means this upload would create a
    // new card, and the first thing on a card is its script — so it is refused
    // here, before `resolveUploadTarget` brings a card into existence that
    // would then have to be cleaned up.
    const format = resolveFormat(input.mimeType, input.fileName);
    if (input.videoId == null && format?.kind !== "script") {
      throw new AppError(ERROR_CODES.UNSUPPORTED_MIME, SCRIPT_FIRST_REFUSAL, 422);
    }

    // Resolve which video this upload belongs to *before* accepting any bytes,
    // so a version that is not currently allowed fails immediately rather than
    // after a multi-gigabyte transfer.
    const target = await resolveUploadTarget({
      project: context.project,
      kind: format?.kind ?? "video",
      videoId: input.videoId,
      folderId: (await resolveFolder(context.project._id, input.folderId))?._id ?? null,
      videoTitle: input.videoTitle,
      tagIds: input.tagIds?.map((id) => new ObjectId(id)),
      displayName: sanitizeDisplayName(input.fileName),
      userId: context.user.id,
      defaultInternalReviewerIds: context.project.defaultInternalReviewerIds ?? [],
      defaultClientReviewerIds: context.project.defaultClientReviewerIds ?? [],
    });

    const session = await createUploadSession({
      projectId: context.project._id,
      userId: context.user.id,
      fileName: input.fileName,
      mimeType: input.mimeType,
      byteSize: input.byteSize,
      videoId: target.video._id,
      basedOnAssetId:
        input.basedOnAssetId != null
          ? new ObjectId(input.basedOnAssetId)
          : (target.basedOn?._id ?? null),
      changeSummary: input.changeSummary,
      clientReviewType: input.clientReviewType,
    });

    return jsonCreated({ ...session, videoId: target.video._id.toHexString() });
  } catch (error) {
    return handleRouteError(error, { action: "upload.session.create" });
  }
}
