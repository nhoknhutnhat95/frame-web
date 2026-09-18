import { describe, expect, it } from "vitest";
import { renditionProgress, STALLED_AFTER_MS } from "@/lib/rendition-progress";
import type { AssetDto } from "@/types/dto";

/**
 * Whether to keep saying the smaller copies are coming.
 *
 * This exists because of a real trap: the encode runs in a separate worker, and
 * when nobody is running one the version sits queued forever while the menu
 * spins. A spinner that never resolves is worse than none -- it promises
 * something that is not going to happen.
 */

const now = new Date("2026-08-21T12:00:00Z");
const queuedAt = (msAgo: number) => new Date(now.getTime() - msAgo).toISOString();

type Facts = Pick<AssetDto, "renditions" | "renditionStatus" | "renditionQueuedAt" | "createdAt">;

function asset(overrides: Partial<AssetDto> = {}): Facts {
  return {
    renditions: [],
    renditionStatus: "pending",
    renditionQueuedAt: queuedAt(1000),
    // Deliberately ancient: the upload date must not be mistaken for the
    // moment it joined the queue.
    createdAt: new Date("2020-01-01T00:00:00Z").toISOString(),
    ...overrides,
  } as Facts;
}

describe("what to say about smaller copies", () => {
  it("reports what is already there", () => {
    expect(
      renditionProgress(
        asset({
          renditions: [{ height: 480, width: 854, byteSize: 1, url: "/x" }],
          renditionStatus: "done",
        }),
        now,
      ),
    ).toBe("ready");
  });

  it("says a fresh queue is working", () => {
    expect(renditionProgress(asset({ renditionStatus: "pending" }), now)).toBe("working");
    expect(renditionProgress(asset({ renditionStatus: "running" }), now)).toBe("working");
  });

  it("stops claiming to work once nothing has picked it up", () => {
    // Nobody started a worker. Two seconds of encoding has not happened in
    // fifteen minutes, so it is not going to.
    const stale = asset({ renditionQueuedAt: queuedAt(STALLED_AFTER_MS + 1000) });
    expect(renditionProgress(stale, now)).toBe("stalled");
  });

  it("keeps saying working for as long as a worker is encoding it", () => {
    // A long AV1 master takes hours on a small server (D138). The server says
    // "running" only while the worker renews its claim, so the time since it
    // was queued is no evidence against it — this called a live encode
    // stalled fifteen minutes in, and the page stopped watching for it.
    const hoursAgo = asset({
      renditionStatus: "running",
      renditionQueuedAt: queuedAt(3 * 3_600_000),
    });
    expect(renditionProgress(hoursAgo, now)).toBe("working");
  });

  it("still says working right up to the threshold", () => {
    expect(
      renditionProgress(asset({ renditionQueuedAt: queuedAt(STALLED_AFTER_MS - 1000) }), now),
    ).toBe("working");
  });

  it("measures from the queue, not from the upload", () => {
    // A version uploaded last year and re-queued a moment ago has waited a
    // moment. Reading the upload date here called it stalled instantly, and
    // the page then never asked again.
    expect(renditionProgress(asset({ renditionQueuedAt: queuedAt(1000) }), now)).toBe("working");
  });

  it("falls back to the upload date for rows queued before that was recorded", () => {
    expect(
      renditionProgress(asset({ renditionQueuedAt: null, createdAt: queuedAt(1000) }), now),
    ).toBe("working");
    expect(renditionProgress(asset({ renditionQueuedAt: null }), now)).toBe("stalled");
  });

  it("reports nothing for a source too small to shrink", () => {
    // Finished with an empty list: there was never anything to make.
    expect(renditionProgress(asset({ renditionStatus: "done" }), now)).toBe("none");
  });

  it("reports nothing when the encode failed rather than spinning on", () => {
    expect(renditionProgress(asset({ renditionStatus: "error" }), now)).toBe("none");
  });

  it("prefers what exists over what the status claims", () => {
    // A worker that finished some heights and failed others still has copies
    // worth offering, whatever it wrote to the status.
    expect(
      renditionProgress(
        asset({
          renditions: [{ height: 480, width: 854, byteSize: 1, url: "/x" }],
          renditionStatus: "error",
        }),
        now,
      ),
    ).toBe("ready");
  });

  it("does not read an unparseable date as fifty-six years of waiting", () => {
    expect(renditionProgress(asset({ renditionQueuedAt: "not a date" }), now)).toBe("working");
  });
});
