import { ZodError } from "zod";
import { AppError, ERROR_CODES, type ApiErrorBody } from "@/lib/errors";
import { logger } from "@/lib/logger";

/**
 * Uniform JSON responses for route handlers.
 *
 * Private data must never land in a shared cache, so every response here is
 * explicitly `no-store`.
 */

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

export function jsonOk<T>(data: T, init?: ResponseInit): Response {
  return Response.json(data, {
    ...init,
    headers: { ...NO_STORE, ...(init?.headers ?? {}) },
  });
}

export function jsonCreated<T>(data: T): Response {
  return jsonOk(data, { status: 201 });
}

export function noContent(): Response {
  return new Response(null, { status: 204, headers: NO_STORE });
}

function bodyFor(error: AppError): ApiErrorBody {
  return error.toBody();
}

/**
 * Converts anything thrown by the service layer into a safe response.
 * Unexpected errors are logged server-side and reported as a bare 500 -- no
 * stack traces or driver messages reach the client.
 */
export function handleRouteError(
  error: unknown,
  context: { action: string; userId?: string },
): Response {
  if (error instanceof AppError) {
    if (error.status >= 500) {
      logger.error({ ...context, resultCode: error.code, message: error.message });
    } else {
      logger.info({ ...context, resultCode: error.code });
    }
    return Response.json(bodyFor(error), { status: error.status, headers: NO_STORE });
  }

  if (error instanceof ZodError) {
    logger.info({ ...context, resultCode: ERROR_CODES.VALIDATION_FAILED });
    return Response.json(
      {
        error: {
          code: ERROR_CODES.VALIDATION_FAILED,
          message: "Dữ liệu không hợp lệ",
          details: error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
      } satisfies ApiErrorBody,
      { status: 422, headers: NO_STORE },
    );
  }

  logger.error({
    ...context,
    resultCode: ERROR_CODES.INTERNAL_ERROR,
    message: error instanceof Error ? error.message : "unknown error",
  });
  return Response.json(
    {
      error: {
        code: ERROR_CODES.INTERNAL_ERROR,
        message: "Có lỗi xảy ra. Hãy thử lại.",
        details: null,
      },
    } satisfies ApiErrorBody,
    { status: 500, headers: NO_STORE },
  );
}

/** Parses a JSON body, converting malformed input into a 400 rather than a 500. */
export async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new AppError(ERROR_CODES.BAD_REQUEST, "Nội dung gửi lên không phải JSON hợp lệ", 400);
  }
}
