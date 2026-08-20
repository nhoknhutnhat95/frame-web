import "server-only";
import { notFound, redirect } from "next/navigation";
import { AppError } from "@/lib/errors";

/**
 * Runs a page's permission check and turns its failure into the right screen.
 *
 * The permission layer is shared with the route handlers, so it answers in HTTP
 * statuses — right for JSON, wrong for a page, where every one of them lands in
 * the error boundary and renders "Something went wrong", complete with a
 * suggestion to check MongoDB. Nothing is wrong with MongoDB in any of these
 * cases.
 *
 * - **404** is `not-found.tsx`, which already says "does not exist, or you do
 *   not have access to it".
 * - **400** is the same screen. A page's parameters come from the URL, so an id
 *   that cannot be parsed is a page that does not exist; the reader cannot tell
 *   the difference and does not care.
 * - **401** is the sign-in page, carrying where they were headed. The app
 *   layout also redirects when signed out, but a page and its layout render
 *   together — relying on the layout to win that race leaves the deep links
 *   outside it, `/videos/[videoId]` among them, showing an error instead.
 *
 * A 403 is deliberately left alone: "you exist here, but not for this" is a
 * real answer, not a missing page. So is anything else, which belongs in the
 * error boundary with its digest intact.
 */
export async function guardPage<T>(
  load: () => Promise<T>,
  options: { returnTo?: string } = {},
): Promise<T> {
  try {
    return await load();
  } catch (error) {
    // Both helpers signal by throwing, so they must be called outside the try
    // or they would be caught here and re-raised as genuine failures.
    if (!(error instanceof AppError)) throw error;

    if (error.status === 404 || error.status === 400) notFound();
    if (error.status === 401) {
      redirect(
        options.returnTo ? `/sign-in?next=${encodeURIComponent(options.returnTo)}` : "/sign-in",
      );
    }

    throw error;
  }
}
