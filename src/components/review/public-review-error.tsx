import { Link2Off, Clock, FileQuestion } from "lucide-react";
import { ERROR_CODES, type ErrorCode } from "@/lib/errors";
import { APP_NAME } from "@/lib/constants";

const COPY: Partial<
  Record<ErrorCode, { icon: typeof Link2Off; title: string; description: string }>
> = {
  [ERROR_CODES.SHARE_LINK_REVOKED]: {
    icon: Link2Off,
    title: "This link has been revoked",
    description:
      "The person who shared this video turned the link off. Ask them for a new one if you still need access.",
  },
  [ERROR_CODES.SHARE_LINK_EXPIRED]: {
    icon: Clock,
    title: "This link has expired",
    description: "Share links can be set to expire. Ask the sender for a fresh link.",
  },
  [ERROR_CODES.ASSET_NOT_FOUND]: {
    icon: FileQuestion,
    title: "This video is no longer available",
    description: "The video behind this link was deleted.",
  },
};

const FALLBACK = {
  icon: FileQuestion,
  title: "This link is not valid",
  description: "Check that you copied the whole link, or ask the sender to share it again.",
};

/** Public-facing failure states. Never reveals whether a token merely mistyped. */
export function PublicReviewError({ code }: { code: ErrorCode }) {
  const { icon: Icon, title, description } = COPY[code] ?? FALLBACK;

  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-4 px-6 text-center">
      <div className="bg-panel flex size-14 items-center justify-center rounded-xl">
        <Icon className="text-muted-foreground size-6" aria-hidden />
      </div>
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="text-muted-foreground max-w-md text-sm">{description}</p>
      <p className="text-muted-foreground text-xs">{APP_NAME}</p>
    </main>
  );
}
