import { conflict, ERROR_CODES } from "@/lib/errors";
import { submitInternalSchema } from "@/schemas/workflow";
import { assertCan } from "@/server/permissions/permission-service";
import { requireVersionAccess } from "@/server/workflow/version-access";
import { performTransition } from "@/server/workflow/workflow-service";
import { serializeVersion } from "@/server/videos/video-service";
import { handleRouteError, jsonOk, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Sends a draft into internal review, carrying the chosen client review type. */
export async function POST(
  request: Request,
  ctx: RouteContext<"/api/versions/[assetId]/submit-internal">,
) {
  try {
    const { assetId } = await ctx.params;
    const input = submitInternalSchema.parse(await readJsonBody(request));

    const access = await requireVersionAccess(assetId);
    assertCan(access, "review.submitInternal");

    // Only a processed file can be reviewed; the workflow status is separate
    // from the upload status on purpose.
    if (access.version.status !== "ready") {
      throw conflict(
        ERROR_CODES.ASSET_NOT_READY,
        "This version is still processing. Wait until it is ready to submit it.",
      );
    }

    const result = await performTransition({
      video: access.video,
      version: access.version,
      action: "submit_internal",
      actor: {
        userId: access.user.id,
        roles: access.projectRoles,
        isWorkspaceAdmin: access.isWorkspaceAdmin,
      },
      clientReviewType: input.clientReviewType,
      expectedRevision: input.expectedRevision,
    });

    return jsonOk(serializeVersion(result.version, access.video));
  } catch (error) {
    return handleRouteError(error, { action: "workflow.submit_internal" });
  }
}
