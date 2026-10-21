import { describe, expect, it } from "vitest";
import {
  deleteRefusalReason,
  deleteRemoves,
  mayDeleteVideo,
  type DeleteVideoFacts,
} from "@/lib/video-deletion";

/**
 * The delete rule, which the route and the card both read.
 *
 * Worth testing on its own precisely because two callers depend on it: a change
 * that loosens the screen without loosening the server offers a button that
 * fails, and the reverse hides an action somebody is entitled to.
 */

const CREATOR = "user-creator";

function facts(overrides: Partial<DeleteVideoFacts> = {}): DeleteVideoFacts {
  return {
    canArchiveAny: false,
    canDeleteOwnDraft: true,
    actorUserId: CREATOR,
    createdById: CREATOR,
    status: "draft",
    ...overrides,
  };
}

describe("who may delete a video", () => {
  it("lets an admin delete anything, at any stage", () => {
    for (const status of ["draft", "pending_client_review", "approved"] as const) {
      expect(
        mayDeleteVideo(
          facts({ canArchiveAny: true, canDeleteOwnDraft: false, createdById: "someone", status }),
        ),
      ).toBe(true);
    }
  });

  it("lets a creator delete their own draft", () => {
    expect(mayDeleteVideo(facts())).toBe(true);
  });

  it("stops a creator deleting work that came back for changes", () => {
    // The ball is with them, but somebody has written down what was wrong with
    // it. Deleting the file takes that note with it, so the state is no longer
    // theirs alone to discard.
    expect(mayDeleteVideo(facts({ status: "internal_changes_requested" }))).toBe(false);
    expect(mayDeleteVideo(facts({ status: "client_changes_requested" }))).toBe(false);
  });

  it("lets a creator delete an upload that never produced a version", () => {
    expect(mayDeleteVideo(facts({ status: null }))).toBe(true);
  });

  it("lets a creator take back an upload nobody has decided on yet", () => {
    // Uploading sends a version straight to internal review (D143), so this is
    // the nearest thing to a draft there is now.
    expect(mayDeleteVideo(facts({ status: "pending_internal_review" }))).toBe(true);
  });

  it("stops a creator deleting work that is with the client", () => {
    // Deleting here takes the client's review and its comments with it.
    expect(mayDeleteVideo(facts({ status: "pending_client_review" }))).toBe(false);
  });

  it("stops a creator deleting work the client signed off", () => {
    expect(mayDeleteVideo(facts({ status: "approved" }))).toBe(false);
  });

  it("stops a creator deleting somebody else's video", () => {
    expect(mayDeleteVideo(facts({ createdById: "somebody-else" }))).toBe(false);
  });

  it("refuses when either identity is missing rather than treating it as a match", () => {
    expect(mayDeleteVideo(facts({ actorUserId: null }))).toBe(false);
    expect(mayDeleteVideo(facts({ createdById: null }))).toBe(false);
    expect(mayDeleteVideo(facts({ actorUserId: null, createdById: null }))).toBe(false);
  });

  it("refuses a reviewer or a client outright", () => {
    expect(mayDeleteVideo(facts({ canDeleteOwnDraft: false, createdById: CREATOR }))).toBe(false);
  });
});

describe("saying why not", () => {
  it("names the real obstacle", () => {
    expect(deleteRefusalReason(facts({ createdById: "somebody-else" }))).toMatch(/người khác/i);
    expect(deleteRefusalReason(facts({ status: "pending_client_review" }))).toMatch(/người duyệt/i);
    expect(deleteRefusalReason(facts({ canDeleteOwnDraft: false }))).toMatch(/không có quyền/i);
  });
});

describe("what a delete takes", () => {
  it("peels off the newest version when there is one underneath", () => {
    expect(deleteRemoves(2)).toBe("version");
    expect(deleteRemoves(7)).toBe("version");
  });

  it("takes the card only when there is nothing to fall back to", () => {
    expect(deleteRemoves(1)).toBe("asset");
    // A card whose first upload never finished has no version at all, and
    // deleting it is the only thing delete could mean there.
    expect(deleteRemoves(0)).toBe("asset");
  });
});
