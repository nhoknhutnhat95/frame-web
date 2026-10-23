// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ProjectVideosTab } from "@/components/workflow/project-videos-tab";
import type { VideoSummaryDto } from "@/types/workflow-dto";

/**
 * How the board groups its cards when nobody has asked (D151).
 *
 * Not at all: work no longer has to start from a script, so grouping by one put
 * most boards under a single "Không gắn kịch bản" heading. Grouping by script
 * is still there for whoever picks it.
 */

let query = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(query),
}));

afterEach(() => {
  cleanup();
  query = "";
});

function video(id: string, overrides: Partial<VideoSummaryDto> = {}): VideoSummaryDto {
  return {
    id,
    projectId: "project-1",
    title: `Nội dung ${id}`,
    description: "",
    lifecycleStatus: "active",
    tagIds: [],
    folderId: null,
    byteSize: 1024,
    versions: [],
    currentVersionId: `asset-${id}`,
    currentVersionNumber: 1,
    approvedVersionId: null,
    approvedVersionNumber: null,
    workflowStatus: "draft",
    isBeingRevised: false,
    kind: "video",
    posterUrl: null,
    durationMs: 5000,
    width: 1920,
    height: 1080,
    processingStatus: "ready",
    processingError: null,
    playback: "ready",
    createdByName: "Chris Creator",
    createdById: "user-1",
    deleteRemoves: "asset",
    internalReviewerIds: [],
    clientReviewerIds: [],
    isWaitingOnViewer: false,
    acceptsVersion: false,
    canStartAssets: false,
    scriptVideoId: null,
    link: null,
    rating: { average: null, count: 0, mine: null },
    unresolvedFeedbackCount: 0,
    isAutoApproved: false,
    reviewClock: null,
    approvedByName: null,
    waitingOnIds: [],
    waitingOnNames: [],
    updatedAt: "2026-10-23T00:00:00.000Z",
    createdAt: "2026-10-23T00:00:00.000Z",
    ...overrides,
  };
}

function board() {
  render(
    <TooltipProvider>
      <ProjectVideosTab
        projectId="project-1"
        videos={[video("a"), video("b", { kind: "audio", durationMs: 3000 })]}
        folders={[]}
        folderBreadcrumb={[]}
        folderOptions={[]}
        currentFolderId={null}
        tags={[]}
        viewerId={null}
        canCreate={false}
        canEditVideos={false}
        canAdministerVideos={false}
        canDeleteOwnDraft={false}
        canRate={false}
        canManageFolders={false}
        canAssignTags={false}
      />
    </TooltipProvider>,
  );
}

describe("the board's grouping", () => {
  it("is none unless asked, with no heading about scripts", () => {
    board();

    expect(screen.queryByRole("heading", { name: /^Không gắn kịch bản/ })).toBeNull();
    expect(screen.getByRole("heading", { name: /^2 nội dung/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Không nhóm" })).toBeTruthy();
  });

  it("still gathers what came from no script when grouping by script is asked for", () => {
    query = "groupBy=script";
    board();

    expect(screen.getByRole("heading", { name: /^Không gắn kịch bản/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Theo kịch bản" })).toBeTruthy();
  });

  it("names a grouping it does not know as no grouping, which is what it shows", () => {
    query = "groupBy=pace";
    board();

    expect(screen.getByRole("button", { name: "Không nhóm" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /^2 nội dung/ })).toBeTruthy();
  });
});
