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

  it("allows a video that has no finished version yet", () => {
    expect(mayUploadNewVersion(null)).toBe(true);
  });

  it("refuses while a reviewer is holding it", () => {
    // Uploading here would move the video on under the reviewer's feet.
    expect(mayUploadNewVersion("pending_internal_review")).toBe(false);
    expect(mayUploadNewVersion("pending_client_review")).toBe(false);
  });

  it("refuses over a version the client signed off", () => {
    expect(mayUploadNewVersion("approved")).toBe(false);
  });

  it("opens the next version once an approved thing is a script", () => {
    // The one exception, and the point of the whole flow: approving a video
    // ends it, approving a script is when the work it describes can start. If
    // this said false, signing off a script would leave no way forward except
    // an admin reopening it — undoing the approval just given.
    expect(mayUploadNewVersion("approved", "script")).toBe(true);
    expect(mayUploadNewVersion("approved", "video")).toBe(false);
    expect(mayUploadNewVersion("approved", "audio")).toBe(false);
    expect(mayUploadNewVersion("approved", "image")).toBe(false);

    // Being a script does not otherwise change the rule: one still in review is
    // not something to build on.
    expect(mayUploadNewVersion("pending_internal_review", "script")).toBe(false);
    expect(mayUploadNewVersion("pending_client_review", "script")).toBe(false);
    expect(mayUploadNewVersion("draft", "script")).toBe(true);

    // And the refusals agree with the permission, kind included.
    expect(versionRefusalReason("approved", "script")).toBeNull();
    expect(versionRefusalHint("approved", "script")).toBeNull();
    expect(versionRefusalReason("approved", "video")).toMatch(/reopen/i);
  });

  it("gives a reason for every refusal, and none for what is allowed", () => {
    for (const status of ALL) {
      const allowed = mayUploadNewVersion(status);
      expect(versionRefusalReason(status) == null).toBe(allowed);
      expect(versionRefusalHint(status) == null).toBe(allowed);
    }
  });

  it("names the obstacle rather than denying generically", () => {
    expect(versionRefusalReason("approved")).toMatch(/admin has to reopen/i);
    expect(versionRefusalReason("pending_client_review")).toMatch(/reviewer/i);
    expect(versionRefusalHint("approved")).toBe("Approved");
    expect(versionRefusalHint("pending_internal_review")).toBe("In review");
  });

  it("is the same rule the server enforces, for every status there is", () => {
    for (const status of ALL) {
      expect(canCreateNewVersionFrom(status)).toBe(mayUploadNewVersion(status));
    }
  });
});
