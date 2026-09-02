/** Stable machine-readable error codes shared by API routes and the UI. */
export const ERROR_CODES = {
  BAD_REQUEST: "BAD_REQUEST",
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  VALIDATION_FAILED: "VALIDATION_FAILED",
  CONFLICT: "CONFLICT",
  PAYLOAD_TOO_LARGE: "PAYLOAD_TOO_LARGE",
  RANGE_NOT_SATISFIABLE: "RANGE_NOT_SATISFIABLE",
  RATE_LIMITED: "RATE_LIMITED",
  INTERNAL_ERROR: "INTERNAL_ERROR",

  WORKSPACE_NOT_FOUND: "WORKSPACE_NOT_FOUND",
  PROJECT_NOT_FOUND: "PROJECT_NOT_FOUND",
  ASSET_NOT_FOUND: "ASSET_NOT_FOUND",
  COMMENT_NOT_FOUND: "COMMENT_NOT_FOUND",
  FOLDER_NOT_FOUND: "FOLDER_NOT_FOUND",
  SHARE_LINK_NOT_FOUND: "SHARE_LINK_NOT_FOUND",
  SHARE_LINK_EXPIRED: "SHARE_LINK_EXPIRED",
  SHARE_LINK_REVOKED: "SHARE_LINK_REVOKED",

  UPLOAD_SESSION_NOT_FOUND: "UPLOAD_SESSION_NOT_FOUND",
  UPLOAD_SESSION_EXPIRED: "UPLOAD_SESSION_EXPIRED",
  UPLOAD_SESSION_STATE: "UPLOAD_SESSION_STATE",
  UPLOAD_INCOMPLETE: "UPLOAD_INCOMPLETE",
  CHUNK_SIZE_MISMATCH: "CHUNK_SIZE_MISMATCH",
  FILE_TOO_LARGE: "FILE_TOO_LARGE",
  UNSUPPORTED_MIME: "UNSUPPORTED_MIME",
  UNSUPPORTED_CODEC: "UNSUPPORTED_CODEC",
  MEDIA_PROBE_FAILED: "MEDIA_PROBE_FAILED",
  ASSET_NOT_READY: "ASSET_NOT_READY",
  RENDITIONS_PENDING: "RENDITIONS_PENDING",
  STORAGE_FILE_MISSING: "STORAGE_FILE_MISSING",
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details: unknown;
  };
}

/** Thrown by the service layer; route handlers convert it into an ApiErrorBody. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: unknown;

  constructor(code: ErrorCode, message: string, status: number, details: unknown = null) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.details = details;
  }

  toBody(): ApiErrorBody {
    return { error: { code: this.code, message: this.message, details: this.details ?? null } };
  }
}

export const badRequest = (message = "Yêu cầu sai định dạng", details?: unknown) =>
  new AppError(ERROR_CODES.BAD_REQUEST, message, 400, details);

export const unauthorized = (message = "Cần đăng nhập") =>
  new AppError(ERROR_CODES.UNAUTHORIZED, message, 401);

export const forbidden = (message = "Bạn không có quyền với tài nguyên này") =>
  new AppError(ERROR_CODES.FORBIDDEN, message, 403);

export const notFound = (code: ErrorCode = ERROR_CODES.NOT_FOUND, message = "Không tìm thấy") =>
  new AppError(code, message, 404);

export const conflict = (code: ErrorCode, message: string, details?: unknown) =>
  new AppError(code, message, 409, details);

export const validationFailed = (message = "Dữ liệu không hợp lệ", details?: unknown) =>
  new AppError(ERROR_CODES.VALIDATION_FAILED, message, 422, details);

export const payloadTooLarge = (message = "Dữ liệu gửi lên quá lớn", details?: unknown) =>
  new AppError(ERROR_CODES.PAYLOAD_TOO_LARGE, message, 413, details);

export const rateLimited = (message = "Quá nhiều yêu cầu") =>
  new AppError(ERROR_CODES.RATE_LIMITED, message, 429);

export const internalError = (message = "Đã có lỗi xảy ra") =>
  new AppError(ERROR_CODES.INTERNAL_ERROR, message, 500);
