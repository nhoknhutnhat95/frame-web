import { describe, expect, it } from "vitest";
import { AppError, ERROR_CODES } from "@/lib/errors";
import { pickRendition, resolveStreamSource } from "@/server/video/pick-rendition";

/**
 * Which bytes a stream request gets.
 *
 * The rule that changed: a master no browser plays is never the fallback. For
 * every other file, an unknown or missing height still means the original,
 * which is always right where a smaller copy is missing. For HEVC it means the
 * largest copy there is, and if there is none yet, a refusal with a name — a
 * `<video>` handed HEVC fails silently, and silent looks broken.
 */

const copies = [
  { height: 480, width: 854, byteSize: 1, storageKey: "k/rendition-480.mp4" },
  { height: 1080, width: 1920, byteSize: 3, storageKey: "k/rendition-1080.mp4" },
  { height: 720, width: 1280, byteSize: 2, storageKey: "k/rendition-720.mp4" },
];

const base = {
  storageKey: "k/original.mp4",
  status: "ready" as const,
  safeExtension: "mp4" as const,
};

describe("picking a rendition", () => {
  it("returns the copy that was asked for", () => {
    expect(pickRendition({ renditions: copies, originalPlayable: true }, "720")).toEqual({
      storageKey: "k/rendition-720.mp4",
      isRendition: true,
    });
  });

  it("falls back to the master for a playable file", () => {
    expect(pickRendition({ renditions: copies, originalPlayable: true }, null)).toBeNull();
    expect(pickRendition({ renditions: copies, originalPlayable: true }, "999")).toBeNull();
    // Absent on rows from before the field existed, all of which were playable.
    expect(pickRendition({ renditions: copies, originalPlayable: undefined }, null)).toBeNull();
  });

  it("falls back to the largest copy for a master that does not play", () => {
    for (const asked of [null, "999", "abc"]) {
      expect(pickRendition({ renditions: copies, originalPlayable: false }, asked)).toEqual({
        storageKey: "k/rendition-1080.mp4",
        isRendition: true,
      });
    }
  });

  it("has nothing to offer for such a master before its copies exist", () => {
    expect(pickRendition({ renditions: [], originalPlayable: false }, null)).toBeNull();
  });
});

describe("resolving what to stream", () => {
  it("streams the master as its own type", () => {
    expect(resolveStreamSource({ ...base, renditions: [], originalPlayable: true }, null)).toEqual({
      storageKey: "k/original.mp4",
      contentType: "video/mp4",
    });
  });

  it("streams a copy as MP4 whatever the master was", () => {
    const source = resolveStreamSource(
      { ...base, safeExtension: "webm", renditions: copies, originalPlayable: true },
      "480",
    );
    expect(source).toEqual({ storageKey: "k/rendition-480.mp4", contentType: "video/mp4" });
  });

  it("refuses, by name, a master that does not play and has no copies yet", () => {
    const attempt = () =>
      resolveStreamSource({ ...base, renditions: [], originalPlayable: false }, null);

    expect(attempt).toThrow(AppError);
    try {
      attempt();
    } catch (error) {
      expect((error as AppError).code).toBe(ERROR_CODES.RENDITIONS_PENDING);
      expect((error as AppError).status).toBe(409);
    }
  });

  it("still refuses anything that is not ready at all", () => {
    expect(() =>
      resolveStreamSource(
        { ...base, status: "processing", renditions: copies, originalPlayable: true },
        null,
      ),
    ).toThrow(AppError);
  });
});
