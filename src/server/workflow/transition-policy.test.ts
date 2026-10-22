import { describe, expect, it } from "vitest";
import {
  canCreateNewVersionFrom,
  REVIEW_TIMEOUT_HOURS,
  allowedFromStatuses,
  internalDueAtOf,
  computeDueAt,
  computeReminderAt,
  evaluateTransition,
  clientViewOf,
  hasReachedClient,
  isStatusTransitionAllowed,
  isVersionLocked,
  mayDecideAtStage,
  isOverdue,
  transitionTarget,
  type TransitionCheck,
} from "@/server/workflow/transition-policy";
import type { ProjectRole, VideoVersionWorkflowStatus } from "@/server/db/collections";

const CREATOR = "user-creator";
const REVIEWER = "user-reviewer";
const CLIENT = "user-client";

function check(overrides: Partial<TransitionCheck> = {}): TransitionCheck {
  return {
    action: "internal_approve",
    currentStatus: "pending_internal_review",
    actorRoles: ["internal_reviewer"],
    isProjectAdmin: false,
    actorUserId: REVIEWER,
    hasInternalApproval: false,
    ...overrides,
  };
}

describe("transition targets", () => {
  it("routes each action to the documented status", () => {
    expect(transitionTarget("submit_internal")).toBe("pending_internal_review");
    expect(transitionTarget("internal_approve")).toBe("pending_client_review");
    expect(transitionTarget("internal_request_changes")).toBe("internal_changes_requested");
    expect(transitionTarget("client_approve")).toBe("approved");
    expect(transitionTarget("client_request_changes")).toBe("client_changes_requested");
    expect(transitionTarget("auto_approve")).toBe("approved");
    expect(transitionTarget("reopen")).toBe("draft");
  });

  it("never lets internal approval jump straight to approved", () => {
    // The whole point of two stages: internal approval hands off to the client.
    expect(transitionTarget("internal_approve")).not.toBe("approved");
  });

  it("only allows a client decision from client review", () => {
    const others: VideoVersionWorkflowStatus[] = [
      "draft",
      "pending_internal_review",
      "internal_changes_requested",
      "approved",
    ];
    for (const status of others) {
      expect(isStatusTransitionAllowed("client_approve", status), status).toBe(false);
      expect(isStatusTransitionAllowed("client_request_changes", status), status).toBe(false);
    }
    expect(isStatusTransitionAllowed("client_approve", "pending_client_review")).toBe(true);
  });

  it("requires a new version to pass internal review again", () => {
    // A version reworked after client feedback re-enters at internal review.
    expect(isStatusTransitionAllowed("submit_internal", "client_changes_requested")).toBe(true);
    // ...and cannot be pushed straight back to the client.
    expect(isStatusTransitionAllowed("internal_approve", "client_changes_requested")).toBe(false);
  });
});

describe("evaluateTransition — status guard", () => {
  it("rejects an action from the wrong status", () => {
    const verdict = evaluateTransition(check({ currentStatus: "draft" }));
    expect(verdict).toMatchObject({ allowed: false, code: "INVALID_STATUS" });
  });

  it("accepts an action from a valid status", () => {
    expect(evaluateTransition(check())).toMatchObject({ allowed: true, isOverride: false });
  });
});

describe("evaluateTransition — role guard", () => {
  it("rejects a role that cannot perform the action", () => {
    const verdict = evaluateTransition(check({ actorRoles: ["viewer"] }));
    expect(verdict).toMatchObject({ allowed: false, code: "ROLE_NOT_PERMITTED" });
  });

  it("rejects a client reviewer attempting an internal decision", () => {
    const verdict = evaluateTransition(check({ actorRoles: ["client_reviewer"] }));
    expect(verdict).toMatchObject({ allowed: false, code: "ROLE_NOT_PERMITTED" });
  });

  it("rejects a creator attempting a client decision", () => {
    const verdict = evaluateTransition(
      check({
        action: "client_approve",
        currentStatus: "pending_client_review",
        actorRoles: ["content_creator"],
        actorUserId: CREATOR,
        hasInternalApproval: true,
      }),
    );
    expect(verdict).toMatchObject({ allowed: false, code: "ROLE_NOT_PERMITTED" });
  });
});

describe("evaluateTransition — deciding on your own upload", () => {
  /**
   * There was a two-person check here: whoever uploaded a version could not
   * decide on it, whatever else they held. It is gone by decision, because on
   * a small team the editor and the reviewer are one person and the rule left
   * them with nobody to hand the work to. What is left is the role, and
   * assignment where the video names somebody.
   */
  it("lets the uploader approve their own version when they may review at all", () => {
    const verdict = evaluateTransition(
      check({ actorUserId: CREATOR, actorRoles: ["internal_reviewer"] }),
    );
    expect(verdict).toMatchObject({ allowed: true });
  });

  it("lets the uploader request changes on their own version", () => {
    const verdict = evaluateTransition(
      check({
        action: "internal_request_changes",
        actorUserId: CREATOR,
        actorRoles: ["internal_reviewer"],
      }),
    );
    expect(verdict).toMatchObject({ allowed: true });
  });

  it("still refuses the uploader who holds no reviewing role", () => {
    // The rule that carries the weight now: deciding is the reviewer's, and a
    // creator was never one. Nothing about the upload being theirs comes into
    // it — this is the same refusal anybody without the role gets.
    const verdict = evaluateTransition(
      check({ actorUserId: CREATOR, actorRoles: ["content_creator"] }),
    );
    expect(verdict).toMatchObject({ allowed: false, code: "ROLE_NOT_PERMITTED" });
  });

  it("treats an admin's own upload like any other admin decision", () => {
    const everyRole: ProjectRole[] = [
      "project_admin",
      "content_creator",
      "internal_reviewer",
      "client_reviewer",
      "viewer",
    ];
    const verdict = evaluateTransition(
      check({ actorUserId: CREATOR, actorRoles: everyRole, isProjectAdmin: true }),
    );
    expect(verdict).toMatchObject({ allowed: true, isOverride: false });
  });

  it("allows a different internal reviewer", () => {
    expect(evaluateTransition(check({ actorUserId: REVIEWER }))).toMatchObject({ allowed: true });
  });

  it("keeps the client stage a separate question", () => {
    // A client reviewer who somehow uploaded is still a distinct stage.
    const verdict = evaluateTransition(
      check({
        action: "client_approve",
        currentStatus: "pending_client_review",
        actorRoles: ["client_reviewer"],
        actorUserId: CREATOR,
        hasInternalApproval: true,
      }),
    );
    expect(verdict).toMatchObject({ allowed: true });
  });
});

describe("evaluateTransition — internal approval guard", () => {
  it("blocks a client decision when internal review has not passed", () => {
    const verdict = evaluateTransition(
      check({
        action: "client_approve",
        currentStatus: "pending_client_review",
        actorRoles: ["client_reviewer"],
        actorUserId: CLIENT,
        hasInternalApproval: false,
      }),
    );
    expect(verdict).toMatchObject({ allowed: false, code: "INTERNAL_APPROVAL_REQUIRED" });
  });

  it("allows it once internal approval exists", () => {
    const verdict = evaluateTransition(
      check({
        action: "client_approve",
        currentStatus: "pending_client_review",
        actorRoles: ["client_reviewer"],
        actorUserId: CLIENT,
        hasInternalApproval: true,
      }),
    );
    expect(verdict).toMatchObject({ allowed: true });
  });
});

describe("evaluateTransition — admin override", () => {
  it("requires a reason of a sensible length", () => {
    const base = check({ actorRoles: [], isProjectAdmin: true, actorUserId: "admin" });

    expect(evaluateTransition({ ...base, overrideReason: "too short" })).toMatchObject({
      allowed: false,
      code: "OVERRIDE_REASON_REQUIRED",
    });
    expect(evaluateTransition({ ...base, overrideReason: null })).toMatchObject({
      allowed: false,
      code: "OVERRIDE_REASON_REQUIRED",
    });
    expect(evaluateTransition({ ...base, overrideReason: "x".repeat(501) })).toMatchObject({
      allowed: false,
      code: "OVERRIDE_REASON_REQUIRED",
    });
  });

  it("marks a valid override as such", () => {
    const verdict = evaluateTransition(
      check({
        actorRoles: [],
        isProjectAdmin: true,
        actorUserId: "admin",
        overrideReason: "Reviewer is unavailable and the deadline is today",
      }),
    );
    expect(verdict).toEqual({ allowed: true, isOverride: true });
  });

  it("does not mark an in-role action as an override", () => {
    const verdict = evaluateTransition(check({ isProjectAdmin: true }));
    expect(verdict).toEqual({ allowed: true, isOverride: false });
  });

  it("lets an admin submit their own content without calling it an override", () => {
    // Running the workspace is not overriding it: only stepping into a
    // reviewer's place is. An owner submitting their own draft is ordinary.
    const verdict = evaluateTransition(
      check({
        action: "submit_internal",
        currentStatus: "draft",
        actorRoles: [],
        isProjectAdmin: true,
        actorUserId: CREATOR,
      }),
    );
    expect(verdict).toEqual({ allowed: true, isOverride: false });
  });

  it("still treats an admin review decision as an override", () => {
    const verdict = evaluateTransition(
      check({ actorRoles: [], isProjectAdmin: true, actorUserId: "admin" }),
    );
    expect(verdict).toMatchObject({ allowed: false, code: "OVERRIDE_REASON_REQUIRED" });
  });

  it("lets an admin reopen without a policy-level override", () => {
    const verdict = evaluateTransition(
      check({
        action: "reopen",
        currentStatus: "approved",
        actorRoles: [],
        isProjectAdmin: true,
        actorUserId: "admin",
      }),
    );
    expect(verdict).toEqual({ allowed: true, isOverride: false });
  });
});

describe("evaluateTransition — the admin at the client's stage", () => {
  /**
   * The project's admin decides at the client's stage as the client's own
   * reviewers do (D144): no reason, and whoever the stage names. Everywhere
   * else an admin stepping past the people named is still an override.
   */
  const atClient: Partial<TransitionCheck> = {
    action: "client_approve",
    currentStatus: "pending_client_review",
    actorRoles: ["project_admin"],
    isProjectAdmin: true,
    actorUserId: "user-admin",
    hasInternalApproval: true,
  };

  it("approves or asks for changes without a reason", () => {
    expect(evaluateTransition(check(atClient))).toEqual({ allowed: true, isOverride: false });
    expect(evaluateTransition(check({ ...atClient, action: "client_request_changes" }))).toEqual({
      allowed: true,
      isOverride: false,
    });
  });

  it("does so whoever the stage names", () => {
    expect(evaluateTransition(check({ ...atClient, assignedReviewerIds: [CLIENT] }))).toEqual({
      allowed: true,
      isOverride: false,
    });
  });

  it("still waits for internal review to pass", () => {
    expect(evaluateTransition(check({ ...atClient, hasInternalApproval: false }))).toMatchObject({
      allowed: false,
      code: "INTERNAL_APPROVAL_REQUIRED",
    });
  });

  it("still records an override as one, reason and all", () => {
    // Asked for by name, through the override path, which hands in no roles.
    const override = { ...atClient, actorRoles: [] };
    expect(evaluateTransition(check(override))).toMatchObject({
      allowed: false,
      code: "OVERRIDE_REASON_REQUIRED",
    });
    expect(
      evaluateTransition(
        check({ ...override, overrideReason: "The client approved it on the phone" }),
      ),
    ).toEqual({ allowed: true, isOverride: true });
  });

  it("still asks a reason at the internal stage of an admin past the named reviewers", () => {
    const verdict = evaluateTransition(
      check({
        actorRoles: ["project_admin"],
        isProjectAdmin: true,
        actorUserId: "user-admin",
        assignedReviewerIds: [REVIEWER],
      }),
    );
    expect(verdict).toMatchObject({ allowed: false, code: "OVERRIDE_REASON_REQUIRED" });
  });

  it("gives nobody else the client's stage", () => {
    for (const role of ["content_creator", "internal_reviewer", "viewer"] as ProjectRole[]) {
      const verdict = evaluateTransition(
        check({ ...atClient, actorRoles: [role], isProjectAdmin: false, actorUserId: CREATOR }),
      );
      expect(verdict, role).toMatchObject({ allowed: false, code: "ROLE_NOT_PERMITTED" });
    }
  });
});

describe("evaluateTransition — system actor", () => {
  it("lets the worker auto-approve", () => {
    const verdict = evaluateTransition(
      check({
        action: "auto_approve",
        currentStatus: "pending_client_review",
        actorRoles: [],
        actorUserId: null,
        isSystemActor: true,
      }),
    );
    expect(verdict).toMatchObject({ allowed: true });
  });

  it("does not let the worker do anything else", () => {
    const verdict = evaluateTransition(
      check({ action: "internal_approve", actorUserId: null, isSystemActor: true }),
    );
    expect(verdict).toMatchObject({ allowed: false, code: "ROLE_NOT_PERMITTED" });
  });

  it("does not let a user trigger auto-approval", () => {
    const verdict = evaluateTransition(
      check({
        action: "auto_approve",
        currentStatus: "pending_client_review",
        actorRoles: ["project_admin"],
        isProjectAdmin: true,
        overrideReason: "Trying to force the automatic path",
      }),
    );
    expect(verdict).toMatchObject({ allowed: false, code: "ROLE_NOT_PERMITTED" });
  });

  it("still respects the status guard for the worker", () => {
    const verdict = evaluateTransition(
      check({ action: "auto_approve", currentStatus: "approved", isSystemActor: true }),
    );
    expect(verdict).toMatchObject({ allowed: false, code: "INVALID_STATUS" });
  });
});

describe("deadline arithmetic", () => {
  const submittedAt = new Date("2026-03-10T09:00:00.000Z");

  it("gives every review three days, with nothing to choose", () => {
    expect(REVIEW_TIMEOUT_HOURS).toBe(72);
    expect(computeDueAt(submittedAt).toISOString()).toBe("2026-03-13T09:00:00.000Z");
  });

  it("counts elapsed time across a weekend", () => {
    // Friday evening plus three days is Monday evening, not Wednesday.
    const friday = new Date("2026-03-13T18:00:00.000Z");
    expect(computeDueAt(friday).toISOString()).toBe("2026-03-16T18:00:00.000Z");
  });

  it("is unaffected by a DST boundary, because it is pure elapsed UTC", () => {
    // 29 March 2026 is a European DST change; elapsed hours must not shift.
    const beforeDst = new Date("2026-03-29T00:30:00.000Z");
    const due = computeDueAt(beforeDst);
    expect(due.getTime() - beforeDst.getTime()).toBe(72 * 60 * 60 * 1000);
  });

  it("reminds four hours before the deadline the request holds", () => {
    // From the deadline itself, not from the submission plus today's rule: a
    // request made under an older rule is reminded against the deadline it has.
    expect(computeReminderAt(new Date("2026-03-13T09:00:00.000Z")).toISOString()).toBe(
      "2026-03-13T05:00:00.000Z",
    );
    expect(computeReminderAt(new Date("2026-03-11T09:00:00.000Z")).toISOString()).toBe(
      "2026-03-11T05:00:00.000Z",
    );
  });

  it("treats the exact deadline as due", () => {
    const dueAt = computeDueAt(submittedAt);
    expect(isOverdue(dueAt, dueAt)).toBe(true);
    expect(isOverdue(dueAt, new Date(dueAt.getTime() - 1))).toBe(false);
    expect(isOverdue(dueAt, new Date(dueAt.getTime() + 1))).toBe(true);
  });
});

describe("status predicates", () => {
  it("shows a client only what reached them", () => {
    const sent = new Date();
    const reached = (workflowStatus: VideoVersionWorkflowStatus, clientSubmittedAt: Date | null) =>
      hasReachedClient({ workflowStatus, clientSubmittedAt });

    // Live at the client's stage: theirs, by the status alone.
    expect(reached("pending_client_review", null)).toBe(true);
    expect(reached("client_changes_requested", null)).toBe(true);
    expect(reached("approved", null)).toBe(true);
    // Never past the team.
    expect(reached("pending_internal_review", null)).toBe(false);
    expect(reached("internal_changes_requested", null)).toBe(false);
    expect(reached("archived", sent)).toBe(false);
    // Replaced or reopened: theirs only if it was ever handed to them. A cut
    // the internal reviewers turned down is superseded too (D148).
    expect(reached("superseded", sent)).toBe(true);
    expect(reached("superseded", null)).toBe(false);
    expect(reached("draft", sent)).toBe(true);
    expect(reached("draft", null)).toBe(false);
  });

  it("gives a client the newest version they had, marked while the team revises it", () => {
    const sent = new Date();
    const v1 = { id: "v1", workflowStatus: "superseded" as const, clientSubmittedAt: sent };
    const v2 = {
      id: "v2",
      workflowStatus: "pending_internal_review" as const,
      clientSubmittedAt: null,
    };

    // v2 is with the team: the client keeps v1, being revised.
    expect(clientViewOf([v2, v1])).toEqual({ version: v1, isBeingRevised: true });
    // v2 reached them: theirs, and nothing is being revised.
    const v2Sent = {
      ...v2,
      workflowStatus: "pending_client_review" as const,
      clientSubmittedAt: sent,
    };
    expect(clientViewOf([v2Sent, v1])).toEqual({ version: v2Sent, isBeingRevised: false });
    // Asked changes on, and nothing newer yet: theirs as it is.
    const asked = { ...v1, workflowStatus: "client_changes_requested" as const };
    expect(clientViewOf([asked])).toEqual({ version: asked, isBeingRevised: false });
    // Reopened after they approved it: theirs, being revised.
    const reopened = { ...v1, workflowStatus: "draft" as const };
    expect(clientViewOf([reopened])).toEqual({ version: reopened, isBeingRevised: true });
    // Nothing ever reached them: no video at all, as before.
    expect(clientViewOf([v2])).toBeNull();
  });

  it("locks a version while it is under review", () => {
    expect(isVersionLocked("pending_internal_review")).toBe(true);
    expect(isVersionLocked("pending_client_review")).toBe(true);
    expect(isVersionLocked("draft")).toBe(false);
    expect(isVersionLocked("internal_changes_requested")).toBe(false);
  });

  it("allows a new version from the states that call for rework", () => {
    expect(canCreateNewVersionFrom("internal_changes_requested")).toBe(true);
    expect(canCreateNewVersionFrom("client_changes_requested")).toBe(true);
    expect(canCreateNewVersionFrom("draft")).toBe(true);
  });

  it("refuses one while the client's decision is outstanding", () => {
    expect(canCreateNewVersionFrom("pending_client_review")).toBe(false);
  });

  it("takes one in place of a version still in internal review", () => {
    expect(canCreateNewVersionFrom("pending_internal_review")).toBe(true);
  });

  it("refuses one on top of approved work", () => {
    // Signed off is finished. Resuming work on it is an admin reopening the
    // video with a written reason, not a quiet upload that moves it on.
    expect(canCreateNewVersionFrom("approved")).toBe(false);
  });
});

describe("reviewer assignment", () => {
  it("lets anyone with the role decide when the video names nobody", () => {
    const verdict = evaluateTransition(check({ assignedReviewerIds: [] }));
    expect(verdict).toEqual({ allowed: true, isOverride: false });
  });

  it("lets the assigned reviewer decide", () => {
    const verdict = evaluateTransition(check({ assignedReviewerIds: [REVIEWER] }));
    expect(verdict).toEqual({ allowed: true, isOverride: false });
  });

  it("turns away a reviewer the video is not assigned to", () => {
    const verdict = evaluateTransition(
      check({ actorUserId: "user-other", assignedReviewerIds: [REVIEWER] }),
    );
    expect(verdict).toMatchObject({ allowed: false, code: "NOT_ASSIGNED_REVIEWER" });
  });

  it("checks the client list for a client decision, not the internal one", () => {
    const base: Partial<TransitionCheck> = {
      action: "client_approve",
      currentStatus: "pending_client_review",
      actorRoles: ["client_reviewer"],
      actorUserId: CLIENT,
      hasInternalApproval: true,
    };

    expect(evaluateTransition(check({ ...base, assignedReviewerIds: [CLIENT] }))).toEqual({
      allowed: true,
      isOverride: false,
    });
    expect(
      evaluateTransition(check({ ...base, assignedReviewerIds: ["another-client"] })),
    ).toMatchObject({ allowed: false, code: "NOT_ASSIGNED_REVIEWER" });
  });

  it("lets an admin step in, but only with a reason", () => {
    const admin: Partial<TransitionCheck> = {
      actorUserId: "user-admin",
      actorRoles: ["internal_reviewer"],
      isProjectAdmin: true,
      assignedReviewerIds: [REVIEWER],
    };

    expect(evaluateTransition(check(admin))).toMatchObject({
      allowed: false,
      code: "OVERRIDE_REASON_REQUIRED",
    });
    expect(
      evaluateTransition(check({ ...admin, overrideReason: "Reviewer is on leave this week" })),
    ).toEqual({ allowed: true, isOverride: true });
  });

  it("lets the named reviewer decide on a version they uploaded themselves", () => {
    // Naming somebody is how a team that wants two people gets two people;
    // naming the uploader is a team saying it does not need them.
    const verdict = evaluateTransition(
      check({ actorUserId: CREATOR, assignedReviewerIds: [CREATOR] }),
    );
    expect(verdict).toMatchObject({ allowed: true });
  });

  it("does not gate submission or reopening on assignment", () => {
    expect(
      evaluateTransition(
        check({
          action: "submit_internal",
          currentStatus: "draft",
          actorRoles: ["content_creator"],
          actorUserId: CREATOR,
          assignedReviewerIds: [REVIEWER],
        }),
      ),
    ).toEqual({ allowed: true, isOverride: false });

    expect(
      evaluateTransition(
        check({
          action: "reopen",
          currentStatus: "approved",
          actorRoles: ["project_admin"],
          actorUserId: "user-admin",
          assignedReviewerIds: [REVIEWER],
        }),
      ),
    ).toEqual({ allowed: true, isOverride: false });
  });
});

describe("an unplayable version", () => {
  it("cannot be sent for review", () => {
    // A rejected upload is still a version, so that the reason it was rejected
    // has somewhere to appear. It must not reach a reviewer.
    const verdict = evaluateTransition(
      check({
        action: "submit_internal",
        currentStatus: "draft",
        actorRoles: ["content_creator"],
        actorUserId: CREATOR,
        isVersionPlayable: false,
      }),
    );

    expect(verdict).toMatchObject({ allowed: false, code: "VERSION_NOT_PLAYABLE" });
  });

  it("still answers a role failure first", () => {
    // Somebody with no business submitting hears that, not a report on the
    // state of a file they were never going to touch.
    const verdict = evaluateTransition(
      check({
        action: "submit_internal",
        currentStatus: "draft",
        actorRoles: ["viewer"],
        actorUserId: "user-viewer",
        isVersionPlayable: false,
      }),
    );

    expect(verdict).toMatchObject({ code: "ROLE_NOT_PERMITTED" });
  });

  it("leaves every other action alone", () => {
    // Only submission is blocked. An admin still has to be able to reopen or
    // clean up whatever state the video ended in.
    const verdict = evaluateTransition(
      check({
        action: "reopen",
        currentStatus: "approved",
        actorRoles: ["project_admin"],
        actorUserId: "user-admin",
        isVersionPlayable: false,
      }),
    );

    expect(verdict).toEqual({ allowed: true, isOverride: false });
  });

  it("does not block a playable one, or one that never said", () => {
    for (const playable of [true, undefined]) {
      const verdict = evaluateTransition(
        check({
          action: "submit_internal",
          currentStatus: "draft",
          actorRoles: ["content_creator"],
          actorUserId: CREATOR,
          isVersionPlayable: playable,
        }),
      );
      expect(verdict, String(playable)).toEqual({ allowed: true, isOverride: false });
    }
  });
});

describe("who may decide at a stage", () => {
  // The review screen draws its buttons from this, so anything it says yes to
  // must be something evaluateTransition would also allow. The screen used to
  // apply its own rule and hid the buttons on every video that named nobody.
  const may = (assignedReviewerIds: string[], actorUserId: string, isProjectAdmin = false) =>
    mayDecideAtStage({ assignedReviewerIds, actorUserId, isProjectAdmin });

  it("opens an unassigned stage to anyone holding the role", () => {
    expect(may([], REVIEWER)).toBe(true);
  });

  it("restricts an assigned stage to the people named", () => {
    expect(may([REVIEWER], REVIEWER)).toBe(true);
    expect(may([REVIEWER], "somebody-else")).toBe(false);
  });

  it("lets a workspace admin in either way", () => {
    expect(may([REVIEWER], "user-admin", true)).toBe(true);
    expect(may([], "user-admin", true)).toBe(true);
  });

  it("agrees with the policy on every combination", () => {
    const cases: Array<[string[], string]> = [
      [[], REVIEWER],
      [[REVIEWER], REVIEWER],
      [[REVIEWER], "outsider"],
      [[REVIEWER, "other"], "other"],
    ];

    for (const [assigned, actor] of cases) {
      const screenSaysYes = may(assigned, actor);
      const policySaysYes = evaluateTransition(
        check({ actorUserId: actor, assignedReviewerIds: assigned }),
      ).allowed;

      expect(screenSaysYes, `${JSON.stringify(assigned)} / ${actor}`).toBe(policySaysYes);
    }
  });
});

describe("the internal review deadline", () => {
  const submitted = new Date("2026-01-01T09:00:00.000Z");

  it("counts the window the review recorded, from submission", () => {
    expect(
      internalDueAtOf({ internalSubmittedAt: submitted, internalTimeoutHours: 72 })?.toISOString(),
    ).toBe("2026-01-04T09:00:00.000Z");

    // The hours on the version, not today's rule: a review that began under an
    // older one keeps the deadline it was given.
    expect(
      internalDueAtOf({ internalSubmittedAt: submitted, internalTimeoutHours: 24 })?.toISOString(),
    ).toBe("2026-01-02T09:00:00.000Z");
  });

  it("reads a version that recorded no hours as running under today's rule", () => {
    expect(internalDueAtOf({ internalSubmittedAt: submitted })?.toISOString()).toBe(
      "2026-01-04T09:00:00.000Z",
    );
    expect(
      internalDueAtOf({
        internalSubmittedAt: submitted,
        internalTimeoutHours: null,
      })?.toISOString(),
    ).toBe("2026-01-04T09:00:00.000Z");
  });

  it("is nothing at all until the version is submitted", () => {
    expect(internalDueAtOf({ internalSubmittedAt: null, internalTimeoutHours: 72 })).toBeNull();
  });

  it("gives the internal stage the same three days as the client's", () => {
    // One rule read on both sides of the workflow.
    const internal = internalDueAtOf({ internalSubmittedAt: submitted });
    expect(internal?.getTime()).toBe(computeDueAt(submitted).getTime());
  });

  it("hands the version to the client when it passes", () => {
    // Two automatic steps, each from its own stage. Between them an unattended
    // version can go from submitted to approved with nobody opening it, which
    // is what these two rules mean together.
    expect(allowedFromStatuses("auto_approve_internal")).toEqual(["pending_internal_review"]);
    expect(transitionTarget("auto_approve_internal")).toBe("pending_client_review");
    expect(allowedFromStatuses("auto_approve")).toEqual(["pending_client_review"]);
    expect(transitionTarget("auto_approve")).toBe("approved");
  });
});
