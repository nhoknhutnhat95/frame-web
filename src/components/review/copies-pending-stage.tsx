"use client";

import { Loader2, TriangleAlert } from "lucide-react";
import { renditionProgress } from "@/lib/rendition-progress";
import type { AssetDto } from "@/types/dto";

/**
 * What the master is, in the words the stage uses for it: the container when
 * that is the reason it is copied, the codec otherwise.
 */
function describeMaster(asset: AssetDto): string {
  if (asset.extension === "mov") return "Tệp QuickTime (.mov) này";
  if (asset.extension === "webm") return "Tệp WebM này";
  return asset.videoCodec ? `Tệp ${asset.videoCodec.toUpperCase()} này` : "Tệp này";
}

/**
 * The stage while a master that not every player plays waits for its copy.
 *
 * Anything that is not H.264 in an MP4 — HEVC, AV1, VP9, a WebM, a QuickTime
 * file — is kept exactly as it arrived and never streamed; what plays is the
 * H.264 the worker makes from it (D138). Until that exists there is no source
 * to hand a video element, and mounting one anyway produces the browser's own
 * failure — which reads as a broken file, on an upload that is fine.
 *
 * So this says what is actually happening, and says something different when
 * it has stopped happening: a queue nobody is working, or an encode that
 * failed, are not a wait and must not spin like one. It promises no speed: a
 * long 1080p60 AV1 master takes a fifth of its own length on a desktop CPU,
 * and longer on a small server.
 */
export function CopiesPendingStage({ asset }: { asset: AssetDto }) {
  const progress = renditionProgress(asset);
  const failed = asset.renditionStatus === "error";
  const why = `${describeMaster(asset)} không phát được trên mọi trình duyệt và điện thoại.`;

  return (
    <div
      className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-stage/95 px-6 text-center"
      data-testid="copies-pending-stage"
      data-state={failed ? "failed" : progress}
    >
      {failed ? (
        <TriangleAlert className="size-7 text-destructive" aria-hidden />
      ) : (
        <Loader2 className="size-7 animate-spin text-muted-foreground" aria-hidden />
      )}
      <p className="text-base font-medium">
        {failed ? "Không dựng được bản phát được" : "Đang dựng bản phát được"}
      </p>
      <p className="max-w-md text-sm text-muted-foreground">
        {failed
          ? "Tệp gốc được giữ lại nhưng không chuyển sang H.264 được. Hãy xuất lại thành MP4 (H.264) rồi tải lên làm phiên bản mới."
          : progress === "stalled"
            ? `${why} Bản H.264 vẫn đang chờ tới lượt dựng. Nếu chờ quá lâu, có thể worker không chạy — quản trị viên xem được ở trang Admin.`
            : `${why} Bản H.264 đang được dựng và sẽ tự hiện ở đây khi xong. Video càng dài càng phải chờ lâu.`}
      </p>
    </div>
  );
}
