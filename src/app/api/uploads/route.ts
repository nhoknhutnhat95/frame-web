import { ObjectId } from "mongodb";
import { createUploadSessionSchema } from "@/schemas/upload";
import { assertCan, requireProjectContext } from "@/server/permissions/permission-service";
import { createUploadSession } from "@/server/upload/upload-service";
import { resolveUploadTarget } from "@/server/upload/version-upload";
import { resolveFolder } from "@/server/folders/folder-service";
import { sanitizeDisplayName } from "@/server/storage/sanitize";
import { handleRouteError, jsonCreated, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const input = createUploadSessionSchema.parse(await readJsonBody(request));

    const context = await requireProjectContext(input.projectId);
    assertCan(context, "version.upload");

    // Resolve which video this upload belongs to *before* accepting any bytes,
    // so a version that is not currently allowed fails immediately rather than
    // after a multi-gigabyte transfer.
    const target = await resolveUploadTarget({
      project: context.project,
      videoId: input.videoId,
      folderId: (await resolveFolder(context.project._id, input.folderId))?._id ?? null,
      videoTitle: input.videoTitle,
      displayName: sanitizeDisplayName(input.fileName),
      userId: context.user.id,
      defaultInternalReviewerIds: context.project.defaultInternalReviewerIds ?? [],
      defaultClientReviewerIds: context.project.defaultClientReviewerIds ?? [],
    });

    const session = await createUploadSession({
      workspaceId: context.workspace._id,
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
