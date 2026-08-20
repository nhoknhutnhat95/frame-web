import { describeStage, stageProgressFor, WORKFLOW_STAGES } from "@/lib/workflow-stage";
import { cn } from "@/lib/utils";
import type { WorkflowStatusDto } from "@/types/workflow-dto";

/**
 * Four segments, one per stage, filled up to where the version has got to.
 *
 * Position carries the meaning here, not colour: the third segment being lit
 * says "client review" whether or not you can tell amber from green. Colour
 * only adds the difference between moving and stuck, and the status label
 * beside the track says that in words as well.
 */

const SEGMENT: Record<string, string> = {
  done: "bg-success",
  current: "bg-primary",
  blocked: "bg-warning",
  todo: "bg-border",
};

interface WorkflowStageTrackProps {
  status: WorkflowStatusDto | null;
  /** Adds the stage names underneath. Off by default: cards are narrow. */
  showLabels?: boolean;
  className?: string;
}

export function WorkflowStageTrack({ status, showLabels, className }: WorkflowStageTrackProps) {
  const progress = stageProgressFor(status);
  const isOffTrack = progress.currentIndex < 0;

  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <div
        className="flex items-center gap-1"
        role="img"
        aria-label={describeStage(status)}
        data-testid="stage-track"
        data-stage={isOffTrack ? "off-track" : WORKFLOW_STAGES[progress.currentIndex].key}
        data-blocked={progress.isBlocked ? "true" : "false"}
      >
        {progress.states.map((state, index) => (
          <span
            key={WORKFLOW_STAGES[index].key}
            aria-hidden
            className={cn(
              "h-1 flex-1 rounded-full transition-colors duration-200",
              SEGMENT[state],
              // The stage in play is thicker, so the eye lands on it before it
              // has read anything.
              state === "current" || state === "blocked" ? "h-1.5" : null,
            )}
          />
        ))}
      </div>

      {showLabels ? (
        <div className="flex items-center gap-1" aria-hidden>
          {WORKFLOW_STAGES.map((stage, index) => (
            <span
              key={stage.key}
              className={cn(
                "flex-1 truncate text-[10px]",
                index === progress.currentIndex
                  ? "font-medium text-foreground"
                  : "text-muted-foreground",
              )}
            >
              {stage.label}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
