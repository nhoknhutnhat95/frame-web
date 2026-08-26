import { ObjectId } from "mongodb";
import { listActivity } from "@/server/activity/activity-service";
import { requireSession } from "@/server/auth/session";
import {
  listAccessibleProjectIds,
  listClientOnlyProjectIds,
} from "@/server/permissions/permission-service";
import { handleRouteError, jsonOk } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    // The feed used to be scoped by a workspace id in the query string. It is
    // scoped by who is asking now, which is one fewer thing a caller can get
    // wrong and one fewer id to guess at.
    const user = await requireSession();

    // Scope is resolved before the query runs, never filtered afterwards.
    const [visibleProjectIds, clientOnlyProjectIds] = await Promise.all([
      listAccessibleProjectIds(user.id),
      listClientOnlyProjectIds(user.id),
    ]);

    const projectId = url.searchParams.get("projectId");
    const videoId = url.searchParams.get("videoId");

    const page = await listActivity({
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
