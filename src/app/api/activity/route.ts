import { ObjectId } from "mongodb";
import { badRequest } from "@/lib/errors";
import { listActivity } from "@/server/activity/activity-service";
import {
  listAccessibleProjectIds,
  listClientOnlyProjectIds,
  requireWorkspaceContext,
} from "@/server/permissions/permission-service";
import { handleRouteError, jsonOk } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const workspaceId = url.searchParams.get("workspaceId");
    if (!workspaceId) throw badRequest("workspaceId is required");

    const context = await requireWorkspaceContext(workspaceId);

    // Scope is resolved before the query runs, never filtered afterwards.
    const [visibleProjectIds, clientOnlyProjectIds] = await Promise.all([
      listAccessibleProjectIds(context.workspace._id, context.user.id, context.workspaceRole),
      listClientOnlyProjectIds(context.workspace._id, context.user.id, context.workspaceRole),
    ]);

    const projectId = url.searchParams.get("projectId");
    const videoId = url.searchParams.get("videoId");

    const page = await listActivity({
      workspaceId: context.workspace._id,
      projectId: projectId && ObjectId.isValid(projectId) ? new ObjectId(projectId) : undefined,
      videoId: videoId && ObjectId.isValid(videoId) ? new ObjectId(videoId) : undefined,
      visibleProjectIds,
      clientOnlyProjectIds,
      cursor: url.searchParams.get("cursor") ?? undefined,
      limit: Number(url.searchParams.get("limit") ?? 30),
    });

    return jsonOk(page);
  } catch (error) {
    return handleRouteError(error, { action: "activity.list" });
  }
}
