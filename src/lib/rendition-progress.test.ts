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

function asset(overrides: Partial<AssetDto> = {}): Pick<
  AssetDto,
  "renditions" | "renditionStatus" | "createdAt"
> {
  return {
    renditions: [],
    renditionStatus: "pending",
    createdAt: queuedAt(1000),
    ...overrides,
  } as Pick<AssetDto, "renditions" | "renditionStatus" | "createdAt">;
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
    const stale = asset({ createdAt: queuedAt(STALLED_AFTER_MS + 1000) });
    expect(renditionProgress(stale, now)).toBe("stalled");
  });

  it("still says working right up to the threshold", () => {
    expect(renditionProgress(asset({ createdAt: queuedAt(STALLED_AFTER_MS - 1000) }), now)).toBe(
      "working",
    );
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
    expect(renditionProgress(asset({ createdAt: "not a date" }), now)).toBe("working");
  });
});
