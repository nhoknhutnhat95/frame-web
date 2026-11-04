// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ProjectVideosTab } from "@/components/workflow/project-videos-tab";
import type { VideoSummaryDto } from "@/types/workflow-dto";

/**
 * How the board groups its cards.
 *
 * Not at all unless asked (D151): work no longer has to start from a script,
 * so grouping by one put most boards under a single "Không gắn kịch bản"
 * heading. Grouping by script then went altogether, and grouping by the day a
 * card was made took its place (D156).
 */

let query = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(query),
}));

afterEach(() => {
  cleanup();
  query = "";
  vi.useRealTimers();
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
    updatedAt: "2026-10-23T00:00:00.000Z",
    createdAt: "2026-10-23T00:00:00.000Z",
    ...overrides,
  };
}

function board(
  videos: VideoSummaryDto[] = [video("a"), video("b", { kind: "audio", durationMs: 3000 })],
) {
  render(
    <TooltipProvider>
      <ProjectVideosTab
        projectId="project-1"
        videos={videos}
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

  it("offers no grouping, by day, by tag or by status — and no longer by script", async () => {
    board();

    await userEvent.click(screen.getByRole("button", { name: "Không nhóm" }));

    expect(
      within(await screen.findByRole("menu"))
        .getAllByRole("menuitem")
        .map((row) => row.textContent),
    ).toEqual(["Không nhóm", "Nhóm theo ngày", "Nhóm theo thẻ", "Nhóm theo trạng thái"]);
  });

  it("no longer groups by script: a link that asks for it gets the board ungrouped", () => {
    query = "groupBy=script";
    board();

    expect(screen.queryByRole("heading", { name: /^Không gắn kịch bản/ })).toBeNull();
    expect(screen.getByRole("heading", { name: /^2 nội dung/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Không nhóm" })).toBeTruthy();
  });

  /** Cards made on three days, as Hanoi counts them, the board sorted by name. */
  const days = () => [
    video("monday", { title: "A", createdAt: "2026-10-20T03:00:00Z" }),
    video("yesterday", { title: "B", createdAt: "2026-10-22T10:00:00Z" }),
    video("today", { title: "C", createdAt: "2026-10-23T02:00:00Z" }),
    // 01:30 on the 23rd in Hanoi, though still the 22nd in UTC.
    video("past-midnight", { title: "D", createdAt: "2026-10-22T18:30:00Z" }),
  ];

  /** Each heading, and the cards under it. */
  const sections = () =>
    [...document.querySelectorAll("section")]
      .filter((section) => section.querySelector("h3"))
      .map((section) => ({
        heading: section.querySelector("h3")!.textContent,
        cards: [...section.querySelectorAll("[data-video-id]")].map((card) =>
          card.getAttribute("data-video-id"),
        ),
      }));

  it("groups by the day each card was made, newest day first", () => {
    // Noon on Friday the 23rd in Hanoi.
    vi.useFakeTimers({ now: new Date("2026-10-23T05:00:00Z"), toFake: ["Date"] });
    query = "groupBy=date";
    board(days());

    expect(screen.getByRole("button", { name: "Theo ngày" })).toBeTruthy();
    expect(sections()).toEqual([
      { heading: "Hôm nay2", cards: ["today", "past-midnight"] },
      { heading: "Hôm qua1", cards: ["yesterday"] },
      { heading: "Thứ Ba, 20/10/20261", cards: ["monday"] },
    ]);
  });

  it("puts the oldest day first when the board is sorted oldest first", () => {
    vi.useFakeTimers({ now: new Date("2026-10-23T05:00:00Z"), toFake: ["Date"] });
    query = "groupBy=date&sort=created-asc";
    board(days());

    expect(sections().map((section) => section.heading)).toEqual([
      "Thứ Ba, 20/10/20261",
      "Hôm qua1",
      "Hôm nay2",
    ]);
  });

  it("names a grouping it does not know as no grouping, which is what it shows", () => {
    query = "groupBy=pace";
    board();

    expect(screen.getByRole("button", { name: "Không nhóm" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /^2 nội dung/ })).toBeTruthy();
  });
});
