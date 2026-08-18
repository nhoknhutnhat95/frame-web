import { describe, expect, it } from "vitest";
import {
  formatFps,
  formatFrameNumber,
  formatStandardTime,
  formatTimecode,
  frameAtMs,
  msAtFrame,
  normalizeFps,
  parseFrameRate,
} from "@/lib/timecode";

describe("formatStandardTime", () => {
  it("formats sub-hour durations as MM:SS", () => {
    expect(formatStandardTime(0)).toBe("00:00");
    expect(formatStandardTime(1_000)).toBe("00:01");
    expect(formatStandardTime(61_000)).toBe("01:01");
    expect(formatStandardTime(599_000)).toBe("09:59");
  });

  it("switches to HH:MM:SS at one hour", () => {
    expect(formatStandardTime(3_600_000)).toBe("01:00:00");
    expect(formatStandardTime(3_661_000)).toBe("01:01:01");
    expect(formatStandardTime(36_000_000)).toBe("10:00:00");
  });

  it("truncates rather than rounds partial seconds", () => {
    expect(formatStandardTime(1_999)).toBe("00:01");
  });

  it("treats invalid input as zero", () => {
    expect(formatStandardTime(Number.NaN)).toBe("00:00");
    expect(formatStandardTime(-5_000)).toBe("00:00");
    expect(formatStandardTime(Number.POSITIVE_INFINITY)).toBe("00:00");
  });
});

describe("frame helpers", () => {
  it("maps timestamps to zero-based frames", () => {
    expect(frameAtMs(0, 30)).toBe(0);
    expect(frameAtMs(1_000, 30)).toBe(30);
    expect(frameAtMs(33, 30)).toBe(0);
    expect(frameAtMs(34, 30)).toBe(1);
  });

  it("round-trips frames back to milliseconds", () => {
    expect(msAtFrame(30, 30)).toBeCloseTo(1_000, 6);
    expect(frameAtMs(msAtFrame(97, 25), 25)).toBe(97);
  });

  it("falls back to 30fps when the rate is unknown", () => {
    expect(normalizeFps(null)).toBe(30);
    expect(normalizeFps(0)).toBe(30);
    expect(normalizeFps(Number.NaN)).toBe(30);
    expect(normalizeFps(23.976)).toBeCloseTo(23.976, 6);
  });
});

describe("formatFrameNumber", () => {
  it("shows current / total when the duration is known", () => {
    expect(formatFrameNumber(0, 30, 10_000)).toBe("0 / 300");
    expect(formatFrameNumber(1_000, 30, 10_000)).toBe("30 / 300");
  });

  it("shows only the current frame without a duration", () => {
    expect(formatFrameNumber(2_000, 25)).toBe("50");
    expect(formatFrameNumber(2_000, 25, null)).toBe("50");
  });
});

describe("formatTimecode", () => {
  it("produces HH:MM:SS:FF", () => {
    expect(formatTimecode(0, 30)).toBe("00:00:00:00");
    expect(formatTimecode(1_000, 30)).toBe("00:00:01:00");
    expect(formatTimecode(1_033, 30)).toBe("00:00:01:00");
    expect(formatTimecode(1_067, 30)).toBe("00:00:01:02");
    expect(formatTimecode(3_661_000, 30)).toBe("01:01:01:00");
  });

  it("keeps the frame field below the frame rate", () => {
    for (const ms of [0, 500, 999, 1_500, 12_345, 98_765]) {
      const frames = Number(formatTimecode(ms, 25).split(":")[3]);
      expect(frames).toBeGreaterThanOrEqual(0);
      expect(frames).toBeLessThan(25);
    }
  });

  it("rounds fractional rates for the frame field", () => {
    const frames = Number(formatTimecode(5_000, 29.97).split(":")[3]);
    expect(frames).toBeGreaterThanOrEqual(0);
    expect(frames).toBeLessThan(30);
  });
});

describe("parseFrameRate", () => {
  it("parses NTSC fractions", () => {
    expect(parseFrameRate("30000/1001")).toBeCloseTo(29.97, 2);
    expect(parseFrameRate("24000/1001")).toBeCloseTo(23.976, 3);
    expect(parseFrameRate("25/1")).toBe(25);
  });

  it("parses plain decimals", () => {
    expect(parseFrameRate("60")).toBe(60);
    expect(parseFrameRate("23.976")).toBeCloseTo(23.976, 3);
  });

  it("rejects zero, malformed and empty values", () => {
    expect(parseFrameRate("0/0")).toBeNull();
    expect(parseFrameRate("0/1")).toBeNull();
    expect(parseFrameRate("N/A")).toBeNull();
    expect(parseFrameRate("")).toBeNull();
    expect(parseFrameRate(null)).toBeNull();
    expect(parseFrameRate(undefined)).toBeNull();
    expect(parseFrameRate("-30/1")).toBeNull();
  });
});

describe("formatFps", () => {
  it("prints integers without decimals and fractions with them", () => {
    expect(formatFps(30)).toBe("30");
    expect(formatFps(29.97)).toBe("29.97");
    expect(formatFps(null)).toBe("Unknown");
    expect(formatFps(0)).toBe("Unknown");
  });
});
