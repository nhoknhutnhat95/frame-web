"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  formatAbsoluteDate,
  formatBytes,
  formatDuration,
  formatResolution,
  shortHash,
} from "@/lib/format";
import { formatFps } from "@/lib/timecode";
import type { AssetDto } from "@/types/dto";
import { capabilitiesOf, mediaKindOf } from "@/lib/media-kind";

const STATUS_LABEL: Record<AssetDto["status"], string> = {
  uploading: "Đang tải lên",
  assembling: "Đang ghép",
  processing: "Đang xử lý",
  ready: "Sẵn sàng",
  error: "Lỗi",
  deleted: "Đã xoá",
};

interface FieldsPanelProps {
  asset: AssetDto;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border px-3 py-2.5 last:border-b-0">
      <dt className="shrink-0 text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right text-xs break-words">{children}</dd>
    </div>
  );
}

/** Real metadata from ffprobe and storage -- nothing here is placeholder text. */
export function FieldsPanel({ asset }: FieldsPanelProps) {
  const [copied, setCopied] = useState(false);

  const capabilities = capabilitiesOf(mediaKindOf(asset));
  // Frame rate and a video codec belong to something with both a picture and a
  // length. Sound has one, a photograph the other, and neither has frames.
  const isMoving = capabilities.hasPicture && capabilities.hasTimeline;

  async function copyHash() {
    if (!asset.sha256) return;
    try {
      await navigator.clipboard.writeText(asset.sha256);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard access can be denied; the full value is visible in the popover.
    }
  }

  return (
    <div className="min-h-0 flex-1 scrollbar-thin overflow-y-auto">
      <dl>
        <Field label="Tên tệp">{asset.originalName}</Field>
        <Field label="Loại tệp">{asset.mimeType}</Field>
        <Field label="Dung lượng">{formatBytes(asset.byteSize)}</Field>
        {/* Only what this kind of file actually has. A photograph reported a
            frame rate of nothing and a sound reported a video codec of
            "Unknown", which reads as a missing value rather than as a question
            that does not apply. */}
        {capabilities.hasTimeline ? (
          <Field label="Thời lượng">{formatDuration(asset.durationMs)}</Field>
        ) : null}
        {capabilities.hasPicture ? (
          <Field label="Độ phân giải">{formatResolution(asset.width, asset.height)}</Field>
        ) : null}
        {isMoving ? (
          <Field label="Tốc độ khung hình">
            {formatFps(asset.fps)}
            {asset.fps ? " fps" : ""}
            {asset.isVariableFrameRate ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="ml-1 cursor-help text-warning">(thay đổi)</span>
                </TooltipTrigger>
                <TooltipContent className="max-w-56">
                  Tốc độ khung hình thay đổi trong chính nội dung này, nên số khung và timecode chỉ
                  là xấp xỉ.
                </TooltipContent>
              </Tooltip>
            ) : null}
          </Field>
        ) : null}
        {isMoving ? <Field label="Codec hình">{asset.videoCodec ?? "Không rõ"}</Field> : null}
        {capabilities.hasTimeline ? (
          <Field label="Codec tiếng">
            {asset.hasAudio === false ? "Không có tiếng" : (asset.audioCodec ?? "Không rõ")}
          </Field>
        ) : null}
        <Field label="Người tải lên">{asset.uploadedByName ?? "Không rõ"}</Field>
        <Field label="Tải lên lúc">{formatAbsoluteDate(asset.createdAt)}</Field>
        <Field label="Trạng thái">
          {STATUS_LABEL[asset.status]}
          {asset.status === "error" && asset.errorCode ? (
            <span className="block text-destructive">{asset.errorCode}</span>
          ) : null}
        </Field>
        <Field label="SHA-256">
          {asset.sha256 ? (
            <Popover>
              <PopoverTrigger className="rounded font-mono hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                {shortHash(asset.sha256)}
              </PopoverTrigger>
              <PopoverContent align="end" className="w-80">
                <p className="mb-2 text-xs font-medium">Checksum đầy đủ</p>
                <p className="font-mono text-[11px] break-all text-muted-foreground">
                  {asset.sha256}
                </p>
                <button
                  type="button"
                  onClick={copyHash}
                  className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {copied ? (
                    <Check className="size-3.5 text-success" aria-hidden />
                  ) : (
                    <Copy className="size-3.5" aria-hidden />
                  )}
                  {copied ? "Đã chép" : "Chép"}
                </button>
              </PopoverContent>
            </Popover>
          ) : (
            "Chưa tính"
          )}
        </Field>
      </dl>
    </div>
  );
}
