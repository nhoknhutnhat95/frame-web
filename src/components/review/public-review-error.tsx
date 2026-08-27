import { Link2Off, Clock, FileQuestion } from "lucide-react";
import { ERROR_CODES, type ErrorCode } from "@/lib/errors";
import { APP_NAME } from "@/lib/constants";

const COPY: Partial<
  Record<ErrorCode, { icon: typeof Link2Off; title: string; description: string }>
> = {
  [ERROR_CODES.SHARE_LINK_REVOKED]: {
    icon: Link2Off,
    title: "Link này đã bị thu hồi",
    description: "Người chia sẻ đã tắt link này. Hỏi họ xin link mới nếu bạn vẫn cần xem.",
  },
  [ERROR_CODES.SHARE_LINK_EXPIRED]: {
    icon: Clock,
    title: "Link này đã hết hạn",
    description: "Link chia sẻ có thể được đặt hạn. Hỏi người gửi xin một link mới.",
  },
  [ERROR_CODES.ASSET_NOT_FOUND]: {
    icon: FileQuestion,
    title: "Nội dung này không còn nữa",
    description: "Tệp phía sau link này đã bị xoá.",
  },
};

const FALLBACK = {
  icon: FileQuestion,
  title: "Link này không hợp lệ",
  description: "Kiểm tra xem bạn đã chép đủ cả link chưa, hoặc nhờ người gửi chia sẻ lại.",
};

/** Public-facing failure states. Never reveals whether a token merely mistyped. */
export function PublicReviewError({ code }: { code: ErrorCode }) {
  const { icon: Icon, title, description } = COPY[code] ?? FALLBACK;

  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-4 px-6 text-center">
      <div className="flex size-14 items-center justify-center rounded-xl bg-panel">
        <Icon className="size-6 text-muted-foreground" aria-hidden />
      </div>
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="max-w-md text-sm text-muted-foreground">{description}</p>
      <p className="text-xs text-muted-foreground">{APP_NAME}</p>
    </main>
  );
}
