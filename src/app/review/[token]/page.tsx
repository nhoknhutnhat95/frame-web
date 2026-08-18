import type { Metadata } from "next";
import { Clapperboard } from "lucide-react";
import { PublicReviewScreen } from "@/components/review/public-review-screen";
import { PublicReviewError } from "@/components/review/public-review-error";
import { APP_NAME } from "@/lib/constants";
import { AppError, ERROR_CODES, type ErrorCode } from "@/lib/errors";
import { env } from "@/lib/env";
import { serializeAsset } from "@/server/db/serialize";
import { listComments } from "@/server/comments/comment-service";
import { resolvePublicReviewAccess } from "@/server/share/share-service";
import { shareTokenSchema } from "@/schemas/share-link";
import type { AssetDto, CommentDto } from "@/types/dto";
import type { SharePermission } from "@/schemas/share-link";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Shared review",
  // A share link should never be indexed, and the token must not leak through
  // a referrer when the guest follows a link away from the page.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

type Resolution =
  | {
      ok: true;
      asset: AssetDto;
      projectName: string;
      comments: CommentDto[];
      permission: SharePermission;
    }
  | { ok: false; code: ErrorCode };

/** Data resolution is separated from rendering so no JSX is built in a try. */
async function resolve(rawToken: string): Promise<Resolution> {
  const parsed = shareTokenSchema.safeParse(rawToken);
  if (!parsed.success) return { ok: false, code: ERROR_CODES.SHARE_LINK_NOT_FOUND };

  try {
    const { asset, project, permission } = await resolvePublicReviewAccess(parsed.data);
    const comments = await listComments({
      assetId: asset._id,
      viewer: { userId: null, role: permission === "comment" ? "commenter" : "viewer" },
      publicOnly: true,
    });
    return {
      ok: true,
      asset: serializeAsset(asset),
      projectName: project.name,
      comments,
      permission,
    };
  } catch (error) {
    return {
      ok: false,
      code: error instanceof AppError ? error.code : ERROR_CODES.SHARE_LINK_NOT_FOUND,
    };
  }
}

export default async function PublicReviewPage({ params }: PageProps<"/review/[token]">) {
  const { token } = await params;
  const result = await resolve(token);

  if (!result.ok) return <PublicReviewError code={result.code} />;

  return (
    <div className="flex h-svh flex-col">
      <header className="border-border flex h-12 shrink-0 items-center gap-2.5 border-b px-4">
        <span className="bg-primary flex size-7 items-center justify-center rounded-md">
          <Clapperboard className="text-primary-foreground size-4" aria-hidden />
        </span>
        <span className="text-sm font-semibold">{APP_NAME}</span>
        <span className="text-muted-foreground">/</span>
        <span className="text-muted-foreground truncate text-sm">{result.projectName}</span>
        <span className="text-muted-foreground">/</span>
        <span className="truncate text-sm font-medium">{result.asset.displayName}</span>
      </header>

      <PublicReviewScreen
        asset={result.asset}
        comments={result.comments}
        token={token}
        permission={result.permission}
        pollIntervalMs={env().COMMENT_POLL_INTERVAL_MS}
      />
    </div>
  );
}
