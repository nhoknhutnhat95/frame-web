import { describe, expect, it } from "vitest";
import {
  describeStage,
  stageProgressFor,
  WORKFLOW_STAGES,
  type StageState,
} from "@/lib/workflow-stage";
import type { WorkflowStatusDto } from "@/types/workflow-dto";

/**
 * The stage model behind "which step is this at?".
 *
 * The interesting cases are the two changes-requested statuses: they must land
 * on the stage that sent them back, not on the one before it, or the track
 * would appear to lose progress every time a reviewer asks for a fix.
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

describe("stage progress", () => {
  it("always returns one state per stage", () => {
    for (const status of [...ALL, null]) {
      expect(stageProgressFor(status).states, String(status)).toHaveLength(WORKFLOW_STAGES.length);
    }
  });

  it("walks the track forward through the happy path", () => {
    const path: Array<[WorkflowStatusDto, StageState[]]> = [
      ["draft", ["current", "todo", "todo", "todo"]],
      ["pending_internal_review", ["done", "current", "todo", "todo"]],
      ["pending_client_review", ["done", "done", "current", "todo"]],
      ["approved", ["done", "done", "done", "done"]],
    ];

    for (const [status, expected] of path) {
      expect(stageProgressFor(status).states, status).toEqual(expected);
    }
  });

  it("keeps changes requested on the stage that sent it back", () => {
    // Not a step backwards: the internal stage is where the work now sits.
    const internal = stageProgressFor("internal_changes_requested");
    expect(internal.currentIndex).toBe(1);
    expect(internal.isBlocked).toBe(true);
    expect(internal.states).toEqual(["done", "blocked", "todo", "todo"]);

    const client = stageProgressFor("client_changes_requested");
    expect(client.currentIndex).toBe(2);
    expect(client.isBlocked).toBe(true);
    expect(client.states).toEqual(["done", "done", "blocked", "todo"]);
  });

  it("marks only approved as complete", () => {
    for (const status of ALL) {
      expect(stageProgressFor(status).isComplete, status).toBe(status === "approved");
    }
  });

  it("puts superseded and archived off the track entirely", () => {
    for (const status of ["superseded", "archived"] as const) {
      const progress = stageProgressFor(status);
      expect(progress.currentIndex, status).toBe(-1);
      expect(
        progress.states.every((state) => state === "todo"),
        status,
      ).toBe(true);
    }
  });

  it("never reports a blocked stage as complete", () => {
    for (const status of ALL) {
      const progress = stageProgressFor(status);
      if (progress.isBlocked) expect(progress.isComplete, status).toBe(false);
    }
  });

  it("describes the position in words", () => {
    expect(describeStage("pending_client_review")).toBe("Step 3 of 4: Client review");
    expect(describeStage("internal_changes_requested")).toBe(
      "Step 2 of 4: Internal review, waiting on changes",
    );
    expect(describeStage("approved")).toBe("Step 4 of 4: Approved, complete");
    expect(describeStage("superseded")).toBe("Replaced by a newer version");
    expect(describeStage(null)).toBe("Not in the review workflow");
  });
});
