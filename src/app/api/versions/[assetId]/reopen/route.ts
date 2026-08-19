import { reopenSchema } from "@/schemas/workflow";
import { assertCan } from "@/server/permissions/permission-service";
import { requireVersionAccess } from "@/server/workflow/version-access";
import { performTransition } from "@/server/workflow/workflow-service";
import { serializeVersion } from "@/server/videos/video-service";
import { handleRouteError, jsonOk, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Admin reopen, which always requires a stated reason and is logged. */
export async function POST(request: Request, ctx: RouteContext<"/api/versions/[assetId]/reopen">) {
  try {
    const { assetId } = await ctx.params;
    const input = reopenSchema.parse(await readJsonBody(request));

    const access = await requireVersionAccess(assetId);
    assertCan(access, "review.override");

    const result = await performTransition({
      video: access.video,
      version: access.version,
      action: "reopen",
      actor: {
        userId: access.user.id,
        roles: access.projectRoles,
        isWorkspaceAdmin: access.isWorkspaceAdmin,
      },
      overrideReason: input.reason,
      note: input.reason,
      expectedRevision: input.expectedRevision,
    });

    return jsonOk(serializeVersion(result.version, access.video));
  } catch (error) {
    return handleRouteError(error, { action: "workflow.reopen" });
  }
}
