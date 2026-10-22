import { forbidden, rateLimited } from "@/lib/errors";
import { createGuestCommentSchema, listCommentsQuerySchema } from "@/schemas/comment";
import { shareTokenSchema } from "@/schemas/share-link";
import { createComment, listComments } from "@/server/comments/comment-service";
import { announceComment } from "@/server/comments/comment-notifications";
import { resolvePublicReviewAccess } from "@/server/share/share-service";
import { handleRouteError, jsonCreated, jsonOk, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Guest comments on a public share link.
 *
 * Guests always read and write `visibility: "public"`, so team-only notes never
 * leak through a share link, and a guest can never see them.
 */

/**
 * Simple in-memory rate limit, keyed by share link plus client address.
 *
 * Adequate for the single-instance deployment this MVP targets; a multi-replica
 * deployment would need a shared store.
 */
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 10;
const attempts = new Map<string, { count: number; resetAt: number }>();

function clientKey(request: Request, token: string): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const address = forwarded || request.headers.get("x-real-ip") || "unknown";
  // The token itself is never stored: only a short prefix, enough to separate
  // links without being usable.
  return `${token.slice(0, 8)}:${address}`;
}

function checkRateLimit(key: string): void {
  const now = Date.now();
  const entry = attempts.get(key);

  if (!entry || entry.resetAt <= now) {
    attempts.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return;
  }
  if (entry.count >= RATE_LIMIT_MAX) {
    throw rateLimited("Bình luận quá nhanh. Chờ một lát rồi thử lại.");
  }
  entry.count += 1;
}

export async function GET(request: Request, ctx: RouteContext<"/api/review/[token]/comments">) {
  try {
    const { token } = await ctx.params;
    const url = new URL(request.url);
    const query = listCommentsQuerySchema.parse({
      sort: url.searchParams.get("sort") ?? undefined,
      status: url.searchParams.get("status") ?? undefined,
    });

    const { asset } = await resolvePublicReviewAccess(shareTokenSchema.parse(token));

    const comments = await listComments({
      assetId: asset._id,
      // Guests are anonymous, so no comment is ever theirs to edit.
      viewer: { userId: null, canModerate: false, canComment: false },
      sort: query.sort,
      status: query.status,
      publicOnly: true,
    });

    return jsonOk({ items: comments });
  } catch (error) {
    return handleRouteError(error, { action: "review.comment.list" });
  }
}

export async function POST(request: Request, ctx: RouteContext<"/api/review/[token]/comments">) {
  try {
    const { token: rawToken } = await ctx.params;
    const token = shareTokenSchema.parse(rawToken);

    checkRateLimit(clientKey(request, token));

    const input = createGuestCommentSchema.parse(await readJsonBody(request));
    const { asset, permission } = await resolvePublicReviewAccess(token);

    if (permission !== "comment") {
      throw forbidden("Link này chỉ để xem");
    }

    const comment = await createComment({
      asset,
      author: { type: "guest", name: input.guestName },
      body: input.body,
      timeMs: input.timeMs,
      // A guest comment is public by definition.
      audience: "public",
      annotation: input.annotation ?? null,
      textAnchor: input.textAnchor ?? null,
      viewer: { userId: null, canModerate: false, canComment: false },
    });

    // The team hears of it like any other comment (D149).
    await announceComment(asset._id, {
      id: comment.id,
      body: comment.body,
      audience: "public",
      author: { guestName: input.guestName },
    });

    return jsonCreated(comment);
  } catch (error) {
    return handleRouteError(error, { action: "review.comment.create" });
  }
}
