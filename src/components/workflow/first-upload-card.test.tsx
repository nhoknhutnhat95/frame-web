// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { VideoCard } from "@/components/workflow/video-card";
import {
  UploadsHereProvider,
  uploadsHereFrom,
  type CardUpload,
} from "@/components/upload/uploads-here";
import { DEFAULT_APPEARANCE } from "@/lib/board-appearance";
import type { VideoSummaryDto } from "@/types/workflow-dto";

/**
 * A card whose first version is still being uploaded (D163).
 *
 * It used to be drawn as a failed upload — red, "Tải lên chưa xong" — for as
 * long as the upload was going well. It is a wait: the person sending it sees
 * how far it has got, everybody else that it is on its way, and only an upload
 * that stopped says so, in amber rather than red.
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

afterEach(cleanup);

/** A card with no version yet, as the board lists it. */
function emptyCard(overrides: Partial<VideoSummaryDto> = {}): VideoSummaryDto {
  return {
    id: "video-1",
    projectId: "project-1",
    title: "Phao cứu sinh",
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
    playback: "preparing",
    uploadState: "uploading",
    createdByName: "Plus Admin",
    createdById: "user-1",
    deleteRemoves: "asset",
    internalReviewerIds: [],
    clientReviewerIds: [],
    isWaitingOnViewer: false,
    acceptsVersion: true,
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
    updatedAt: "2026-11-04T00:00:00.000Z",
    createdAt: "2026-11-04T00:00:00.000Z",
    ...overrides,
  };
}

function show(video: VideoSummaryDto, here: ReadonlyMap<string, CardUpload> = new Map()) {
  render(
    <TooltipProvider>
      <UploadsHereProvider value={here}>
        <VideoCard
          video={video}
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
      </UploadsHereProvider>
    </TooltipProvider>,
  );
  return screen.getByTestId("video-card");
}

/** Nothing on the card drawn in the colour of a fault. */
function expectNoFault(card: HTMLElement) {
  expect(within(card).queryByText(/Tải lên chưa xong|Không phát được/)).toBeNull();
  expect(card.querySelector(".text-destructive")).toBeNull();
  expect(card.querySelector('[data-status="failed"]')).toBeNull();
}

/** This browser, sending the card's file and a third of the way through it. */
const sendingHere = uploadsHereFrom([
  { videoId: "video-1", phase: "uploading", uploadedBytes: 37, totalBytes: 100 },
]);

describe("a card whose first upload is on its way", () => {
  it("shows the person sending it how far it has got", () => {
    const card = show(emptyCard(), sendingHere);

    expect(within(card).getByText("Đang tải lên 37%")).toBeTruthy();
    expect(within(card).getByTestId("card-upload-progress").firstElementChild).toHaveStyle({
      width: "37%",
    });
    expect(card).toHaveAttribute("data-upload", "uploading");
    expectNoFault(card);
  });

  it("tells everybody else only that it is being uploaded", () => {
    const card = show(emptyCard());

    expect(within(card).getAllByText("Đang tải lên…").length).toBeGreaterThan(0);
    expect(within(card).queryByText(/%/)).toBeNull();
    expect(within(card).queryByTestId("card-upload-progress")).toBeNull();
    expectNoFault(card);
  });

  it("takes the sender's own word over an older one from the server", () => {
    // The board was drawn while the server had not heard from it for a while.
    const card = show(
      emptyCard({ uploadState: "interrupted", playback: "unplayable" }),
      sendingHere,
    );

    expect(within(card).getByText("Đang tải lên 37%")).toBeTruthy();
    expectNoFault(card);
  });

  it("says it is being read once the last byte is in", () => {
    const card = show(emptyCard({ uploadState: "processing" }));

    expect(within(card).getAllByText(/Đang xử lý/).length).toBeGreaterThan(0);
    expectNoFault(card);
  });
});

describe("a card whose first upload stopped", () => {
  it("says so in amber, and how to go on, rather than as a failure", () => {
    const card = show(emptyCard({ uploadState: "interrupted", playback: "unplayable" }));

    expect(within(card).getAllByText("Tải lên bị gián đoạn").length).toBeGreaterThan(0);
    expect(within(card).getByText(/Tải lại, hoặc xoá nó đi/)).toBeTruthy();
    expect(card.querySelector('[data-status="interrupted"]')).not.toBeNull();
    expectNoFault(card);
  });

  it("says there is no file when its upload is long forgotten", () => {
    const card = show(emptyCard({ uploadState: null, playback: "unplayable" }));

    expect(within(card).getAllByText("Chưa có tệp").length).toBeGreaterThan(0);
    expectNoFault(card);
  });

  it("is shown stopped to the sender the moment it fails there", () => {
    const failedHere = uploadsHereFrom([
      { videoId: "video-1", phase: "error", uploadedBytes: 37, totalBytes: 100 },
    ]);
    const card = show(emptyCard(), failedHere);

    expect(within(card).getAllByText("Tải lên bị gián đoạn").length).toBeGreaterThan(0);
    expectNoFault(card);
  });
});

describe("a card with a version that cannot be played", () => {
  it("is still a failure, in red", () => {
    const card = show(
      emptyCard({
        currentVersionId: "asset-1",
        currentVersionNumber: 1,
        processingStatus: "error",
        processingError: "Codec không được hỗ trợ.",
        playback: "unplayable",
        uploadState: null,
      }),
      sendingHere,
    );

    // On the picture as well as under it.
    const thumbnail = within(card).getByTestId("card-thumbnail");
    expect(within(thumbnail).getByText("Không phát được")).toBeTruthy();
    expect(card.querySelector('[data-status="failed"]')).not.toBeNull();
    expect(within(card).queryByText(/Đang tải lên|Tải lên bị gián đoạn|Chưa có tệp/)).toBeNull();
  });

  it("is a wait while it is still being processed, not an upload that stopped", () => {
    const card = show(
      emptyCard({
        currentVersionId: "asset-1",
        currentVersionNumber: 1,
        processingStatus: "processing",
        playback: "preparing",
        uploadState: null,
        workflowStatus: "draft",
      }),
    );

    const thumbnail = within(card).getByTestId("card-thumbnail");
    expect(within(thumbnail).getByText("Đang xử lý…")).toBeTruthy();
    expect(within(card).queryByText(/Tải lên bị gián đoạn|Chưa có tệp/)).toBeNull();
  });
});

describe("this browser's uploads, by card", () => {
  it("map each phase to what the card says", () => {
    const here = uploadsHereFrom([
      { videoId: "a", phase: "preparing", uploadedBytes: 0, totalBytes: 10 },
      { videoId: "b", phase: "uploading", uploadedBytes: 10, totalBytes: 10 },
      { videoId: "c", phase: "finalizing", uploadedBytes: 10, totalBytes: 10 },
      { videoId: "d", phase: "done", uploadedBytes: 10, totalBytes: 10 },
      { videoId: "e", phase: "cancelled", uploadedBytes: 3, totalBytes: 10 },
      { videoId: "f", phase: "uploading", uploadedBytes: 0, totalBytes: 0 },
      // Not yet given a card by the server: nothing to say it on.
      { videoId: null, phase: "uploading", uploadedBytes: 5, totalBytes: 10 },
      { videoId: "g", phase: "queued", uploadedBytes: 0, totalBytes: 10 },
    ]);

    expect(Object.fromEntries(here)).toEqual({
      a: { state: "uploading", percent: 0 },
      b: { state: "uploading", percent: 100 },
      c: { state: "processing", percent: null },
      d: { state: "processing", percent: null },
      e: { state: "interrupted", percent: null },
      f: { state: "uploading", percent: 0 },
    });
  });
});
