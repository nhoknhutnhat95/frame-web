import { badRequest } from "@/lib/errors";
import { chunkIndexSchema } from "@/schemas/upload";
import { requireSession } from "@/server/auth/session";
import { loadSession, receiveChunk } from "@/server/upload/upload-service";
import { handleRouteError, jsonOk } from "@/server/http/respond";

// The Node runtime is required: the body is streamed straight to disk rather
// than buffered, which the edge runtime cannot do.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * PUT a single chunk as `application/octet-stream`.
 *
 * Idempotent: re-uploading a chunk the server already holds at the same size
 * succeeds without rewriting it, which is what makes retries safe.
 */
export async function PUT(
  request: Request,
  ctx: RouteContext<"/api/uploads/[uploadId]/chunks/[chunkIndex]">,
) {
  try {
    const { uploadId, chunkIndex } = await ctx.params;
    const index = chunkIndexSchema.parse(chunkIndex);

    const user = await requireSession();
    const session = await loadSession(uploadId, user.id);

    if (!request.body) throw badRequest("Thiếu nội dung của mảnh dữ liệu");

    const contentLength = request.headers.get("content-length");
    const declaredBytes = contentLength === null ? null : Number(contentLength);
    if (declaredBytes !== null && !Number.isInteger(declaredBytes)) {
      throw badRequest("Content-Length phải là số nguyên");
    }

    const status = await receiveChunk({
      session,
      index,
      body: request.body,
      declaredBytes,
    });

    return jsonOk(status);
  } catch (error) {
    return handleRouteError(error, { action: "upload.chunk" });
  }
}
