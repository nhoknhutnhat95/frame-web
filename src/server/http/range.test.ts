import { describe, expect, it } from "vitest";
import {
  contentRangeHeader,
  parseRangeHeader,
  unsatisfiedContentRangeHeader,
} from "@/server/http/range";

const TOTAL = 1_000;

describe("parseRangeHeader", () => {
  it("returns none when no header is present", () => {
    expect(parseRangeHeader(null, TOTAL)).toEqual({ kind: "none" });
    expect(parseRangeHeader(undefined, TOTAL)).toEqual({ kind: "none" });
    expect(parseRangeHeader("", TOTAL)).toEqual({ kind: "none" });
  });

  it("parses a closed range", () => {
    expect(parseRangeHeader("bytes=0-99", TOTAL)).toEqual({
      kind: "satisfiable",
      range: { start: 0, end: 99, length: 100 },
    });
  });

  it("parses an open-ended range", () => {
    expect(parseRangeHeader("bytes=100-", TOTAL)).toEqual({
      kind: "satisfiable",
      range: { start: 100, end: 999, length: 900 },
    });
  });

  it("parses a suffix range", () => {
    expect(parseRangeHeader("bytes=-100", TOTAL)).toEqual({
      kind: "satisfiable",
      range: { start: 900, end: 999, length: 100 },
    });
  });

  it("clamps a suffix longer than the file to the whole file", () => {
    expect(parseRangeHeader("bytes=-5000", TOTAL)).toEqual({
      kind: "satisfiable",
      range: { start: 0, end: 999, length: 1_000 },
    });
  });

  it("clamps an end beyond the file size", () => {
    expect(parseRangeHeader("bytes=900-99999", TOTAL)).toEqual({
      kind: "satisfiable",
      range: { start: 900, end: 999, length: 100 },
    });
  });

  it("rejects a start at or past the end of the file", () => {
    expect(parseRangeHeader("bytes=1000-", TOTAL)).toEqual({ kind: "unsatisfiable" });
    expect(parseRangeHeader("bytes=5000-6000", TOTAL)).toEqual({ kind: "unsatisfiable" });
  });

  it("rejects an inverted range", () => {
    expect(parseRangeHeader("bytes=500-100", TOTAL)).toEqual({ kind: "unsatisfiable" });
  });

  it("rejects a zero-length suffix", () => {
    expect(parseRangeHeader("bytes=-0", TOTAL)).toEqual({ kind: "unsatisfiable" });
  });

  it("treats malformed headers as no range", () => {
    for (const header of ["bytes=abc", "bytes=", "bytes=-", "items=0-99", "0-99", "bytes=1-2-3"]) {
      expect(parseRangeHeader(header, TOTAL), header).toEqual({ kind: "none" });
    }
  });

  it("ignores multi-range requests rather than mis-serving one part", () => {
    expect(parseRangeHeader("bytes=0-99,200-299", TOTAL)).toEqual({ kind: "none" });
  });

  it("is case-insensitive and tolerates whitespace", () => {
    expect(parseRangeHeader("BYTES=0-9", TOTAL)).toEqual({
      kind: "satisfiable",
      range: { start: 0, end: 9, length: 10 },
    });
    expect(parseRangeHeader("  bytes=0-9  ", TOTAL)).toEqual({
      kind: "satisfiable",
      range: { start: 0, end: 9, length: 10 },
    });
  });

  it("cannot satisfy any range on an empty file", () => {
    expect(parseRangeHeader("bytes=0-0", 0)).toEqual({ kind: "unsatisfiable" });
  });

  it("serves a single-byte file", () => {
    expect(parseRangeHeader("bytes=0-", 1)).toEqual({
      kind: "satisfiable",
      range: { start: 0, end: 0, length: 1 },
    });
  });
});

describe("content range headers", () => {
  it("formats a satisfied range", () => {
    expect(contentRangeHeader({ start: 0, end: 99, length: 100 }, TOTAL)).toBe("bytes 0-99/1000");
  });

  it("formats an unsatisfied range", () => {
    expect(unsatisfiedContentRangeHeader(TOTAL)).toBe("bytes */1000");
  });
});
