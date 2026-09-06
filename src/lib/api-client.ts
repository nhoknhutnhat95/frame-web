import type { ApiErrorBody, ErrorCode } from "@/lib/errors";

/**
 * Thin fetch wrapper for Client Components.
 *
 * Server Components call repositories directly; this exists only for browser
 * mutations and polling.
 */

export class ApiClientError extends Error {
  readonly code: ErrorCode | "NETWORK_ERROR";
  readonly status: number;
  readonly details: unknown;

  constructor(
    code: ErrorCode | "NETWORK_ERROR",
    message: string,
    status: number,
    details: unknown = null,
  ) {
    super(message);
    this.name = "ApiClientError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

function isApiErrorBody(value: unknown): value is ApiErrorBody {
  return (
    typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof (value as ApiErrorBody).error?.code === "string"
  );
}

export interface ApiRequestOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
}

export async function apiFetch<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const { body, headers, ...rest } = options;

  let response: Response;
  try {
    response = await fetch(path, {
      ...rest,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    throw new ApiClientError(
      "NETWORK_ERROR",
      error instanceof DOMException && error.name === "AbortError"
        ? "Yêu cầu đã bị huỷ"
        : "Không kết nối được tới máy chủ. Kiểm tra lại đường truyền.",
      0,
    );
  }

  if (response.status === 204) return undefined as T;

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    if (isApiErrorBody(payload)) {
      throw new ApiClientError(
        payload.error.code,
        payload.error.message,
        response.status,
        payload.error.details,
      );
    }
    // A refusal with no body of its own: a proxy timing out, or a route that
    // fell over before it could say why. The person still gets a sentence.
    throw new ApiClientError("INTERNAL_ERROR", "Có lỗi xảy ra. Hãy thử lại.", response.status);
  }

  return payload as T;
}

/** Human-readable message for a caught error, safe to render in the UI. */
export function messageFor(error: unknown, fallback = "Có lỗi xảy ra. Hãy thử lại."): string {
  if (error instanceof ApiClientError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
