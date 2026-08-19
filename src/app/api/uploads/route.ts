import { createUploadSessionSchema } from "@/schemas/upload";
import { requireProjectAccess } from "@/server/permissions/access";
import { createUploadSession } from "@/server/upload/upload-service";
import { handleRouteError, jsonCreated, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const input = createUploadSessionSchema.parse(await readJsonBody(request));
    const { project, user, workspace } = await requireProjectAccess(
      input.projectId,
      "version.upload",
    );

    const session = await createUploadSession({
      workspaceId: workspace._id,
      projectId: project._id,
      userId: user.id,
      fileName: input.fileName,
      mimeType: input.mimeType,
      byteSize: input.byteSize,
    });

    return jsonCreated(session);
  } catch (error) {
    return handleRouteError(error, { action: "upload.session.create" });
  }
}
