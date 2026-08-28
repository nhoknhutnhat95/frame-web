"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CircleCheck,
  CircleSlash,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { apiFetch, messageFor } from "@/lib/api-client";
import { formatAbsoluteDate, formatRelativeTime } from "@/lib/format";
import { useNow } from "@/hooks/use-now";
import { cn } from "@/lib/utils";
import type { WorkerStatusDto } from "@/server/workers/worker-status";

/**
 * The background workers, and whether they are doing what this build asks.
 *
 * The line that matters is the rule comparison. A worker keeps the code it
 * started with, so changing a review deadline and leaving it running gives a
 * screen that calls a version overdue and a worker that never picks it up —
 * with a heartbeat reading "ok" the whole time. Liveness alone would have shown
 * green through exactly that.
 *
 * Polled rather than server-rendered: what is being asked is what is true now,
 * and a page that answered it at render time would go quietly wrong the moment
 * somebody left it open.
 */

const POLL_MS = 15_000;

const STATE_META = {
  running: { label: "Đang chạy", icon: CircleCheck, className: "text-success" },
  late: { label: "Trễ nhịp", icon: TriangleAlert, className: "text-warning" },
  "never-seen": { label: "Chưa từng chạy", icon: CircleSlash, className: "text-muted-foreground" },
} as const;

/** The counter names, in the words somebody reading this would use. */
const COUNTER_LABEL: Record<string, string> = {
  scanned: "Đã quét",
  autoApproved: "Tự duyệt (khách)",
  internalAutoApproved: "Tự duyệt (nội bộ)",
  remindersSent: "Nhắc đã gửi",
  reconciled: "Đã dọn",
  failed: "Thất bại",
  claimed: "Đã nhận",
  encoded: "Đã dựng",
  skipped: "Bỏ qua",
};

/** The rule names, likewise. */
const RULE_LABEL: Record<string, string> = {
  internalStandardHours: "Nội bộ · tiêu chuẩn (giờ)",
  internalUrgentHours: "Nội bộ · gấp (giờ)",
  clientStandardHours: "Khách · tiêu chuẩn (giờ)",
  clientUrgentHours: "Khách · gấp (giờ)",
  ladder: "Các mức độ phân giải",
};

export function WorkerPanel() {
  const router = useRouter();
  const [workers, setWorkers] = useState<WorkerStatusDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [pausing, setPausing] = useState<string | null>(null);
  // Null on the server, so the ages below render identically on both passes.
  const now = useNow();

  const load = useCallback(async () => {
    try {
      const page = await apiFetch<{ items: WorkerStatusDto[] }>("/api/admin/workers");
      setWorkers(page.items);
      setError(null);
    } catch (caught) {
      setError(messageFor(caught, "Không đọc được trạng thái worker"));
    }
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;

    // Stopped while the tab is hidden. Nobody is reading a worker's state on a
    // page they cannot see, and this is the one screen somebody leaves open.
    const start = () => {
      void load();
      timer ??= setInterval(() => void load(), POLL_MS);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };

    const onVisibility = () => (document.hidden ? stop() : start());
    if (!document.hidden) start();
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [load]);

  async function refresh() {
    setIsRefreshing(true);
    await load();
    setIsRefreshing(false);
  }

  async function setPaused(worker: WorkerStatusDto, paused: boolean) {
    setPausing(worker.id);
    try {
      await apiFetch(`/api/admin/workers/${worker.id}`, { method: "PATCH", body: { paused } });
      toast.success(paused ? `Đã tạm dừng ${worker.title}` : `${worker.title} chạy lại`);
      await load();
      // The audit tab beside this one is rendered on the server, and pausing a
      // worker writes a line into it. Without this the log is a snapshot from
      // whenever the page was opened, which is the wrong thing for a screen
      // whose whole subject is what is true right now.
      router.refresh();
    } catch (caught) {
      toast.error(messageFor(caught, "Không đổi được trạng thái worker"));
    } finally {
      setPausing(null);
    }
  }

  if (error) {
    return (
      <div className="rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive">
        {error}
      </div>
    );
  }

  if (!workers) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3" data-testid="worker-panel">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          Worker chạy ở tiến trình riêng và giữ nguyên mã nguồn nó nạp lúc khởi động. Nếu luật ở đây
          khác với luật của máy chủ thì phải khởi động lại worker.
        </p>
        <Button variant="ghost" size="sm" onClick={refresh} disabled={isRefreshing}>
          {isRefreshing ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
          ) : (
            <RefreshCw className="size-3.5" aria-hidden />
          )}
          Tải lại
        </Button>
      </div>

      {workers.map((worker) => {
        const meta = STATE_META[worker.state];
        const Icon = meta.icon;
        const isStaleCode = !worker.rules.matches;
        const isPaused = worker.control.paused;

        return (
          <section
            key={worker.id}
            data-testid="worker-row"
            data-worker={worker.id}
            data-state={worker.state}
            data-rules={worker.rules.matches ? "current" : "stale"}
            data-paused={isPaused ? "true" : "false"}
            className={cn(
              "rounded-xl border border-border p-4",
              isStaleCode && "border-warning/50 bg-warning/5",
              isPaused && "border-destructive/50 bg-destructive/5",
            )}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="flex items-center gap-2 text-sm font-medium">
                  {worker.title}
                  <span
                    className={cn("flex items-center gap-1 text-xs font-normal", meta.className)}
                  >
                    <Icon className="size-3.5" aria-hidden />
                    {meta.label}
                  </span>
                </h3>
                <p className="mt-0.5 text-xs text-muted-foreground">{worker.description}</p>
              </div>

              <Button
                variant={isPaused ? "default" : "outline"}
                size="sm"
                disabled={pausing === worker.id || worker.state === "never-seen"}
                onClick={() => void setPaused(worker, !isPaused)}
                data-testid="worker-pause"
              >
                {pausing === worker.id ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                ) : isPaused ? (
                  <Play className="size-3.5" aria-hidden />
                ) : (
                  <Pause className="size-3.5" aria-hidden />
                )}
                {isPaused ? "Cho chạy lại" : "Tạm dừng"}
              </Button>

              <dl className="flex shrink-0 flex-col items-end gap-0.5 text-xs text-muted-foreground">
                <div className="flex gap-1.5">
                  <dt>Lượt gần nhất</dt>
                  <dd
                    className="font-medium text-foreground"
                    title={worker.lastRunAt ? formatAbsoluteDate(worker.lastRunAt) : undefined}
                  >
                    {worker.lastRunAt && now != null
                      ? formatRelativeTime(worker.lastRunAt, new Date(now))
                      : "—"}
                  </dd>
                </div>
                <div className="flex gap-1.5">
                  <dt>Khởi động</dt>
                  <dd
                    className="font-medium text-foreground"
                    title={worker.startedAt ? formatAbsoluteDate(worker.startedAt) : undefined}
                  >
                    {worker.startedAt && now != null
                      ? formatRelativeTime(worker.startedAt, new Date(now))
                      : "—"}
                  </dd>
                </div>
                {worker.intervalSeconds ? (
                  <div className="flex gap-1.5">
                    <dt>Chu kỳ</dt>
                    <dd className="font-medium text-foreground">{worker.intervalSeconds}s</dd>
                  </div>
                ) : null}
              </dl>
            </div>

            {isPaused ? (
              <p
                data-testid="worker-paused-note"
                className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                Đang tạm dừng — tiến trình vẫn chạy nhưng không làm gì cả.
                {worker.id === "review-deadline-worker"
                  ? " Trong lúc này không có hạn duyệt nào được thực thi."
                  : " Trong lúc này không có bản nhẹ nào được dựng."}
              </p>
            ) : null}

            {isStaleCode ? (
              <div
                data-testid="worker-stale-rules"
                className="mt-3 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning"
              >
                <p className="font-medium">
                  Worker đang chạy luật cũ — hãy khởi động lại nó. Tạm dừng rồi cho chạy lại không
                  sửa được điều này: vẫn là tiến trình cũ với mã nguồn cũ.
                </p>
                <ul className="mt-1 flex flex-col gap-0.5">
                  {worker.rules.differences.map((difference) => (
                    <li key={difference.rule}>
                      {RULE_LABEL[difference.rule] ?? difference.rule}: worker{" "}
                      <span className="font-mono">{difference.worker}</span>, máy chủ{" "}
                      <span className="font-mono">{difference.server}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {Object.keys(worker.counters).length > 0 ? (
              <dl className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                {Object.entries(worker.counters).map(([name, value]) => (
                  <div key={name} className="flex gap-1.5">
                    <dt className="text-muted-foreground">{COUNTER_LABEL[name] ?? name}</dt>
                    <dd
                      className={cn(
                        "font-medium",
                        value > 0 && name === "failed" && "text-destructive",
                      )}
                    >
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
