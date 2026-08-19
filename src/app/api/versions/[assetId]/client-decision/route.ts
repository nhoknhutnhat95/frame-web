import { clientDecisionSchema } from "@/schemas/workflow";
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
 * The client reviewer's decision.
 *
 * Deliberately re-reads the version rather than trusting anything the browser
 * held: a countdown that has visually expired must not decide the outcome, and
 * the worker may already have auto-approved. The conditional update inside the
 * transition then settles the race.
 */
export async function POST(
  request: Request,
  ctx: RouteContext<"/api/versions/[assetId]/client-decision">,
) {
  try {
    const { assetId } = await ctx.params;
    const input = clientDecisionSchema.parse(await readJsonBody(request));

    const access = await requireVersionAccess(assetId);

    if (!input.overrideReason) {
      assertCan(access, "review.clientDecision");
      assertAssignedReviewer(access, "client");
    } else {
      assertCan(access, "review.override");
    }

    const result = await performTransition({
      video: access.video,
      version: access.version,
      action: input.decision === "approve" ? "client_approve" : "client_request_changes",
      actor: {
        userId: access.user.id,
        roles: input.overrideReason ? [] : access.projectRoles,
        isWorkspaceAdmin: access.isWorkspaceAdmin,
      },
      note: input.note ?? null,
      overrideReason: input.overrideReason ?? null,
      expectedRevision: input.expectedRevision,
    });

    return jsonOk(serializeVersion(result.version, access.video));
  } catch (error) {
    return handleRouteError(error, { action: "workflow.client_decision" });
  }
}
