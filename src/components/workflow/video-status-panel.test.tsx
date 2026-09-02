import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VideoStatusPanel } from "@/components/workflow/video-status-panel";
import type { VideoSummaryDto } from "@/types/workflow-dto";

/**
 * What the server is allowed to put in the HTML for a countdown.
 *
 * Nothing that came from a clock or a locale. The card is a client component,
 * so it renders twice — once into the HTML and once again in the browser as
 * React hydrates it — and anything that differs between those two passes makes
 * React throw the subtree away and log a mismatch. A countdown is the obvious
 * way to get that wrong: `Date.now()` is a different number on each side, and
 * a date formatted without naming a locale is a different string.
 *
 * So the server pass has to be a pure function of the props. That is the
 * invariant here, and it is checked by rendering the same card at two wildly
 * different moments and demanding the same bytes back.
 */

const DUE_AT = "2026-08-27T21:34:00.000Z";
const FOUR_HOURS = 4 * 60 * 60 * 1000;

function cardInClientReview(overrides: Partial<VideoSummaryDto> = {}): VideoSummaryDto {
  return {
    id: "video-1",
    projectId: "project-1",
    title: "BienBanKiemKe_DaFormat",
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
    workflowStatus: "pending_client_review",
    kind: "video",
    posterUrl: null,
    storyboard: null,
    durationMs: 1000,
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
    rating: { average: null, count: 0, mine: null },
    unresolvedFeedbackCount: 0,
    isAutoApproved: false,
    reviewPriority: "urgent",
    reviewClock: {
      stage: "client",
      dueAt: DUE_AT,
      isOverdue: false,
      msRemaining: FOUR_HOURS,
      hasResponded: false,
    },
    approvedByName: null,
    waitingOnIds: [],
    waitingOnNames: ["Chris Creator"],
    updatedAt: "2026-08-27T17:34:00.000Z",
    createdAt: "2026-08-27T17:34:00.000Z",
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("the server's pass over a card", () => {
  it("renders the same bytes whatever the clock says", () => {
    const video = cardInClientReview();

    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    const early = renderToStaticMarkup(<VideoStatusPanel video={video} />);

    // Months later, and past the deadline in the props. Nothing about the
    // markup may notice.
    vi.setSystemTime(new Date("2027-06-30T12:34:56.000Z"));
    const late = renderToStaticMarkup(<VideoStatusPanel video={video} />);

    expect(late).toBe(early);
  });

  it("counts down from what the server said was left, not from its own clock", () => {
    const markup = renderToStaticMarkup(<VideoStatusPanel video={cardInClientReview()} />);
    expect(markup).toContain("còn 4g 0p");
  });

  it("writes no absolute time, which would carry a timezone the reader may not be in", () => {
    const markup = renderToStaticMarkup(<VideoStatusPanel video={cardInClientReview()} />);

    // The tooltip saying exactly when it is due is filled in once there is a
    // browser to format for. Before that there must be no trace of it.
    expect(markup).not.toContain("Due ");
    expect(markup).not.toContain("2026");
  });
});

describe("the pace on a card", () => {
  it("is marked while the work is still in flight", () => {
    const markup = renderToStaticMarkup(<VideoStatusPanel video={cardInClientReview()} />);
    expect(markup).toContain("Gấp");
  });

  /**
   * A draft has no clock — nothing has been submitted, so nothing is counting —
   * and that is exactly when saying it is urgent is worth something.
   */
  it("is marked on a draft, which has no deadline to show instead", () => {
    const markup = renderToStaticMarkup(
      <VideoStatusPanel
        video={cardInClientReview({ workflowStatus: "draft", reviewClock: null })}
      />,
    );

    expect(markup).toContain("Gấp");
    expect(markup).not.toContain("còn ");
  });

  it("is gone once it is approved, where it would read as a problem", () => {
    const markup = renderToStaticMarkup(
      <VideoStatusPanel
        video={cardInClientReview({
          workflowStatus: "approved",
          reviewClock: null,
          approvedVersionNumber: 1,
        })}
      />,
    );

    expect(markup).not.toContain("Gấp");
  });
});

/**
 * A processed version with nothing to play yet.
 *
 * An HEVC master is fully processed the moment its poster exists, and has
 * nothing to show until the worker has made a copy. That is a wait; the panel
 * that says "không phát được" is for a fault, and showing it here would tell
 * somebody their upload had failed when it had not.
 */
describe("a version whose copies are still being made", () => {
  it("is not reported as a failure", () => {
    const markup = renderToStaticMarkup(
      <VideoStatusPanel video={cardInClientReview({ playback: "preparing" })} />,
    );

    expect(markup).not.toContain("Không phát được");
    expect(markup).not.toContain('data-status="failed"');
  });

  it("is reported as one once the copies could not be made", () => {
    const markup = renderToStaticMarkup(
      <VideoStatusPanel
        video={cardInClientReview({
          playback: "unplayable",
          processingError: "Không dựng được bản phát được từ tệp này.",
        })}
      />,
    );

    expect(markup).toContain('data-status="failed"');
    expect(markup).toContain("Không dựng được bản phát được");
  });
});
