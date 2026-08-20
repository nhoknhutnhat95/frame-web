import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProjectScreen } from "@/components/workflow/project-screen";
import type { ProjectTabKey } from "@/components/workflow/project-tabs";
import {
  requireProjectContext,
  requireWorkspaceContextBySlug,
} from "@/server/permissions/permission-service";
import { listVideos } from "@/server/videos/video-service";
import { guardPage } from "@/server/http/page-guard";
import { listTags } from "@/server/tags/tag-service";
import { listActivity } from "@/server/activity/activity-service";
import { listInvitations, listProjectMembers } from "@/server/projects/project-member-service";
import { resolveTagIds } from "@/server/tags/tag-service";
import type { VideoVersionWorkflowStatus } from "@/server/db/collections";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: PageProps<"/w/[workspaceSlug]/projects/[projectId]">): Promise<Metadata> {
  try {
    const { projectId } = await params;
    const { project } = await requireProjectContext(projectId);
    return { title: project.name };
  } catch {
    return { title: "Project" };
  }
}

const VALID_TABS: ProjectTabKey[] = ["videos", "queue", "activity", "members", "settings"];

export default async function ProjectPage({
  params,
  searchParams,
}: PageProps<"/w/[workspaceSlug]/projects/[projectId]">) {
  const { workspaceSlug, projectId } = await params;
  const query = await searchParams;

  const returnTo = `/w/${workspaceSlug}/projects/${projectId}`;
  const { workspace } = await guardPage(() => requireWorkspaceContextBySlug(workspaceSlug), {
    returnTo,
  });
  const context = await guardPage(() => requireProjectContext(projectId), { returnTo });

  if (!context.project.workspaceId.equals(workspace._id)) notFound();

  const canManageMembers = context.capabilities.has("project.members.manage");
  const requestedTab = typeof query.tab === "string" ? (query.tab as ProjectTabKey) : "videos";
  const activeTab: ProjectTabKey =
    VALID_TABS.includes(requestedTab) &&
    // Admin-only tabs fall back rather than rendering an empty shell.
    (canManageMembers || !["members", "settings"].includes(requestedTab))
      ? requestedTab
      : "videos";

  const tagFilter = typeof query.tagIds === "string" ? query.tagIds.split(",").filter(Boolean) : [];
  const statusFilter =
    typeof query.status === "string"
      ? (query.status.split(",").filter(Boolean) as VideoVersionWorkflowStatus[])
      : undefined;

  const [tags, videos, members, invitations, activity] = await Promise.all([
    listTags(context.project._id),
    listVideos({
      projectId: context.project._id,
      tagIds:
        tagFilter.length > 0 ? await resolveTagIds(context.project._id, tagFilter) : undefined,
      workflowStatuses: statusFilter,
      search: typeof query.search === "string" ? query.search : undefined,
      sort: typeof query.sort === "string" ? query.sort : undefined,
      // A client reviewer never sees drafts or internally reviewed versions.
      clientVisibleOnly: context.isClientReviewerOnly,
      limit: 60,
    }),
    canManageMembers ? listProjectMembers(context.project) : Promise.resolve([]),
    canManageMembers ? listInvitations(context.project._id) : Promise.resolve([]),
    listActivity({
      workspaceId: workspace._id,
      projectId: context.project._id,
      clientOnlyProjectIds: context.isClientReviewerOnly
        ? new Set([context.project._id.toHexString()])
        : new Set(),
      limit: 30,
    }),
  ]);

  return (
    <ProjectScreen
      workspaceId={workspace._id.toHexString()}
      workspaceSlug={workspace.slug}
      workspaceName={workspace.name}
      projectId={projectId}
      projectName={context.project.name}
      activeTab={activeTab}
      videos={videos.items}
      tags={tags}
      members={members}
      invitations={invitations}
      activity={activity.items}
      activityCursor={activity.nextCursor}
      canUpload={context.capabilities.has("version.upload")}
      canManageMembers={canManageMembers}
      canManageTags={context.capabilities.has("tag.manage")}
      viewerId={context.user.id}
      canEditVideos={context.capabilities.has("video.updateMetadata")}
      canAdministerVideos={context.capabilities.has("video.archive")}
      defaultInternalReviewerIds={context.project.defaultInternalReviewerIds ?? []}
      defaultClientReviewerIds={context.project.defaultClientReviewerIds ?? []}
    />
  );
}
