import "server-only";
import { workerHeartbeatsCollection } from "@/server/db/collections";
import { listControls, type WorkerControl } from "@/server/workers/worker-control";
import { env } from "@/lib/env";
import { renditionRules } from "@/server/video/renditions";
import { REVIEW_TIMEOUT_HOURS } from "@/server/workflow/transition-policy";
import { WORKER_ID as DEADLINE_WORKER_ID } from "@/server/workers/review-deadline-worker";
import { WORKER_ID as TRANSCODE_WORKER_ID } from "@/server/workers/transcode-worker";

/**
 * What the workers are doing, for somebody who can act on the answer.
 *
 * Two questions, and the second is the one that cost us: is it running, and is
 * it running *this* code. A worker keeps whatever it loaded when it started, so
 * changing a deadline rule and not restarting it leaves the screen calling a
 * version overdue while the worker sweeps for a timeout that no longer exists.
 * Its heartbeat says "ok" throughout, which is true and useless.
 *
 * So each worker reports the rules it loaded, and this compares them with the
 * rules this server is running. A mismatch is the finding; everything else here
 * is context for it.
 */

/** A worker is late once it has missed several turns, not the first one. */
const MISSED_TURNS_BEFORE_STALE = 4;

/** Used when a worker never said how often it wakes. */
const ASSUMED_INTERVAL_SECONDS = 60;

export type WorkerState = "running" | "late" | "never-seen";

export interface WorkerStatusDto {
  id: string;
  /** What it is for, in the words the screen uses. */
  title: string;
  description: string;
  state: WorkerState;
  /**
   * The administrator's switch.
   *
   * Separate from `state`: a paused worker is still running and still
   * reporting, and collapsing the two would hide the difference between "we
   * turned it off" and "it stopped answering".
   */
  control: WorkerControl;
  /** "ok" or "partial" from its last pass; null when it has never run. */
  lastResult: string | null;
  lastRunAt: string | null;
  /** When the process booted, which is what dates the code it is running. */
  startedAt: string | null;
  intervalSeconds: number | null;
  /** What the last pass looked at and did. Names differ per worker. */
  counters: Record<string, number>;
  /**
   * The rules the worker loaded against the ones this server has.
   *
   * `matches` false is the case worth acting on: the worker is alive and
   * enforcing something the app no longer believes.
   */
  rules: {
    matches: boolean;
    /** Only the ones that disagree, so the page can name them. */
    differences: Array<{ rule: string; worker: string; server: string }>;
    server: Record<string, string>;
    worker: Record<string, string> | null;
  };
}

interface KnownWorker {
  id: string;
  title: string;
  description: string;
  /** What this server believes the rules are, for the comparison. */
  rules: () => Record<string, number | string>;
}

/**
 * The workers this installation runs.
 *
 * Listed rather than discovered from the heartbeats, so one that has never
 * started still appears — "never seen" is the most important state a monitor
 * can report, and a table built from what wrote to it can never show it.
 */
const KNOWN: KnownWorker[] = [
  {
    id: DEADLINE_WORKER_ID,
    title: "Hạn duyệt",
    description:
      "Tự duyệt những vòng đã quá hạn, gửi nhắc trước hạn của khách, và dọn các yêu cầu lệch trạng thái.",
    // One pace for both stages. A worker still running the two paces reports
    // their four names and not this one, which reads as a difference — the
    // point of the comparison.
    rules: () => ({ reviewHours: REVIEW_TIMEOUT_HOURS }),
  },
  {
    id: TRANSCODE_WORKER_ID,
    title: "Tạo bản nhẹ",
    // Read as the page is drawn, like the rules: with transcoding off the
    // worker's job is a different one, and the page should not describe the
    // old one (D162).
    get description() {
      return env().TRANSCODE
        ? "Dựng bản MP4 phát được cho video trình duyệt không phát được, và các bản độ phân giải thấp hơn khi chúng được bật."
        : "Transcode đang tắt (TRANSCODE=false): không dựng bản nào, mọi video phát từ tệp gốc. Worker chỉ dọn những video còn chờ trong hàng đợi.";
    },
    rules: () => renditionRules(env().LIGHTER_COPIES, env().TRANSCODE),
  },
];

/** The ids this installation knows, for a route that must refuse the rest. */
export const KNOWN_WORKER_IDS: string[] = KNOWN.map((worker) => worker.id);

/** What a worker is called on screen, for a log line about it. */
export function workerTitle(workerId: string): string {
  return KNOWN.find((worker) => worker.id === workerId)?.title ?? workerId;
}

function asStrings(rules: Record<string, number | string>): Record<string, string> {
  return Object.fromEntries(Object.entries(rules).map(([key, value]) => [key, String(value)]));
}

/**
 * How long a worker may be silent before it is late.
 *
 * Derived from its own interval rather than fixed: the transcode worker wakes
 * four times as often as the deadline one, and a single threshold would either
 * call the slow one late or let the fast one be dead for minutes.
 */
export function lateAfterMs(intervalSeconds: number | null): number {
  return (intervalSeconds ?? ASSUMED_INTERVAL_SECONDS) * MISSED_TURNS_BEFORE_STALE * 1000;
}

/** The three fields the deadline worker wrote before counters were general. */
function legacyCounters(beat: {
  scanned?: number;
  autoApproved?: number;
  failed?: number;
}): Record<string, number> {
  const counters: Record<string, number> = {};
  if (typeof beat.scanned === "number") counters.scanned = beat.scanned;
  if (typeof beat.autoApproved === "number") counters.autoApproved = beat.autoApproved;
  if (typeof beat.failed === "number") counters.failed = beat.failed;
  return counters;
}

export async function listWorkerStatus(now: Date = new Date()): Promise<WorkerStatusDto[]> {
  const ids = KNOWN.map((worker) => worker.id);
  const heartbeats = await workerHeartbeatsCollection();
  const [rows, controls] = await Promise.all([
    heartbeats.find({ _id: { $in: ids } }).toArray(),
    listControls(ids),
  ]);
  const byId = new Map(rows.map((row) => [row._id, row]));
  const running: WorkerControl = { paused: false, pausedAt: null, pausedBy: null };

  return KNOWN.map((worker) => {
    const beat = byId.get(worker.id);
    const server = asStrings(worker.rules());

    if (!beat) {
      return {
        id: worker.id,
        title: worker.title,
        description: worker.description,
        state: "never-seen" as const,
        control: controls.get(worker.id) ?? running,
        lastResult: null,
        lastRunAt: null,
        startedAt: null,
        intervalSeconds: null,
        counters: {},
        rules: { matches: true, differences: [], server, worker: null },
      };
    }

    const reported = beat.rules ? asStrings(beat.rules) : null;
    const differences = reported
      ? Object.entries(server)
          .filter(([rule, value]) => reported[rule] !== value)
          .map(([rule, value]) => ({
            rule,
            // A worker old enough to predate a rule never reported it at all,
            // which is a difference and not a match.
            worker: reported[rule] ?? "—",
            server: value,
          }))
      : [];

    const age = now.getTime() - beat.lastRunAt.getTime();

    return {
      id: worker.id,
      title: worker.title,
      description: worker.description,
      state:
        age <= lateAfterMs(beat.intervalSeconds ?? null) ? ("running" as const) : ("late" as const),
      control: controls.get(worker.id) ?? running,
      lastResult: beat.lastResult,
      lastRunAt: beat.lastRunAt.toISOString(),
      startedAt: beat.startedAt ? beat.startedAt.toISOString() : null,
      intervalSeconds: beat.intervalSeconds ?? null,
      // The old shape wrote three named fields; read either, so a heartbeat
      // left by a worker from before this change still says something.
      counters: beat.counters ?? legacyCounters(beat),
      rules: { matches: differences.length === 0, differences, server, worker: reported },
    };
  });
}
