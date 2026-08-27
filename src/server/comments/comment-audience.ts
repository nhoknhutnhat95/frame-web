import "server-only";
import { forbidden } from "@/lib/errors";
import type { CommentAudience } from "@/server/db/collections";
import type { Capability } from "@/server/permissions/role-definitions";

/**
 * Which comment audiences a viewer may read and write.
 *
 * The single source of truth for both the review page and the comments API.
 * Keeping it in one place is the point: the first version of this had the page
 * filtering correctly while the API did not, and since the player polls the
 * API, a client reviewer saw internal notes appear within seconds.
 */

export interface AudienceContext {
  capabilities: Set<Capability>;
  isClientReviewerOnly: boolean;
}

/** Audiences this viewer is allowed to receive. Never widened by a query param. */
export function readableAudiences(context: AudienceContext): CommentAudience[] {
  // A client-only member sees their own side of the conversation and anything
  // published publicly — never internal notes.
  if (context.isClientReviewerOnly) return ["client", "public"];
  return ["internal", "client", "public"];
}

/**
 * Resolves the audience a new comment is stored with.
 *
 * A client-only member always writes `client`, whatever the request body says,
 * so a crafted payload cannot inject a comment into the internal thread.
 */
export function resolveWriteAudience(
  context: AudienceContext,
  requested: CommentAudience | undefined,
): CommentAudience {
  if (context.isClientReviewerOnly) return "client";

  const audience = requested ?? "internal";

  if (audience === "client") {
    // An internal user writing to the client thread needs the client capability
    // (workspace admins have it; a plain creator does not).
    if (!context.capabilities.has("comment.client")) {
      throw forbidden("Bạn không gửi được vào cuộc trao đổi với khách");
    }
    return "client";
  }

  if (!context.capabilities.has("comment.internal")) {
    throw forbidden("Bạn không bình luận được vào nội dung này");
  }
  return audience;
}

/** True when this comment counts as the client responding to a review request. */
export function isClientResponse(context: AudienceContext, audience: CommentAudience): boolean {
  // Only an assigned client reviewer commenting in the client thread stops the
  // auto-approval clock. An internal note, a public guest comment, or a comment
  // on a different version does not.
  return context.isClientReviewerOnly && audience === "client";
}
