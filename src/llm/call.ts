import { FemidaError } from "../contracts/index.js";
import type { LlmDeps, LlmProvider } from "./types.js";
import { MAX_RETRY_WAIT_MS, ProviderHttpError } from "./providers/http.js";

export const MAX_EXTRA_ATTEMPTS = 2;
/** Backoff before a technical retry when the provider gave no recommendation (ms * attempt number). */
export const BACKOFF_MS = 1000;
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Thrown by `parse` callbacks for output that is unparseable / schema-invalid (=> bounded retry). */
export class OutputInvalid extends Error {}

export interface CallOutcome<T> { value: T; text: string; attempts: number; reportedModel?: string }

/**
 * One technical call with bounded retries (<= 2 extra attempts = at most 3 HTTP calls) ONLY for OutputInvalid and retryable provider errors.
 * THIS is the single retry budget for a model stage: when it is exhausted the error is rethrown with retryable=false so that the run
 * runner does not multiply it with a second retry loop. A provider-recommended delay (Retry-After / RetryInfo, <= 60 s) is honoured;
 * an exhausted quota (429 without a short recommended delay) is not retried at all.
 * Substantive disagreement is never retried. After exhaustion: model_output_invalid, or the last provider error (non-retryable).
 */
export async function callWithRetries<T>(o: {
  provider: LlmProvider; model: string; system: string; user: string; jsonSchema?: Record<string, unknown>;
  deps: LlmDeps; parse: (text: string) => T;
}): Promise<CallOutcome<T>> {
  const extra = Math.max(0, Math.min(o.deps.maxExtraAttempts ?? MAX_EXTRA_ATTEMPTS, MAX_EXTRA_ATTEMPTS));
  let lastInvalid: string | null = null;
  let lastProviderError: FemidaError | null = null;
  let lastWasProvider = false;
  for (let attempt = 1; attempt <= 1 + extra; attempt++) {
    const user = lastInvalid
      ? `${o.user}\n\nFEMIDA NOTE: your previous answer was rejected as technically invalid (${lastInvalid}). Answer again with ONLY the JSON object in the required format.`
      : o.user;
    try {
      const r = await o.provider.complete({ model: o.model, system: o.system, user, jsonSchema: o.jsonSchema, signal: o.deps.signal, timeoutMs: o.deps.timeoutMs ?? 120_000 });
      try {
        return { value: o.parse(r.text), text: r.text, attempts: attempt, reportedModel: r.reportedModel };
      } catch (e) {
        if (!(e instanceof OutputInvalid)) throw e;
        lastInvalid = e.message.slice(0, 300);
        lastWasProvider = false;
      }
    } catch (e) {
      if (e instanceof FemidaError && e.code === "provider_unavailable" && e.retryable) {
        lastProviderError = e;
        lastWasProvider = true;
        if (attempt > extra) break;
        const hinted = e instanceof ProviderHttpError ? e.retryAfterMs : undefined;
        const wait = Math.min(hinted ?? BACKOFF_MS * attempt, MAX_RETRY_WAIT_MS);
        await (o.deps.sleep ?? defaultSleep)(wait);
        continue;
      }
      throw e;
    }
  }
  if (lastWasProvider && lastProviderError) throw new FemidaError(lastProviderError.code, `${lastProviderError.message} [technical retry budget exhausted]`, false);
  throw new FemidaError("model_output_invalid", `model output invalid after ${1 + extra} attempts: ${lastInvalid ?? "unknown"}`, false);
}
