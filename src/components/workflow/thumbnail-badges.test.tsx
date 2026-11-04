// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { VideoCard } from "@/components/workflow/video-card";
import { KindTag } from "@/components/media/kind-icon";
import { DEFAULT_APPEARANCE } from "@/lib/board-appearance";
import type { VideoSummaryDto } from "@/types/workflow-dto";

/**
 * The facts drawn over a thumbnail — version, kind, open comments, length —
 * at 12px. At 10px they were the smallest words on the board, and they are
 * read over a picture, at a glance.
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

afterEach(cleanup);

function video(overrides: Partial<VideoSummaryDto> = {}): VideoSummaryDto {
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
    currentVersionNumber: 3,
    approvedVersionId: null,
    approvedVersionNumber: null,
    workflowStatus: "pending_internal_review",
    isBeingRevised: false,
    kind: "video",
    posterUrl: null,
    durationMs: 83_000,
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
    unresolvedFeedbackCount: 7,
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

function card(overrides: Partial<VideoSummaryDto> = {}) {
  render(
    <TooltipProvider>
      <VideoCard
        video={video(overrides)}
        tags={[]}
        href="/videos/video-1"
        projectId="project-1"
        viewerId={null}
        canEdit={false}
        canAdminister={false}
        canDeleteOwnDraft={false}
        canRate={false}
        canManageFolders={false}
        canAssignTags={false}
        onMove={vi.fn()}
        onDragStart={vi.fn()}
        appearance={DEFAULT_APPEARANCE}
      />
    </TooltipProvider>,
  );
}

/** The badge a piece of text sits in. */
function badgeOf(text: string): HTMLElement {
  const [element] = screen.getAllByText(text, { selector: "span" });
  return element;
}

describe("the facts on a thumbnail", () => {
  it("are 12px, every one of them", () => {
    card();

    for (const text of ["v3", "Video", "7", "1:23"]) {
      expect(badgeOf(text).className, text).toContain("text-xs");
      expect(badgeOf(text).className, text).not.toContain("text-[10px]");
    }
  });

  it("include the pixel size where there is no length", () => {
    card({ kind: "image", durationMs: null });

    expect(badgeOf("1920 × 1080").className).toContain("text-xs");
  });

  it("leave the kind small in a row, beside a title", () => {
    render(<KindTag kind="audio" />);

    expect(badgeOf("Âm thanh").className).toContain("text-[10px]");
  });
});
