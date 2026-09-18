import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import type { AssetDocument } from "@/server/db/collections";
import { serializeAsset } from "@/server/db/serialize";

/**
 * What a page is told about an asset's copies.
 *
 * The review page trusts "running" for as long as it hears it (D138), so the
 * serializer must not pass on a claim that nobody is renewing any more.
 */

const base: AssetDocument = {
  _id: new ObjectId(),
  projectId: new ObjectId(),
  uploadedBy: "user",
  displayName: "clip.mp4",
  originalName: "clip.mp4",
  safeExtension: "mp4",
  mimeType: "video/mp4",
  kind: "video",
  byteSize: 1,
  sha256: null,
  storageKey: "projects/x/assets/y/original.mp4",
  posterKey: null,
  status: "ready",
  errorCode: null,
  errorMessage: null,
  durationMs: 5000,
  width: 640,
  height: 360,
  fps: 30,
  isVariableFrameRate: false,
  videoCodec: "av1",
  audioCodec: "aac",
  hasAudio: true,
  originalPlayable: false,
  renditions: [],
  createdAt: new Date(),
  updatedAt: new Date(),
  deletedAt: null,
};

describe("the copies' status in an asset", () => {
  it("says running while the worker renews its claim", () => {
    const asset = { ...base, renditionStatus: "running" as const, renditionClaimedAt: new Date() };
    expect(serializeAsset(asset).renditionStatus).toBe("running");
  });

  it("says pending once the worker holding it has stopped", () => {
    const asset = {
      ...base,
      renditionStatus: "running" as const,
      renditionClaimedAt: new Date(Date.now() - 10 * 60_000),
    };
    expect(serializeAsset(asset).renditionStatus).toBe("pending");
  });
});
