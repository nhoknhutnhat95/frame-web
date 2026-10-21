import { afterEach, describe, expect, it } from "vitest";
import { formatAbsoluteDate, formatReviewWindow } from "@/lib/format";

/**
 * Which zone a date is written in.
 *
 * `Intl` without a `timeZone` uses the zone of the process that runs it, so the
 * same instant reads differently on a UTC server and in a Hanoi browser — and a
 * client component runs in both. Worse than the mismatch is the quiet case: a
 * server component showing every reader the server's idea of when a deadline
 * falls.
 *
 * The app pins Vietnam time, so the test moves the process somewhere else and
 * demands the same answer. 17:34 UTC is half past midnight the following day in
 * Hanoi, which is a date and a time that both have to move for the assertion to
 * hold — a formatter left on UTC would say the 27th at 17:34.
 */

const INSTANT = "2026-08-27T17:34:00.000Z";
const ORIGINAL_TZ = process.env.TZ;

afterEach(() => {
  process.env.TZ = ORIGINAL_TZ;
});

describe("an absolute date", () => {
  it("is written in Vietnam time wherever the process thinks it is", () => {
    process.env.TZ = "UTC";
    const onAUtcServer = formatAbsoluteDate(INSTANT);

    process.env.TZ = "America/Los_Angeles";
    const onAnAmericanServer = formatAbsoluteDate(INSTANT);

    expect(onAnAmericanServer).toBe(onAUtcServer);
    expect(onAUtcServer).toContain("28 thg 8");
    expect(onAUtcServer).toContain("00:34");
  });

  it("says so rather than guessing when there is no date", () => {
    expect(formatAbsoluteDate("not a date")).toBe("Không rõ");
  });
});

describe("how long a review was given", () => {
  it("is said in days when it is whole days, as the three days are", () => {
    expect(formatReviewWindow(72)).toBe("3 ngày");
    expect(formatReviewWindow(24)).toBe("1 ngày");
  });

  it("is said in hours otherwise, as a review from an older rule may have been", () => {
    expect(formatReviewWindow(5)).toBe("5 giờ");
    expect(formatReviewWindow(36)).toBe("36 giờ");
  });
});
