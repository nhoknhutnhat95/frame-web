import { describe, expect, it } from "vitest";
import { CLAIM_LIVE_MS, reportedRenditionStatus } from "@/server/video/rendition-claim";

/**
 * "Running" is only said of an encode whose worker is still renewing its claim.
 *
 * Since an encode can run for hours (D138), the review page trusts "running"
 * for as long as it is reported. So the report has to stop the moment the
 * worker does, or a dead worker's claim would spin on the page indefinitely.
 */

const now = new Date("2026-09-19T12:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms);

describe("the status reported for an asset's copies", () => {
  it("says running while the claim is being renewed", () => {
    expect(
      reportedRenditionStatus({ renditionStatus: "running", renditionClaimedAt: ago(30_000) }, now),
    ).toBe("running");
    expect(
      reportedRenditionStatus(
        { renditionStatus: "running", renditionClaimedAt: ago(CLAIM_LIVE_MS) },
        now,
      ),
    ).toBe("running");
  });

  it("says pending once the claim has not been renewed for too long", () => {
    // What it is: waiting for a worker to take it back.
    expect(
      reportedRenditionStatus(
        { renditionStatus: "running", renditionClaimedAt: ago(CLAIM_LIVE_MS + 1) },
        now,
      ),
    ).toBe("pending");
  });

  it("says pending for a running row with no claim at all", () => {
    expect(
      reportedRenditionStatus({ renditionStatus: "running", renditionClaimedAt: null }, now),
    ).toBe("pending");
  });

  it("passes every other status through, and reads an absent one as done", () => {
    for (const status of ["pending", "done", "error"] as const) {
      expect(
        reportedRenditionStatus({ renditionStatus: status, renditionClaimedAt: ago(1) }, now),
      ).toBe(status);
    }
    expect(reportedRenditionStatus({}, now)).toBe("done");
  });
});
