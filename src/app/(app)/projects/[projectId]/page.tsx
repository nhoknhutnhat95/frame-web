import type { Metadata } from "next";
import { ProjectScreen } from "@/components/workflow/project-screen";
import type { ProjectTabKey } from "@/components/workflow/project-tabs";
import { requireProjectContext } from "@/server/permissions/permission-service";
import { listVideos } from "@/server/videos/video-service";
import { assetCountFor } from "@/server/projects/project-service";
import { guardPage } from "@/server/http/page-guard";
import { listTags } from "@/server/tags/tag-service";
import {
  breadcrumbFor,
  folderTree,
  listFolders,
  resolveFolder,
} from "@/server/folders/folder-service";
import { visibleVideoIdsFor } from "@/server/folders/folder-visibility";
import { listActivity } from "@/server/activity/activity-service";
import { listInvitations, listProjectMembers } from "@/server/projects/project-member-service";
import { resolveTagIds } from "@/server/tags/tag-service";
import type { VideoVersionWorkflowStatus } from "@/server/db/collections";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: PageProps<"/projects/[projectId]">): Promise<Metadata> {
  try {
    const { projectId } = await params;
    const { project } = await requireProjectContext(projectId);
    return { title: project.name };
  } catch {
    return { title: "Dự án" };
  }
}

const VALID_TABS: ProjectTabKey[] = ["videos", "queue", "activity", "members", "settings"];

export default async function ProjectPage({
  params,
  searchParams,
}: PageProps<"/projects/[projectId]">) {
  const { projectId } = await params;
  const query = await searchParams;

  const returnTo = `/projects/${projectId}`;
  const context = await guardPage(() => requireProjectContext(projectId), { returnTo });

  const canManageMembers = context.capabilities.has("project.members.manage");
  // Everyone in the project can see who else is in it; only an administrator
  // can change that, which is why the two are asked separately from here down.
  const canViewMembers = context.capabilities.has("project.members.view");
  // Named in the delete confirmation, so it has to be the project's real total
  // rather than the page of videos this screen happens to have loaded.
  const assetCount = await assetCountFor(context.project._id);
  const requestedTab = typeof query.tab === "string" ? (query.tab as ProjectTabKey) : "videos";
  // A tab nobody can open falls back rather than rendering an empty shell.
  const canOpenTab: Record<string, boolean> = {
    members: canViewMembers,
    settings: canManageMembers,
  };
  const activeTab: ProjectTabKey =
    VALID_TABS.includes(requestedTab) && (canOpenTab[requestedTab] ?? true)
      ? requestedTab
      : "videos";

  const tagFilter = typeof query.tagIds === "string" ? query.tagIds.split(",").filter(Boolean) : [];
  const search = typeof query.search === "string" ? query.search : undefined;
  const statusFilter =
    typeof query.status === "string"
      ? (query.status.split(",").filter(Boolean) as VideoVersionWorkflowStatus[])
      : undefined;

  // Searching or filtering looks across the whole project rather than the
  // folder someone is standing in, so a match is never hidden by where they
  // happen to be. Flattening asks for the same thing deliberately. The folder
  // chrome steps aside for both.
  const isFlattened = query.flatten === "1";
  const isNarrowed = isFlattened || Boolean(search || tagFilter.length > 0 || statusFilter?.length);
  const currentFolder = isNarrowed
    ? null
    : await guardPage(
        () =>
          resolveFolder(
            context.project._id,
            typeof query.folderId === "string" ? query.folderId : null,
          ),
        { returnTo },
      );

  const [tags, videos, folders, breadcrumb, folderOptions, members, invitations, activity] =
    await Promise.all([
      listTags(context.project._id),
      listVideos({
        projectId: context.project._id,
        folderId: isNarrowed ? undefined : (currentFolder?._id ?? null),
        tagIds:
          tagFilter.length > 0 ? await resolveTagIds(context.project._id, tagFilter) : undefined,
        workflowStatuses: statusFilter,
        search,
        sort: typeof query.sort === "string" ? query.sort : undefined,
        // A client reviewer never sees drafts or internally reviewed versions.
        clientVisibleOnly: context.isClientReviewerOnly,
        // Whose turn a video is depends on the roles the viewer holds, which
        // only the server knows.
        viewer: { userId: context.user.id, projectRoles: context.projectRoles },
        limit: 60,
      }),
      isNarrowed
        ? Promise.resolve([])
        : visibleVideoIdsFor(context).then((visibleVideoIds) =>
            listFolders({
              projectId: context.project._id,
              parentFolderId: currentFolder?._id ?? null,
              visibleVideoIds,
              posterUrlFor: (assetId) => `/api/assets/${assetId.toHexString()}/poster`,
            }),
          ),
      breadcrumbFor(currentFolder),
      folderTree(context.project._id).then((all) =>
        all.map((folder) => ({
          id: folder._id.toHexString(),
          name: folder.name,
          depth: folder.ancestorIds.length,
          parentFolderId: folder.parentFolderId?.toHexString() ?? null,
          ancestorIds: folder.ancestorIds.map((id) => id.toHexString()),
        })),
      ),
      canViewMembers ? listProjectMembers(context.project) : Promise.resolve([]),
      // Not members yet, and the queue of who has been asked is administration.
      canManageMembers ? listInvitations(context.project._id) : Promise.resolve([]),
      listActivity({
        projectId: context.project._id,
        clientOnlyProjectIds: context.isClientReviewerOnly
          ? new Set([context.project._id.toHexString()])
          : new Set(),
        limit: 30,
      }),
    ]);

  return (
    <ProjectScreen
      projectId={projectId}
      projectName={context.project.name}
      activeTab={activeTab}
      videos={videos.items}
      folders={folders}
      folderBreadcrumb={breadcrumb}
      folderOptions={folderOptions}
      currentFolderId={currentFolder?._id.toHexString() ?? null}
      canManageFolders={context.capabilities.has("folder.manage")}
      canAssignTags={context.capabilities.has("tag.assign")}
      tags={tags}
      members={members}
      invitations={invitations}
      activity={activity.items}
      activityCursor={activity.nextCursor}
      canUpload={context.capabilities.has("version.upload")}
      canViewMembers={canViewMembers}
      canManageMembers={canManageMembers}
      viewerRoles={context.projectRoles}
      canManageTags={context.capabilities.has("tag.manage")}
      isProjectArchived={context.project.status === "archived"}
      projectAssetCount={assetCount}
      canArchiveProject={context.capabilities.has("project.archive")}
      canDeleteProject={context.capabilities.has("project.delete")}
      viewerId={context.user.id}
      canEditVideos={context.capabilities.has("video.updateMetadata")}
      canAdministerVideos={context.capabilities.has("video.archive")}
      canDeleteOwnDraft={context.capabilities.has("video.deleteOwnDraft")}
      canRate={context.capabilities.has("video.rate")}
      defaultInternalReviewerIds={context.project.defaultInternalReviewerIds ?? []}
      defaultClientReviewerIds={context.project.defaultClientReviewerIds ?? []}
    />
  );
}
