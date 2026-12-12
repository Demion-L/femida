import { ZodError } from "zod";
import { FemidaError, type ErrorCodeSchema } from "../contracts/index.js";
import type { z } from "zod";

export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const STATUS_BY_CODE: Record<ErrorCode, number> = {
  package_invalid: 400,
  environment_unavailable: 503,
  verifier_failed: 500,
  provider_unavailable: 502,
  provider_auth_missing: 503,
  model_output_invalid: 502,
  reviewer_not_independent: 409,
  review_already_done: 409,
  cleanup_failed: 500,
  rate_limited: 429,
  idempotency_conflict: 409,
  internal: 500,
};

export interface Problem { path: string; message: string }

export interface ErrorBody {
  error: { code: string; message: string; retryable: boolean; problems?: Problem[] };
}

export function zodProblems(err: ZodError): Problem[] {
  return err.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message }));
}

/** Maps any thrown value to an HTTP status + technical error body. Never echoes package contents. */
export function mapError(err: unknown): { status: number; body: ErrorBody } {
  if (err instanceof FemidaError) {
    return {
      status: STATUS_BY_CODE[err.code] ?? 500,
      body: { error: { code: err.code, message: err.message, retryable: err.retryable } },
    };
  }
  if (err instanceof ZodError) {
    return {
      status: 400,
      body: { error: { code: "package_invalid", message: "validation failed", retryable: false, problems: zodProblems(err) } },
    };
  }
  const e = err as { statusCode?: number; code?: string } | null;
  if (e && typeof e.statusCode === "number" && e.statusCode >= 400 && e.statusCode < 500) {
    const code = e.code === "FST_ERR_CTP_BODY_TOO_LARGE" ? "payload_too_large" : "bad_request";
    return { status: e.statusCode, body: { error: { code, message: code === "payload_too_large" ? "request body too large" : "malformed request", retryable: false } } };
  }
  return { status: 500, body: { error: { code: "internal", message: "internal error", retryable: false } } };
}
