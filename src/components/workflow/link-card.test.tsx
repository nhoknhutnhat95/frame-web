// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { VideoCard } from "@/components/workflow/video-card";
import { LinkDialog } from "@/components/workflow/link-dialog";
import { ProjectVideosTab } from "@/components/workflow/project-videos-tab";
import { DEFAULT_APPEARANCE } from "@/lib/board-appearance";
import { linkHost, normalizeLinkInput } from "@/lib/script-links";
import type { VideoSummaryDto } from "@/types/workflow-dto";

/**
 * A card that is only a web address (D154): a script kept somewhere else,
 * opened in a new tab rather than reviewed here.
 */

const { apiFetch, query } = vi.hoisted(() => ({ apiFetch: vi.fn(), query: { value: "" } }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(query.value),
}));
vi.mock("@/lib/api-client", () => ({
  apiFetch: (...args: unknown[]) => apiFetch(...args),
  messageFor: (_error: unknown, fallback: string) => fallback,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  cleanup();
  apiFetch.mockReset();
  query.value = "";
  vi.restoreAllMocks();
});

const SCRIPT_URL = "https://docs.google.com/document/d/abc123/edit";

function card(id: string, overrides: Partial<VideoSummaryDto> = {}): VideoSummaryDto {
  return {
    id,
    projectId: "project-1",
    title: "Kịch bản tập 1",
    description: "",
    lifecycleStatus: "active",
    tagIds: [],
    folderId: null,
    byteSize: 0,
    versions: [],
    currentVersionId: null,
    currentVersionNumber: 0,
    approvedVersionId: null,
    approvedVersionNumber: null,
    workflowStatus: null,
    isBeingRevised: false,
    kind: "video",
    posterUrl: null,
    durationMs: null,
    width: null,
    height: null,
    processingStatus: null,
    processingError: null,
    playback: "unplayable",
    uploadState: null,
    createdByName: "Minh",
    createdById: "user-1",
    deleteRemoves: "asset",
    internalReviewerIds: [],
    clientReviewerIds: [],
    isWaitingOnViewer: false,
    acceptsVersion: true,
    canStartAssets: false,
    scriptVideoId: null,
    link: { url: SCRIPT_URL, host: "docs.google.com" },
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

function linkCard() {
  render(
    <TooltipProvider>
      <VideoCard
        video={card("link-1")}
        tags={[]}
        href="/projects/project-1/videos/link-1"
        projectId="project-1"
        viewerId="user-1"
        canEdit
        canAdminister={false}
        canDeleteOwnDraft
        canRate
        canManageFolders
        canAssignTags={false}
        onMove={vi.fn()}
        onDragStart={vi.fn()}
        // Offered to the board's cards; a link must not take it up.
        onUploadVersion={vi.fn()}
        appearance={DEFAULT_APPEARANCE}
      />
    </TooltipProvider>,
  );
}

describe("a link card", () => {
  it("opens its address in a tab of its own, handing nothing of this page over", () => {
    linkCard();

    const opener = screen.getByRole("link", { name: "Mở Kịch bản tập 1 ở tab mới" });
    expect(opener).toHaveAttribute("href", SCRIPT_URL);
    expect(opener).toHaveAttribute("target", "_blank");
    expect(opener).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("says it is a link and where it points, and nothing a file would", () => {
    linkCard();

    const cardElement = screen.getByTestId("video-card");
    expect(cardElement).toHaveAttribute("data-kind", "link");
    expect(cardElement).toHaveAttribute("data-processing", "ready");
    expect(within(cardElement).getByText("Link")).toBeTruthy();
    expect(within(cardElement).getByText("docs.google.com")).toBeTruthy();
    // No version number, no unfinished upload, no review stage.
    expect(within(cardElement).queryByText("v0")).toBeNull();
    expect(within(cardElement).queryByText("Tải lên chưa xong")).toBeNull();
    expect(screen.queryByTestId("video-status-panel")).toBeNull();
  });

  it("offers what a link can do, and nothing a file can", async () => {
    linkCard();

    await userEvent.click(screen.getByRole("button", { name: "Thao tác với Kịch bản tập 1" }));
    const items = within(await screen.findByRole("menu"))
      .getAllByRole("menuitem")
      .map((item) => item.textContent);

    expect(items).toEqual(
      expect.arrayContaining(["Mở link", "Chép link", "Sửa link", "Chuyển tới…", "Xoá"]),
    );
    for (const fileOnly of [
      "Mở",
      "Mở ở tab mới",
      "Tải xuống",
      "Tải lên bản mới",
      "Sửa thông tin",
    ]) {
      expect(items, fileOnly).not.toContain(fileOnly);
    }
  });

  it("opens the address from its menu as it does from its picture", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    linkCard();

    await userEvent.click(screen.getByRole("button", { name: "Thao tác với Kịch bản tập 1" }));
    await userEvent.click(within(await screen.findByRole("menu")).getByText("Mở link"));

    expect(open).toHaveBeenCalledWith(SCRIPT_URL, "_blank", "noopener,noreferrer");
  });
});

describe("the link dialog", () => {
  it("takes an address typed without its scheme, named after its site", async () => {
    apiFetch.mockResolvedValue({});
    render(
      <LinkDialog
        onOpenChange={vi.fn()}
        projectId="project-1"
        folderId="folder-1"
        editing={null}
      />,
    );

    await userEvent.type(screen.getByLabelText("Đường link"), "docs.google.com/document/d/abc123");
    await userEvent.click(screen.getByRole("button", { name: "Thêm" }));

    expect(apiFetch).toHaveBeenCalledWith("/api/projects/project-1/videos", {
      method: "POST",
      body: {
        title: "docs.google.com",
        linkUrl: "https://docs.google.com/document/d/abc123",
        folderId: "folder-1",
      },
    });
  });

  it("changes a link's name and address", async () => {
    apiFetch.mockResolvedValue({});
    render(
      <LinkDialog
        onOpenChange={vi.fn()}
        projectId="project-1"
        folderId={null}
        editing={{ id: "link-1", title: "Kịch bản tập 1", url: SCRIPT_URL }}
      />,
    );

    const address = screen.getByLabelText("Đường link");
    await userEvent.clear(address);
    await userEvent.type(address, "https://docs.google.com/document/d/xyz789/edit");
    await userEvent.click(screen.getByRole("button", { name: "Lưu" }));

    expect(apiFetch).toHaveBeenCalledWith("/api/videos/link-1", {
      method: "PATCH",
      body: {
        title: "Kịch bản tập 1",
        linkUrl: "https://docs.google.com/document/d/xyz789/edit",
      },
    });
  });

  it("sends nothing until there is an address", () => {
    render(
      <LinkDialog onOpenChange={vi.fn()} projectId="project-1" folderId={null} editing={null} />,
    );

    expect(screen.getByRole("button", { name: "Thêm" })).toBeDisabled();
  });
});

describe("the board", () => {
  function board(canCreate: boolean, videos: VideoSummaryDto[] = [card("link-1")]) {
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
          canCreate={canCreate}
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

  it("offers a script link on its own menu to whoever may add content", async () => {
    board(true);

    fireEvent.contextMenu(screen.getByRole("heading", { name: /nội dung/ }));

    expect(await screen.findByRole("menuitem", { name: "Link kịch bản…" })).toBeTruthy();
  });

  it("does not offer it to anybody else", () => {
    board(false);

    fireEvent.contextMenu(screen.getByRole("heading", { name: /nội dung/ }));

    expect(screen.queryByRole("menuitem", { name: "Link kịch bản…" })).toBeNull();
  });

  it("keeps links on the board when grouped by status, under their own heading", () => {
    query.value = "groupBy=status";
    board(false, [card("link-1"), card("draft-1", { link: null, workflowStatus: "draft" })]);

    expect(screen.getByRole("heading", { name: /^Link/ })).toBeTruthy();
    expect(document.querySelector('[data-video-id="link-1"]')).not.toBeNull();
  });
});

describe("an address as typed", () => {
  it.each([
    ["docs.google.com/document/d/abc", "https://docs.google.com/document/d/abc"],
    ["  https://example.com/a  ", "https://example.com/a"],
    ["http://example.com", "http://example.com"],
    ["", ""],
  ])("reads %j as %j", (typed, kept) => {
    expect(normalizeLinkInput(typed)).toBe(kept);
  });

  it("names a link by its site", () => {
    expect(linkHost("https://www.notion.so/team/Script-1")).toBe("notion.so");
    expect(linkHost("https://docs.google.com/document/d/abc")).toBe("docs.google.com");
  });
});
