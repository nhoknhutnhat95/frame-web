import { describe, expect, it } from "vitest";
import {
  mayUploadNewVersion,
  versionRefusalHint,
  versionRefusalReason,
} from "@/lib/video-versioning";
import { canCreateNewVersionFrom } from "@/server/workflow/transition-policy";
import type { WorkflowStatusDto } from "@/types/workflow-dto";

/**
 * When a video can take a new version.
 *
 * Three readers: the server that enforces it, the dialog that lists what can be
 * picked, and the card menu that decides whether to offer the action. The last
 * assertion here is the one that matters most — it pins the server's entry
 * point to the same function, so the screen cannot start offering something the
 * request would refuse.
 */

const ALL: WorkflowStatusDto[] = [
  "draft",
  "pending_internal_review",
  "internal_changes_requested",
  "pending_client_review",
  "client_changes_requested",
  "approved",
  "superseded",
  "archived",
];

describe("uploading a new version", () => {
  it("allows work that is still the creator's to change", () => {
    expect(mayUploadNewVersion("draft")).toBe(true);
    expect(mayUploadNewVersion("internal_changes_requested")).toBe(true);
    expect(mayUploadNewVersion("client_changes_requested")).toBe(true);
  });

  it("allows one that takes the place of a version still in internal review", () => {
    // Uploading sends a version straight to the internal reviewers, so there
    // is no draft left in which to catch a mistake (D143). A corrected file
    // uploaded while the first is still waiting replaces it there.
    expect(mayUploadNewVersion("pending_internal_review")).toBe(true);
    expect(versionRefusalReason("pending_internal_review")).toBeNull();
    expect(versionRefusalHint("pending_internal_review")).toBeNull();
  });

  it("allows a video that has no finished version yet", () => {
    expect(mayUploadNewVersion(null)).toBe(true);
  });

  it("refuses while the client is holding it", () => {
    // What the client is reviewing must not change under them.
    expect(mayUploadNewVersion("pending_client_review")).toBe(false);
  });

  it("refuses over a version the client signed off", () => {
    expect(mayUploadNewVersion("approved")).toBe(false);
  });

  it("locks whatever the client signed off, script included", () => {
    // An approved script does not open a slot on its own line of versions —
    // starting a video is a different question, and `version-upload` asks it.
    // While this made an exception here, an approved script could be
    // overwritten instead of built on.
    expect(mayUploadNewVersion("approved")).toBe(false);
    expect(versionRefusalReason("approved")).toMatch(/mở lại/i);
    expect(versionRefusalHint("approved")).toBe("Đã duyệt");
  });

  it("says the client has it, and what to do, when refusing", () => {
    expect(versionRefusalHint("pending_client_review")).toBe("Khách đang duyệt");
    expect(versionRefusalReason("pending_client_review")).toMatch(/ở chỗ khách/);
  });

  it("allows it back once the work is the creator's again", () => {
    for (const status of [
      "draft",
      "internal_changes_requested",
      "client_changes_requested",
    ] as const) {
      expect(mayUploadNewVersion(status), status).toBe(true);
      expect(versionRefusalReason(status), status).toBeNull();
    }
  });

  it("gives a reason for every refusal, and none for what is allowed", () => {
    for (const status of ALL) {
      const allowed = mayUploadNewVersion(status);
      expect(versionRefusalReason(status) == null).toBe(allowed);
      expect(versionRefusalHint(status) == null).toBe(allowed);
    }
  });

  it("names the obstacle rather than denying generically", () => {
    expect(versionRefusalReason("approved")).toMatch(/quản trị phải mở lại/i);
    expect(versionRefusalReason("pending_client_review")).toMatch(/ở chỗ khách/i);
    expect(versionRefusalHint("approved")).toBe("Đã duyệt");
    expect(versionRefusalHint("pending_client_review")).toBe("Khách đang duyệt");
  });

  it("is the same rule the server enforces, for every status there is", () => {
    for (const status of ALL) {
      expect(canCreateNewVersionFrom(status)).toBe(mayUploadNewVersion(status));
    }
  });
});
