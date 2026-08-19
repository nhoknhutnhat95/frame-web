import { ObjectId } from "mongodb";
import { createVideoSchema, listVideosQuerySchema } from "@/schemas/workflow";
import { assertCan, requireProjectContext } from "@/server/permissions/permission-service";
import { createVideo, getVideoDto, listVideos } from "@/server/videos/video-service";
import { resolveTagIds } from "@/server/tags/tag-service";
import { recordActivity } from "@/server/activity/activity-service";
import { idToString } from "@/server/db/serialize";
import { handleRouteError, jsonCreated, jsonOk, readJsonBody } from "@/server/http/respond";
import type { VideoVersionWorkflowStatus } from "@/server/db/collections";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: RouteContext<"/api/projects/[projectId]/videos">) {
  try {
    const { projectId } = await ctx.params;
    const url = new URL(request.url);
    const query = listVideosQuerySchema.parse({
      tagIds: url.searchParams.get("tagIds") ?? undefined,
      status: url.searchParams.get("status") ?? undefined,
      search: url.searchParams.get("search") ?? undefined,
      sort: url.searchParams.get("sort") ?? undefined,
      cursor: url.searchParams.get("cursor") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });

    const context = await requireProjectContext(projectId);
    assertCan(context, "video.view");

    const tagIds = query.tagIds
      ? await resolveTagIds(context.project._id, query.tagIds.split(",").filter(Boolean))
      : undefined;

    const page = await listVideos({
      projectId: context.project._id,
      tagIds,
      workflowStatuses: query.status
        ? (query.status.split(",").filter(Boolean) as VideoVersionWorkflowStatus[])
        : undefined,
      search: query.search,
      sort: query.sort,
      cursor: query.cursor,
      limit: query.limit,
      // A client reviewer only ever sees what reached the client stage.
      clientVisibleOnly: context.isClientReviewerOnly,
    });

    return jsonOk(page);
  } catch (error) {
    return handleRouteError(error, { action: "video.list" });
  }
}

export async function POST(
  request: Request,
  ctx: RouteContext<"/api/projects/[projectId]/videos">,
) {
  try {
    const { projectId } = await ctx.params;
    const input = createVideoSchema.parse(await readJsonBody(request));

    const context = await requireProjectContext(projectId);
    assertCan(context, "video.create");

    const video = await createVideo({
      project: context.project,
      title: input.title,
      description: input.description,
      tagIds: input.tagIds.map((id) => new ObjectId(id)),
      internalReviewerIds: input.internalReviewerIds,
      clientReviewerIds: input.clientReviewerIds,
      createdBy: context.user.id,
    });

    await recordActivity({
      workspaceId: context.workspace._id,
      projectId: context.project._id,
      videoId: video._id,
      actor: { type: "user", userId: context.user.id },
      action: "video.created",
      entityType: "video",
      entityId: idToString(video._id),
      summary: `Created the video "${video.title}"`,
    });

    return jsonCreated(await getVideoDto(video));
  } catch (error) {
    return handleRouteError(error, { action: "video.create" });
  }
}
