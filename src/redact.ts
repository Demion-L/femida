/** Secret hygiene: no configured secret may leave through errors, events or reports. */
import { FemidaError } from "./contracts/index.js";
import type { CompleteArgs, CompleteResult, LlmProvider } from "./llm/types.js";

const MIN_SECRET_LEN = 6;
const KEY_PATTERNS: RegExp[] = [/sk-[A-Za-z0-9_-]{16,}/g, /Bearer\s+[A-Za-z0-9._~+/=-]{16,}/gi];

export function secretValues(env: Record<string, string | undefined>): string[] {
  return Object.entries(env).filter(([k, v]) => v && v.length >= MIN_SECRET_LEN && /(KEY|TOKEN|SECRET|PASSWORD)/i.test(k)).map(([, v]) => v as string);
}

export function redact(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) out = out.split(s).join("[REDACTED]");
  for (const re of KEY_PATTERNS) out = out.replace(re, "[REDACTED]");
  return out;
}

/** Wraps a provider: thrown errors and response text are scrubbed before they reach the store. */
export function redactingProvider(p: LlmProvider, secrets: string[]): LlmProvider {
  return {
    id: p.id,
    identify: (m: string) => p.identify(m),
    async complete(a: CompleteArgs): Promise<CompleteResult> {
      try {
        const r = await p.complete(a);
        return { ...r, text: redact(r.text, secrets) };
      } catch (e) {
        if (e instanceof FemidaError) throw new FemidaError(e.code, redact(e.message, secrets), e.retryable);
        throw new Error(redact(String((e as Error)?.message ?? e), secrets));
      }
    },
  };
}
