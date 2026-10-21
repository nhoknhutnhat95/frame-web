import { ObjectId } from "mongodb";
import { createUploadSessionSchema } from "@/schemas/upload";
import { assertCan, requireProjectContext } from "@/server/permissions/permission-service";
import { assertAcceptableFile, createUploadSession } from "@/server/upload/upload-service";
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

    // Judged before anything is written. Resolving the target below can create
    // a card, and a file refused after that left the card behind, empty.
    const format = assertAcceptableFile(input);

    // Naming no card starts a new one, whatever the file is. A video, a sound
    // or a picture no longer has to come from a script; when one does, it names
    // that script's card and `resolveUploadTarget` makes it a card of its own.

    // Resolve which video this upload belongs to *before* accepting any bytes,
    // so a version that is not currently allowed fails immediately rather than
    // after a multi-gigabyte transfer.
    const target = await resolveUploadTarget({
      project: context.project,
      kind: format.kind,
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
