import type { WorkflowStatusDto } from "@/types/workflow-dto";

/**
 * Where a version sits in the two-stage approval, as a position on a track.
 *
 * The workflow has eight statuses but only four places a person cares about:
 * being made, being checked internally, being checked by the client, and done.
 * Two of those statuses are the same place with a problem attached — changes
 * requested is not a step backwards on the track, it is the step you are on,
 * blocked. Collapsing them that way is what makes "which step is this at?"
 * answerable at a glance across a grid of cards.
 *
 * Pure and client-safe on purpose: the card, the queue and the review bar all
 * read from here, so they cannot disagree about what stage something is at.
 */

export type WorkflowStageKey = "draft" | "internal" | "client" | "approved";

export interface WorkflowStage {
  key: WorkflowStageKey;
  label: string;
  /** Shown in the accessible description, where the short label is ambiguous. */
  longLabel: string;
}

export const WORKFLOW_STAGES: readonly WorkflowStage[] = [
  { key: "draft", label: "Draft", longLabel: "Draft" },
  { key: "internal", label: "Internal", longLabel: "Internal review" },
  { key: "client", label: "Client", longLabel: "Client review" },
  { key: "approved", label: "Approved", longLabel: "Approved" },
];

export type StageState = "todo" | "current" | "blocked" | "done";

export interface StageProgress {
  /** Index into {@link WORKFLOW_STAGES}, or -1 for a status that is off the track. */
  currentIndex: number;
  /** True when the current stage is waiting on a fix rather than on a decision. */
  isBlocked: boolean;
  /** True once the whole track is complete. */
  isComplete: boolean;
  /** One state per stage, in order. */
  states: StageState[];
}

/** Which stage each status sits at, and whether it is blocked there. */
const POSITIONS: Record<WorkflowStatusDto, { index: number; blocked: boolean } | null> = {
  draft: { index: 0, blocked: false },
  pending_internal_review: { index: 1, blocked: false },
  // Sent back by an internal reviewer: still the internal stage, now blocked.
  internal_changes_requested: { index: 1, blocked: true },
  pending_client_review: { index: 2, blocked: false },
  client_changes_requested: { index: 2, blocked: true },
  approved: { index: 3, blocked: false },
  // Neither of these is on the track: one was replaced, the other put away.
  superseded: null,
  archived: null,
};

const OFF_TRACK: StageProgress = {
  currentIndex: -1,
  isBlocked: false,
  isComplete: false,
  states: WORKFLOW_STAGES.map(() => "todo" as StageState),
};

export function stageProgressFor(status: WorkflowStatusDto | null): StageProgress {
  if (status == null) return OFF_TRACK;

  const position = POSITIONS[status];
  if (!position) return OFF_TRACK;

  const isComplete = position.index === WORKFLOW_STAGES.length - 1 && !position.blocked;

  const states = WORKFLOW_STAGES.map((_, index): StageState => {
    if (index < position.index) return "done";
    if (index > position.index) return "todo";
    if (position.blocked) return "blocked";
    return isComplete ? "done" : "current";
  });

  return { currentIndex: position.index, isBlocked: position.blocked, isComplete, states };
}

/** "Step 3 of 4: Client review", for a screen reader or a tooltip. */
export function describeStage(status: WorkflowStatusDto | null): string {
  const progress = stageProgressFor(status);
  if (progress.currentIndex < 0) {
    return status === "superseded" ? "Replaced by a newer version" : "Not in the review workflow";
  }

  const stage = WORKFLOW_STAGES[progress.currentIndex];
  const position = `Step ${progress.currentIndex + 1} of ${WORKFLOW_STAGES.length}`;

  if (progress.isComplete) return `${position}: ${stage.longLabel}, complete`;
  if (progress.isBlocked) return `${position}: ${stage.longLabel}, waiting on changes`;
  return `${position}: ${stage.longLabel}`;
}
