export const ERROR_CODES = [
  "VALIDATION_ERROR",
  "FILE_TOO_LARGE",
  "EMPTY_FILE",
  "BATCH_LIMIT_EXCEEDED",
  "UNSUPPORTED_FORMAT",
  "MEDIA_NOT_ALLOWED",
  "MAGIC_BYTE_MISMATCH",
  "ENCRYPTED_FILE",
  "CORRUPT_FILE",
  "BOMB_DETECTED",
  "PAGE_LIMIT_EXCEEDED",
  "CONVERSION_NOT_ALLOWED",
  "OCR_REQUIRED",
  "RATE_LIMITED",
  "CONCURRENCY_LIMIT",
  "UPLOAD_INCOMPLETE",
  "FILE_EXPIRED",
  "NOT_FOUND",
  "ENGINE_TIMEOUT",
  "ENGINE_FAILED",
  "INTERNAL_ERROR",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export class CommaMdError extends Error {
  public readonly code: ErrorCode;
  public readonly statusCode: number;
  public readonly details?: Record<string, unknown>;

  constructor(
    code: ErrorCode,
    message: string,
    statusCode = 400,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "CommaMdError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export function isCommaMdError(err: unknown): err is CommaMdError {
  return err instanceof CommaMdError;
}
