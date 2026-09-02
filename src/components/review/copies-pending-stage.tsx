"use client";

import { Loader2, TriangleAlert } from "lucide-react";
import { renditionProgress } from "@/lib/rendition-progress";
import type { AssetDto } from "@/types/dto";

/**
 * The stage while a master no browser plays waits for its copies.
 *
 * An HEVC upload is kept exactly as it arrived and never streamed; what plays is
 * the H.264 the worker makes from it. Until that exists there is no source to
 * hand a video element, and mounting one anyway produces the browser's own
 * failure — which reads as a broken file, on an upload that is fine.
 *
 * So this says what is actually happening, and says something different when
 * it has stopped happening: a queue nobody is working, or an encode that
 * failed, are not a wait and must not spin like one.
 */
export function CopiesPendingStage({ asset }: { asset: AssetDto }) {
  const progress = renditionProgress(asset);
  const failed = asset.renditionStatus === "error";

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
            ? `Tệp này là ${asset.videoCodec?.toUpperCase() ?? "một định dạng"} trình duyệt không phát trực tiếp. Bản H.264 đã chờ dựng lâu hơn bình thường — có thể worker không chạy. Quản trị viên xem được ở trang Admin.`
            : `Tệp này là ${asset.videoCodec?.toUpperCase() ?? "một định dạng"} trình duyệt không phát trực tiếp. Bản H.264 đang được dựng và sẽ tự hiện ở đây khi xong, mất chừng một phút cho mỗi hai mươi phút video.`}
      </p>
    </div>
  );
}
