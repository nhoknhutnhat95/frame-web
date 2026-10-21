"use client";

import { useEffect, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  ChevronRight,
  Clock,
  LayoutGrid,
  History,
  ListChecks,
  Plus,
  Settings2,
  UserRound,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PROJECT_ROLE_DESCRIPTIONS, PROJECT_ROLE_LABELS } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ProjectVideosTab } from "@/components/workflow/project-videos-tab";
import { ReviewQueueTab } from "@/components/workflow/review-queue-tab";
import { MembersTab } from "@/components/workflow/members-tab";
import { ActivityFeed } from "@/components/workflow/activity-feed";
import { ProjectSettingsTab } from "@/components/workflow/project-settings-tab";
import type {
  ActivitySummaryDto,
  FolderCrumbDto,
  FolderOptionDto,
  FolderSummaryDto,
  InvitationSummaryDto,
  ProjectMemberSummaryDto,
  ProjectRoleDto,
  TagSummaryDto,
  VideoSummaryDto,
} from "@/types/workflow-dto";

/**
 * Project overview.
 *
 * The active tab lives in the URL so a link points at what the sender was
 * looking at, and admin-only tabs are simply absent for everyone else rather
 * than rendered and disabled.
 */

export type ProjectTabKey = "videos" | "queue" | "activity" | "members" | "settings";

interface ProjectTabsProps {
  projectId: string;
  projectName: string;
  activeTab: ProjectTabKey;
  videos: VideoSummaryDto[];
  tags: TagSummaryDto[];
  members: ProjectMemberSummaryDto[];
  invitations: InvitationSummaryDto[];
  activity: ActivitySummaryDto[];
  activityCursor: string | null;
  /** Everyone in the project; the roster is not administration. */
  canViewMembers: boolean;
  canManageMembers: boolean;
  /** What the viewer holds here, shown beside the project name. */
  viewerRoles: ProjectRoleDto[];
  canManageTags: boolean;
  /** Whether the project is put away, and who may put it away or remove it. */
  isProjectArchived: boolean;
  projectAssetCount: number;
  canArchiveProject: boolean;
  canDeleteProject: boolean;
  canCreateVideo: boolean;
  folders: FolderSummaryDto[];
  folderBreadcrumb: FolderCrumbDto[];
  folderOptions: FolderOptionDto[];
  currentFolderId: string | null;
  canManageFolders: boolean;
  canAssignTags: boolean;
  canEditVideos: boolean;
  canAdministerVideos: boolean;
  canDeleteOwnDraft: boolean;
  canRate: boolean;
  viewerId: string | null;
  defaultInternalReviewerIds: string[];
  defaultClientReviewerIds: string[];
  onCreateVideo?: () => void;
  /** Opens the upload dialog already aimed at one video. */
  onUploadVersion?: (video: VideoSummaryDto) => void;
  /** Starts a new asset from a script. */
  onStartAsset?: (video: VideoSummaryDto) => void;
  /** Opens the file picker for one or more videos. */
  onUploadAsset?: () => void;
}

export function ProjectTabs(props: ProjectTabsProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  // In flight means somebody still has to do something. Drafts are nobody's
  // turn yet and approved work is finished, so neither belongs in the count a
  // person glances at to decide whether the queue is worth opening.
  const inFlight = props.videos.filter(
    (video) =>
      video.workflowStatus != null &&
      video.workflowStatus !== "draft" &&
      video.workflowStatus !== "approved" &&
      video.workflowStatus !== "superseded" &&
      video.workflowStatus !== "archived",
  ).length;

  // Answered on the server: an unassigned review stage is open to anyone
  // holding the role, and the screen does not know which roles the viewer has.
  const waitingOnViewer = props.videos.filter((video) => video.isWaitingOnViewer).length;

  const tabs: Array<{
    key: ProjectTabKey;
    label: string;
    icon: typeof LayoutGrid;
    count?: number;
    /** Draws the count in the accent colour: this many need the viewer. */
    urgent?: boolean;
  }> = [
    // The tab still keys on "videos" — that is the URL and the collection — but
    // what it holds is no longer only video, and a filmstrip beside a board of
    // photographs says otherwise.
    { key: "videos", label: "Nội dung", icon: LayoutGrid, count: props.videos.length },
    {
      key: "queue",
      label: "Hàng chờ duyệt",
      icon: ListChecks,
      count: inFlight,
      urgent: waitingOnViewer > 0,
    },
    { key: "activity", label: "Hoạt động", icon: History },
    // The roster is open to everyone in the project; the settings behind it
    // are not, so the two tabs are offered on their own terms.
    ...(props.canViewMembers
      ? [
          {
            key: "members" as const,
            label: "Thành viên",
            icon: Users,
            count: props.members.length,
          },
        ]
      : []),
    ...(props.canManageMembers
      ? [{ key: "settings" as const, label: "Thiết lập", icon: Settings2 }]
      : []),
  ];

  function selectTab(tab: string) {
    const params = new URLSearchParams(searchParams.toString());
    if (tab === "videos") params.delete("tab");
    else params.set("tab", tab);
    router.replace(`?${params.toString()}`, { scroll: false });
  }

  // On a phone the strip scrolls sideways, so the tab a link points at has to
  // be brought into view rather than left somewhere off to the right. The
  // optional call is for jsdom, which has no scrollIntoView.
  const stripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    stripRef.current
      ?.querySelector<HTMLElement>('[data-slot="tabs-trigger"][data-state="active"]')
      ?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
  }, [props.activeTab]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="shrink-0 border-b border-border px-4">
        <div className="flex h-12 items-center gap-3">
          <nav aria-label="Đường dẫn" className="flex min-w-0 items-center gap-1.5 text-sm">
            <Link
              href={`/projects`}
              className="truncate text-muted-foreground transition-colors duration-150 hover:text-foreground"
            ></Link>
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="truncate font-medium" aria-current="page">
              {props.projectName}
            </span>
          </nav>

          {/* What the viewer may do here, said plainly rather than left to be
              inferred from which buttons happen to be missing. A person can
              hold several roles at once, so every one of them is named. */}
          {props.viewerRoles.length > 0 ? (
            <Badge
              variant="outline"
              className="gap-1"
              data-testid="viewer-role"
              title={props.viewerRoles
                .map((role) => `${PROJECT_ROLE_LABELS[role]}: ${PROJECT_ROLE_DESCRIPTIONS[role]}`)
                .join("\n")}
            >
              <UserRound aria-hidden />
              <span className="sr-only">Vai trò của bạn: </span>
              {props.viewerRoles.map((role) => PROJECT_ROLE_LABELS[role]).join(", ")}
            </Badge>
          ) : null}

          <div className="ml-auto flex shrink-0 items-center gap-2">
            {waitingOnViewer > 0 ? (
              <button
                type="button"
                onClick={() => selectTab("queue")}
                // On a phone the words go and the count stays. Beside the role
                // badge and the upload button, the whole sentence pushed the
                // row past the edge of a 375px screen — which every admin saw
                // once uploads began going straight to review (D143).
                aria-label={`${waitingOnViewer} đang chờ bạn`}
                title={`${waitingOnViewer} đang chờ bạn`}
                className="flex items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 px-2 py-1 text-xs font-medium text-primary transition-colors duration-150 hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <Clock className="size-3.5" aria-hidden />
                {waitingOnViewer}
                <span className="hidden sm:inline">đang chờ bạn</span>
              </button>
            ) : null}

            {/* The plus alone on a phone, for the same reason: with the role
                and the count beside it, the label left the project's own name
                no room at all. */}
            {props.canCreateVideo ? (
              <Button size="sm" onClick={props.onCreateVideo} aria-label="Nội dung mới">
                <Plus aria-hidden />
                <span className="hidden sm:inline">Nội dung mới</span>
              </Button>
            ) : null}
          </div>
        </div>

        {/* Five tabs do not fit a phone. The strip scrolls under a thumb
            instead of cutting the last three off. The padding below keeps the
            active tab's underline — drawn a few pixels under its trigger —
            inside the scroll box, where the clipping cannot reach it, and the
            negative margin gives that space back so the header keeps its
            height. */}
        <div ref={stripRef} className="-mx-4 -mb-1.5 scrollbar-none overflow-x-auto px-4 pb-1.5">
          <Tabs value={props.activeTab} onValueChange={selectTab}>
            <TabsList variant="line" className="h-9 gap-4">
              {tabs.map((tab) => {
                const Icon = tab.icon;
                return (
                  <TabsTrigger key={tab.key} value={tab.key} className="flex-none gap-2 px-0">
                    <Icon aria-hidden />
                    {tab.label}
                    {tab.count != null && tab.count > 0 ? (
                      <span
                        className={cn(
                          "rounded px-1 py-px text-[10px] font-semibold tabular-nums",
                          tab.urgent
                            ? "bg-primary/20 text-primary"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        {tab.count}
                      </span>
                    ) : null}
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </Tabs>
        </div>
      </header>

      {props.activeTab === "videos" ? (
        <ProjectVideosTab
          projectId={props.projectId}
          videos={props.videos}
          tags={props.tags}
          canCreate={props.canCreateVideo}
          folders={props.folders}
          folderBreadcrumb={props.folderBreadcrumb}
          folderOptions={props.folderOptions}
          currentFolderId={props.currentFolderId}
          canManageFolders={props.canManageFolders}
          canAssignTags={props.canAssignTags}
          canEditVideos={props.canEditVideos}
          canAdministerVideos={props.canAdministerVideos}
          canDeleteOwnDraft={props.canDeleteOwnDraft}
          canRate={props.canRate}
          viewerId={props.viewerId}
          onCreate={props.onCreateVideo}
          onUploadVersion={props.onUploadVersion}
          onStartAsset={props.onStartAsset}
          onUploadAsset={props.onUploadAsset}
        />
      ) : null}

      {props.activeTab === "queue" ? (
        <ReviewQueueTab projectId={props.projectId} videos={props.videos} />
      ) : null}

      {props.activeTab === "activity" ? (
        <ActivityFeed
          projectId={props.projectId}
          initialItems={props.activity}
          initialCursor={props.activityCursor}
        />
      ) : null}

      {props.activeTab === "members" && props.canViewMembers ? (
        <MembersTab
          projectId={props.projectId}
          members={props.members}
          invitations={props.invitations}
          canManage={props.canManageMembers}
          viewerId={props.viewerId}
        />
      ) : null}

      {props.activeTab === "settings" && props.canManageTags ? (
        <ProjectSettingsTab
          projectId={props.projectId}
          projectName={props.projectName}
          isArchived={props.isProjectArchived}
          assetCount={props.projectAssetCount}
          canArchiveProject={props.canArchiveProject}
          canDeleteProject={props.canDeleteProject}
          tags={props.tags}
          defaultInternalReviewerIds={props.defaultInternalReviewerIds}
          defaultClientReviewerIds={props.defaultClientReviewerIds}
        />
      ) : null}
    </div>
  );
}
