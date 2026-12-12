import { FemidaError } from "../contracts/index.js";
import type { LlmDeps, LlmProvider } from "./types.js";

export const MAX_EXTRA_ATTEMPTS = 2;

/** Thrown by `parse` callbacks for output that is unparseable / schema-invalid (=> bounded retry). */
export class OutputInvalid extends Error {}

export interface CallOutcome<T> { value: T; text: string; attempts: number; reportedModel?: string }

/**
 * One technical call with bounded retries (<= 2 extra attempts) ONLY for OutputInvalid and retryable provider errors.
 * Substantive disagreement is never retried. After exhaustion: model_output_invalid, or the last retryable provider error.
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
        continue;
      }
      throw e;
    }
  }
  if (lastWasProvider && lastProviderError) throw lastProviderError;
  throw new FemidaError("model_output_invalid", `model output invalid after ${1 + extra} attempts: ${lastInvalid ?? "unknown"}`, false);
}
