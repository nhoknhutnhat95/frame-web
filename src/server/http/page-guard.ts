import "server-only";
import { notFound } from "next/navigation";
import { AppError } from "@/lib/errors";

/**
 * Runs a page's permission check, sending a 404 to the not-found page.
 *
 * The permission layer is shared with the route handlers, so it signals "gone,
 * or not yours" by throwing an `AppError` with status 404 — right for JSON, but
 * on a page it lands in the error boundary instead, which renders "Something
 * went wrong" and suggests checking MongoDB. Nothing is wrong with MongoDB; the
 * person simply has no access. `not-found.tsx` already says exactly that.
 *
 * Only 404 is translated. A 403 is a different answer — you exist here, but not
 * for this — and anything else is a genuine failure that belongs in the error
 * boundary with its digest intact.
 */
export async function guardPage<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (error) {
    // notFound() throws its own control-flow signal, so it must be raised
    // outside the try or it would be caught and rethrown as a real error.
    if (error instanceof AppError && error.status === 404) notFound();
    throw error;
  }
}
