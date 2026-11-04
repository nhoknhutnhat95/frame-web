// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VideoStatusPanel } from "@/components/workflow/video-status-panel";
import { WorkflowBar } from "@/components/workflow/workflow-bar";
import { ReviewQueueTab } from "@/components/workflow/review-queue-tab";
import type {
  VersionSummaryDto,
  VideoSummaryDto,
  WorkflowCapabilitiesDto,
} from "@/types/workflow-dto";

/**
 * "Đang sửa", wherever a client sees a video the team is revising (D148).
 *
 * The version they asked changes on is shown with that word rather than its
 * own status — superseded, or reopened, either of which would tell them less —
 * on the card, in their queue and above the player, where a line says why
 * nothing newer is there yet.
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

afterEach(cleanup);

function card(overrides: Partial<VideoSummaryDto> = {}): VideoSummaryDto {
  return {
    id: "video-1",
    projectId: "project-1",
    title: "Phim quảng cáo",
    description: "",
    lifecycleStatus: "active",
    tagIds: [],
    folderId: null,
    byteSize: 1024,
    versions: [],
    currentVersionId: "asset-1",
    currentVersionNumber: 1,
    approvedVersionId: null,
    approvedVersionNumber: null,
    workflowStatus: "superseded",
    isBeingRevised: true,
    kind: "video",
    posterUrl: null,
    durationMs: 1000,
    width: 1920,
    height: 1080,
    processingStatus: "ready",
    processingError: null,
    playback: "ready",
    uploadState: null,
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
    updatedAt: "2026-10-22T00:00:00.000Z",
    createdAt: "2026-10-22T00:00:00.000Z",
    ...overrides,
  };
}

const clientCapabilities: WorkflowCapabilitiesDto = {
  canDecideInternal: false,
  canDecideClient: true,
  canUploadVersion: false,
  canComment: true,
  canAssignTags: false,
  canShare: false,
  canEditMetadata: false,
  canRate: true,
  canOverride: false,
  canManageMembers: false,
  canManageTags: false,
  isClientReviewer: true,
  isUploader: false,
  isViewingOldVersion: false,
};

function version(overrides: Partial<VersionSummaryDto> = {}): VersionSummaryDto {
  return {
    id: "asset-1",
    versionNumber: 1,
    workflowStatus: "superseded",
    isBeingRevised: true,
    isCurrent: true,
    isApproved: false,
    internalDueAt: null,
    ...overrides,
  } as VersionSummaryDto;
}

describe("a video the team is revising, as a client sees it", () => {
  it("reads 'Đang sửa' on its card, with who has it", () => {
    render(<VideoStatusPanel video={card()} />);
    const panel = screen.getByTestId("video-status-panel");

    expect(panel).toHaveAttribute("data-status", "being_revised");
    expect(within(panel).getByTestId("workflow-status")).toHaveTextContent("Đang sửa");
    expect(panel).toHaveTextContent("Đội làm đang sửa theo góp ý");
    // Not the version's own status, which would say it had been replaced.
    expect(panel).not.toHaveTextContent("Đã thay thế");
  });

  it("says why nothing newer is above the player", () => {
    render(
      <WorkflowBar
        version={version()}
        request={null}
        capabilities={clientCapabilities}
        videoTitle="Phim quảng cáo"
      />,
    );

    expect(screen.getByTestId("workflow-status")).toHaveAttribute("data-status", "being_revised");
    expect(screen.getByTestId("being-revised-note")).toHaveTextContent(
      "Đội làm đang sửa theo góp ý của bạn. Bản mới sẽ hiện ở đây khi sẵn sàng để bạn duyệt.",
    );
  });

  it("says nothing of the kind on a version that is not being revised", () => {
    render(
      <WorkflowBar
        version={version({ workflowStatus: "client_changes_requested", isBeingRevised: false })}
        request={null}
        capabilities={clientCapabilities}
        videoTitle="Phim quảng cáo"
      />,
    );

    expect(screen.queryByTestId("being-revised-note")).toBeNull();
    expect(screen.getByTestId("workflow-status")).toHaveTextContent("Khách yêu cầu sửa");
  });

  it("stays in their queue among the changes they asked for", () => {
    render(<ReviewQueueTab projectId="project-1" videos={[card()]} />);

    const group = screen.getByRole("heading", { name: /Yêu cầu sửa/ }).closest("section");
    expect(group).not.toBeNull();
    expect(within(group as HTMLElement).getByText("Phim quảng cáo")).toBeInTheDocument();
    expect(within(group as HTMLElement).getByTestId("workflow-status")).toHaveTextContent(
      "Đang sửa",
    );
  });
});
