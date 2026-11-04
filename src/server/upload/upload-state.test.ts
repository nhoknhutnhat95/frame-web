import { describe, expect, it } from "vitest";
import {
  ASSEMBLY_QUIET_LIMIT_MS,
  UPLOAD_QUIET_LIMIT_MS,
  uploadStateOf,
} from "@/server/upload/upload-state";
import type { UploadSessionStatus } from "@/server/db/collections";

/**
 * Where a card's first upload has got to, from its newest session (D163).
 *
 * The part worth pinning is the quiet: a closed browser leaves its session
 * reading "uploading" until it expires a day later, so going quiet for long
 * enough has to be read as stopping — and a slow upload must not be.
 */

const NOW = new Date("2026-11-04T10:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const DAY = 24 * 60 * 60_000;

function session(status: UploadSessionStatus, quietForMs: number, expiresInMs = DAY) {
  return {
    status,
    updatedAt: ago(quietForMs),
    expiresAt: new Date(NOW.getTime() + expiresInMs),
  };
}

describe("the state of a card's first upload", () => {
  it("is on its way while chunks keep arriving, however slowly", () => {
    expect(uploadStateOf(session("created", 0), NOW)).toBe("uploading");
    expect(uploadStateOf(session("uploading", 30_000), NOW)).toBe("uploading");
    expect(uploadStateOf(session("uploading", UPLOAD_QUIET_LIMIT_MS), NOW)).toBe("uploading");
  });

  it("has stopped once nothing has arrived for longer than that", () => {
    expect(uploadStateOf(session("uploading", UPLOAD_QUIET_LIMIT_MS + 1), NOW)).toBe("interrupted");
    expect(uploadStateOf(session("created", UPLOAD_QUIET_LIMIT_MS + 1), NOW)).toBe("interrupted");
  });

  it("has stopped once its session has expired, however recent", () => {
    expect(uploadStateOf(session("uploading", 0, 0), NOW)).toBe("interrupted");
    expect(uploadStateOf(session("uploading", 0, -1), NOW)).toBe("interrupted");
  });

  it("is being read once the last byte is in, for as long as that takes", () => {
    expect(uploadStateOf(session("assembling", 0), NOW)).toBe("processing");
    expect(uploadStateOf(session("assembling", ASSEMBLY_QUIET_LIMIT_MS), NOW)).toBe("processing");
    // Finished, with its version a moment from being linked.
    expect(uploadStateOf(session("completed", 1_000), NOW)).toBe("processing");
  });

  it("has stopped once reading it has taken far too long", () => {
    expect(uploadStateOf(session("assembling", ASSEMBLY_QUIET_LIMIT_MS + 1), NOW)).toBe(
      "interrupted",
    );
    expect(uploadStateOf(session("completed", ASSEMBLY_QUIET_LIMIT_MS + 1), NOW)).toBe(
      "interrupted",
    );
  });

  it("has stopped when cancelled, expired or refused", () => {
    for (const status of ["cancelled", "expired", "error"] as const) {
      expect(uploadStateOf(session(status, 0), NOW), status).toBe("interrupted");
    }
  });

  it("is nothing at all without a session", () => {
    expect(uploadStateOf(null, NOW)).toBeNull();
    expect(uploadStateOf(undefined, NOW)).toBeNull();
  });
});
