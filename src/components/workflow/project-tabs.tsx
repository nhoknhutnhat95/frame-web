"use client";

import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ProjectVideosTab } from "@/components/workflow/project-videos-tab";
import { ReviewQueueTab } from "@/components/workflow/review-queue-tab";
import { MembersTab } from "@/components/workflow/members-tab";
import { ActivityFeed } from "@/components/workflow/activity-feed";
import { ProjectSettingsTab } from "@/components/workflow/project-settings-tab";
import type {
  ActivitySummaryDto,
  InvitationSummaryDto,
  ProjectMemberSummaryDto,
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
  workspaceId: string;
  workspaceSlug: string;
  workspaceName: string;
  projectId: string;
  projectName: string;
  activeTab: ProjectTabKey;
  videos: VideoSummaryDto[];
  tags: TagSummaryDto[];
  members: ProjectMemberSummaryDto[];
  invitations: InvitationSummaryDto[];
  activity: ActivitySummaryDto[];
  activityCursor: string | null;
  canManageMembers: boolean;
  canManageTags: boolean;
  canCreateVideo: boolean;
  canEditVideos: boolean;
  canAdministerVideos: boolean;
  viewerId: string | null;
  defaultInternalReviewerIds: string[];
  defaultClientReviewerIds: string[];
  onCreateVideo?: () => void;
}

export function ProjectTabs(props: ProjectTabsProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const tabs: Array<{ key: ProjectTabKey; label: string }> = [
    { key: "videos", label: "Videos" },
    { key: "queue", label: "Review queue" },
    { key: "activity", label: "Activity" },
    ...(props.canManageMembers
      ? ([
          { key: "members", label: "Members" },
          { key: "settings", label: "Settings" },
        ] as const)
      : []),
  ];

  function selectTab(tab: string) {
    const params = new URLSearchParams(searchParams.toString());
    if (tab === "videos") params.delete("tab");
    else params.set("tab", tab);
    router.replace(`?${params.toString()}`, { scroll: false });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm">
          <Link
            href={`/w/${props.workspaceSlug}`}
            className="truncate text-muted-foreground transition-colors duration-150 hover:text-foreground"
          >
            {props.workspaceName}
          </Link>
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate font-medium" aria-current="page">
            {props.projectName}
          </span>
        </nav>
      </header>

      <div className="shrink-0 border-b border-border px-4 pt-3">
        <Tabs value={props.activeTab} onValueChange={selectTab}>
          <TabsList>
            {tabs.map((tab) => (
              <TabsTrigger key={tab.key} value={tab.key}>
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>

      {props.activeTab === "videos" ? (
        <ProjectVideosTab
          workspaceSlug={props.workspaceSlug}
          projectId={props.projectId}
          videos={props.videos}
          tags={props.tags}
          canCreate={props.canCreateVideo}
          viewerId={props.viewerId}
          canEditVideos={props.canEditVideos}
          canAdministerVideos={props.canAdministerVideos}
          onCreate={props.onCreateVideo}
        />
      ) : null}

      {props.activeTab === "queue" ? (
        <ReviewQueueTab
          workspaceSlug={props.workspaceSlug}
          projectId={props.projectId}
          videos={props.videos}
          viewerId={props.viewerId}
        />
      ) : null}

      {props.activeTab === "activity" ? (
        <ActivityFeed
          workspaceId={props.workspaceId}
          projectId={props.projectId}
          initialItems={props.activity}
          initialCursor={props.activityCursor}
        />
      ) : null}

      {props.activeTab === "members" && props.canManageMembers ? (
        <MembersTab
          projectId={props.projectId}
          members={props.members}
          invitations={props.invitations}
        />
      ) : null}

      {props.activeTab === "settings" && props.canManageTags ? (
        <ProjectSettingsTab
          projectId={props.projectId}
          tags={props.tags}
          defaultInternalReviewerIds={props.defaultInternalReviewerIds}
          defaultClientReviewerIds={props.defaultClientReviewerIds}
        />
      ) : null}
    </div>
  );
}
