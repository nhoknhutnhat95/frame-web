import { describe, expect, it } from "vitest";
import { assertAssignedReviewer, type VersionAccess } from "@/server/workflow/version-access";
import { AppError } from "@/lib/errors";

/**
 * The guard the decision routes run before the policy sees anything.
 *
 * It is the third place the assignment rule is applied — after the review
 * screen, which decides whether to draw the button, and before the policy,
 * which decides whether the transition is legal. All three now read
 * `mayDecideAtStage`, but this one carried its own copy for a while and refused
 * decisions the policy behind it would have allowed. Testing the predicate
 * alone did not catch that, so this tests the guard.
 */

const REVIEWER = "user-reviewer";

function access(overrides: {
  internalReviewerIds?: string[];
  clientReviewerIds?: string[];
  userId?: string;
  isWorkspaceAdmin?: boolean;
}): VersionAccess {
  return {
    user: { id: overrides.userId ?? REVIEWER },
    isWorkspaceAdmin: overrides.isWorkspaceAdmin ?? false,
    video: {
      internalReviewerIds: overrides.internalReviewerIds ?? [],
      clientReviewerIds: overrides.clientReviewerIds ?? [],
    },
  } as unknown as VersionAccess;
}

describe("the assigned-reviewer guard", () => {
  it("lets anyone through when the video names nobody", () => {
    // The state every video is in until somebody sets reviewers.
    expect(() => assertAssignedReviewer(access({}), "internal")).not.toThrow();
    expect(() => assertAssignedReviewer(access({}), "client")).not.toThrow();
  });

  it("lets a named reviewer through", () => {
    expect(() =>
      assertAssignedReviewer(access({ internalReviewerIds: [REVIEWER] }), "internal"),
    ).not.toThrow();
  });

  it("turns away somebody the video does not name", () => {
    expect(() =>
      assertAssignedReviewer(access({ internalReviewerIds: ["somebody-else"] }), "internal"),
    ).toThrow(AppError);
  });

  it("lets a workspace admin through either way", () => {
    for (const assigned of [[], ["somebody-else"]]) {
      expect(() =>
        assertAssignedReviewer(
          access({ internalReviewerIds: assigned, isWorkspaceAdmin: true }),
          "internal",
        ),
      ).not.toThrow();
    }
  });

  it("reads the list belonging to the stage it was asked about", () => {
    // Named for the client stage only: the internal stage must still refuse.
    const onlyClient = access({
      internalReviewerIds: ["somebody-else"],
      clientReviewerIds: [REVIEWER],
    });

    expect(() => assertAssignedReviewer(onlyClient, "client")).not.toThrow();
    expect(() => assertAssignedReviewer(onlyClient, "internal")).toThrow(AppError);
  });
});
