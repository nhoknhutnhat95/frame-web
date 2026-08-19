import { internalDecisionSchema } from "@/schemas/workflow";
import { assertCan } from "@/server/permissions/permission-service";
import {
  assertAssignedReviewer,
  requireVersionAccess,
} from "@/server/workflow/version-access";
import { performTransition } from "@/server/workflow/workflow-service";
import { serializeVersion } from "@/server/videos/video-service";
import { handleRouteError, jsonOk, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The internal reviewer's decision.
 *
 * Approving here does not approve the content: it hands the version to the
 * client and starts the review deadline.
 */
export async function POST(
  request: Request,
  ctx: RouteContext<"/api/versions/[assetId]/internal-decision">,
) {
  try {
    const { assetId } = await ctx.params;
    const input = internalDecisionSchema.parse(await readJsonBody(request));

    const access = await requireVersionAccess(assetId);

    // An admin without the role may still act, but only as a recorded override.
    if (!input.overrideReason) {
      assertCan(access, "review.internalDecision");
      assertAssignedReviewer(access, "internal");
    } else {
      assertCan(access, "review.override");
    }

    const result = await performTransition({
      video: access.video,
      version: access.version,
      action: input.decision === "approve" ? "internal_approve" : "internal_request_changes",
      actor: {
        userId: access.user.id,
        // An override deliberately presents no roles, so the policy takes the
        // override path and demands a reason.
        roles: input.overrideReason ? [] : access.projectRoles,
        isWorkspaceAdmin: access.isWorkspaceAdmin,
      },
      note: input.note ?? null,
      overrideReason: input.overrideReason ?? null,
      clientReviewType: input.clientReviewType,
      expectedRevision: input.expectedRevision,
    });

    return jsonOk(serializeVersion(result.version, access.video));
  } catch (error) {
    return handleRouteError(error, { action: "workflow.internal_decision" });
  }
}
