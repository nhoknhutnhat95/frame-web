import { ObjectId } from "mongodb";
import { createVideoSchema, listVideosQuerySchema } from "@/schemas/workflow";
import { assertCan, requireProjectContext } from "@/server/permissions/permission-service";
import { createVideo, getVideoDto, listVideos } from "@/server/videos/video-service";
import { resolveTagIds } from "@/server/tags/tag-service";
import { resolveFolder } from "@/server/folders/folder-service";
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
      folderId: url.searchParams.get("folderId") ?? undefined,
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

    // Searching or filtering looks across the whole project: narrowing to the
    // folder someone happens to be standing in would hide the match they are
    // looking for.
    const isNarrowed = Boolean(query.search || query.tagIds || query.status);
    const folder = isNarrowed ? null : await resolveFolder(context.project._id, query.folderId);

    const page = await listVideos({
      projectId: context.project._id,
      folderId: isNarrowed ? undefined : (folder?._id ?? null),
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
      viewer: { userId: context.user.id, projectRoles: context.projectRoles },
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
      folderId: (await resolveFolder(context.project._id, input.folderId))?._id ?? null,
      title: input.title,
      description: input.description,
      tagIds: input.tagIds.map((id) => new ObjectId(id)),
      internalReviewerIds: input.internalReviewerIds,
      clientReviewerIds: input.clientReviewerIds,
      link: input.linkUrl ? { url: input.linkUrl } : null,
      createdBy: context.user.id,
    });

    await recordActivity({
      projectId: context.project._id,
      videoId: video._id,
      actor: { type: "user", userId: context.user.id },
      action: "video.created",
      entityType: "video",
      entityId: idToString(video._id),
      summary: video.link ? `Thêm link kịch bản "${video.title}"` : `Tạo nội dung "${video.title}"`,
    });

    return jsonCreated(
      await getVideoDto(video, {
        viewer: { userId: context.user.id, projectRoles: context.projectRoles },
      }),
    );
  } catch (error) {
    return handleRouteError(error, { action: "video.create" });
  }
}
