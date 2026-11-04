"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ChevronDown, Loader2, RotateCw, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { newClientId } from "@/lib/ids";
import { formatBytes } from "@/lib/format";
import {
  startUpload,
  type UploadHandle,
  type UploadOptions,
  type UploadProgress,
} from "@/lib/upload-client";
import { cn } from "@/lib/utils";
import type { AssetDto } from "@/types/dto";

export interface QueueItem extends UploadProgress {
  id: string;
  fileName: string;
  file: File;
  options?: UploadOptions;
}

interface UseUploadQueueOptions {
  projectId: string;
  onCompleted?: (asset: AssetDto) => void;
}

/**
 * Owns the in-flight uploads for a project page. Handles are kept in a ref so
 * cancelling never depends on a re-render having happened.
 */
export function useUploadQueue({ projectId, onCompleted }: UseUploadQueueOptions) {
  const [items, setItems] = useState<QueueItem[]>([]);
  const handles = useRef(new Map<string, UploadHandle>());
  const router = useRouter();

  const patch = useCallback((id: string, changes: Partial<QueueItem>) => {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...changes } : item)));
  }, []);

  const run = useCallback(
    (id: string, file: File, options?: UploadOptions) => {
      const handle = startUpload({
        file,
        projectId,
        options,
        onProgress: (progress) => patch(id, progress),
      });
      handles.current.set(id, handle);

      void handle.promise.then((asset) => {
        handles.current.delete(id);
        if (asset) {
          onCompleted?.(asset);
          router.refresh();
        }
      });
    },
    [projectId, patch, onCompleted, router],
  );

  const enqueue = useCallback(
    (files: File[], options?: UploadOptions) => {
      const created = files.map<QueueItem>((file) => ({
        id: newClientId(),
        fileName: file.name,
        file,
        options,
        phase: "queued",
        uploadedBytes: 0,
        totalBytes: file.size,
        error: null,
        asset: null,
        videoId: options?.videoId ?? null,
      }));

      setItems((current) => [...current, ...created]);
      for (const item of created) run(item.id, item.file, options);
    },
    [run],
  );

  const cancel = useCallback((id: string) => {
    handles.current.get(id)?.cancel();
    handles.current.delete(id);
  }, []);

  const retry = useCallback(
    (id: string) => {
      setItems((current) =>
        current.map((item) =>
          item.id === id
            ? { ...item, phase: "queued", uploadedBytes: 0, error: null, asset: null }
            : item,
        ),
      );
      const item = items.find((entry) => entry.id === id);
      if (item) run(id, item.file, item.options);
    },
    [items, run],
  );

  const dismiss = useCallback(
    (id: string) => {
      cancel(id);
      setItems((current) => current.filter((item) => item.id !== id));
    },
    [cancel],
  );

  const clearFinished = useCallback(() => {
    setItems((current) =>
      current.filter((item) => item.phase !== "done" && item.phase !== "cancelled"),
    );
  }, []);

  return { items, enqueue, cancel, retry, dismiss, clearFinished };
}

const PHASE_LABEL: Record<UploadProgress["phase"], string> = {
  queued: "Đang chờ",
  preparing: "Đang chuẩn bị",
  uploading: "Đang tải lên",
  finalizing: "Đang xử lý",
  done: "Xong",
  error: "Thất bại",
  cancelled: "Đã huỷ",
};

interface UploadQueuePanelProps {
  items: QueueItem[];
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
  onDismiss: (id: string) => void;
  onClearFinished: () => void;
}

/** Fixed panel in the lower-right corner, as in the reference layout. */
export function UploadQueuePanel({
  items,
  onCancel,
  onRetry,
  onDismiss,
  onClearFinished,
}: UploadQueuePanelProps) {
  const [collapsed, setCollapsed] = useState(false);

  if (items.length === 0) return null;

  const active = items.filter((item) =>
    ["queued", "preparing", "uploading", "finalizing"].includes(item.phase),
  ).length;

  return (
    <aside
      aria-label="Hàng chờ tải lên"
      className="fixed right-4 bottom-4 z-40 w-[340px] overflow-hidden rounded-xl border border-border bg-panel shadow-lg"
    >
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <h2 className="text-sm font-medium">
          {active > 0 ? `Đang tải lên ${active} tệp` : "Tải lên"}
        </h2>
        <div className="flex items-center gap-1">
          {active === 0 ? (
            <Button variant="ghost" size="sm" onClick={onClearFinished} className="h-6 text-xs">
              Dọn
            </Button>
          ) : null}
          <button
            type="button"
            onClick={() => setCollapsed((value) => !value)}
            aria-label={collapsed ? "Mở rộng hàng chờ tải lên" : "Thu gọn hàng chờ tải lên"}
            aria-expanded={!collapsed}
            className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <ChevronDown
              className={cn("size-4 transition-transform duration-150", collapsed && "rotate-180")}
              aria-hidden
            />
          </button>
        </div>
      </div>

      {!collapsed ? (
        <ul className="max-h-72 overflow-y-auto">
          {items.map((item) => {
            const percent =
              item.totalBytes > 0
                ? Math.min(100, Math.round((item.uploadedBytes / item.totalBytes) * 100))
                : 0;
            const isActive = ["queued", "preparing", "uploading", "finalizing"].includes(
              item.phase,
            );

            return (
              <li key={item.id} className="border-b border-border px-3 py-2.5 last:border-b-0">
                <div className="flex items-start gap-2">
                  <span className="mt-0.5 shrink-0">
                    {item.phase === "done" ? (
                      <CheckCircle2 className="size-4 text-success" aria-hidden />
                    ) : item.phase === "error" ? (
                      <TriangleAlert className="size-4 text-destructive" aria-hidden />
                    ) : item.phase === "cancelled" ? (
                      <X className="size-4 text-muted-foreground" aria-hidden />
                    ) : (
                      <Loader2 className="size-4 animate-spin text-primary" aria-hidden />
                    )}
                  </span>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium">{item.fileName}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {PHASE_LABEL[item.phase]}
                      {item.phase === "uploading"
                        ? ` · ${formatBytes(item.uploadedBytes)}/${formatBytes(item.totalBytes)}`
                        : ""}
                    </p>
                    {item.error ? (
                      <p className="mt-0.5 text-[11px] text-destructive">{item.error}</p>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5">
                    {item.phase === "error" || item.phase === "cancelled" ? (
                      <button
                        type="button"
                        onClick={() => onRetry(item.id)}
                        aria-label={`Tải lại ${item.fileName}`}
                        className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        <RotateCw className="size-3.5" aria-hidden />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => (isActive ? onCancel(item.id) : onDismiss(item.id))}
                      aria-label={
                        isActive ? `Huỷ tải lên ${item.fileName}` : `Bỏ qua ${item.fileName}`
                      }
                      className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      <X className="size-3.5" aria-hidden />
                    </button>
                  </div>
                </div>

                {isActive ? (
                  <Progress
                    value={item.phase === "finalizing" ? 100 : percent}
                    className="mt-2 h-1"
                    aria-label={`Tiến độ tải lên ${item.fileName}`}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </aside>
  );
}
