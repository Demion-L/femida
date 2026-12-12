import { FemidaError } from "../../contracts/index.js";

export type FetchFn = typeof fetch;

/** Longest provider-recommended wait FEMIDA will honour for a retry; a longer hint means "quota exhausted: do not retry now". */
export const MAX_RETRY_WAIT_MS = 60_000;

/** Provider error carrying a provider-recommended retry delay (ms), when the provider gave one. */
export class ProviderHttpError extends FemidaError {
  constructor(message: string, retryable: boolean, public status: number, public retryAfterMs?: number) {
    super("provider_unavailable", message, retryable);
    this.name = "ProviderHttpError";
  }
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** "27s" / "27.5s" (google.rpc.RetryInfo) or Retry-After seconds -> ms. */
function parseDelayMs(v: unknown): number | undefined {
  if (typeof v === "number") return v >= 0 ? Math.round(v * 1000) : undefined;
  if (typeof v !== "string") return undefined;
  const m = v.trim().match(/^(\d+(?:\.\d+)?)s?$/);
  return m ? Math.round(Number(m[1]) * 1000) : undefined;
}

/**
 * Safe diagnostics from an error response: status, reason, quota metric/id/limit and recommended retry delay when the provider sent them
 * (Google RPC error details, Retry-After header). Never includes request headers or credentials; free text is capped.
 */
export function describeHttpFailure(status: number, text: string, retryAfterHeader: string | null): { summary: string; retryAfterMs?: number } {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { /* not JSON */ }
  const err = isRecord(parsed) && isRecord(parsed.error) ? parsed.error : undefined;
  const bits: string[] = [`HTTP ${status}`];
  let retryAfterMs = parseDelayMs(retryAfterHeader ?? undefined);
  if (err) {
    if (typeof err.status === "string") bits.push(err.status);
    for (const d of Array.isArray(err.details) ? err.details : []) {
      if (!isRecord(d)) continue;
      if (typeof d.retryDelay === "string") retryAfterMs = parseDelayMs(d.retryDelay) ?? retryAfterMs;
      if (typeof d.reason === "string") bits.push(`reason=${d.reason}`);
      for (const v of Array.isArray(d.violations) ? d.violations : []) {
        if (!isRecord(v)) continue;
        const q = [typeof v.quotaMetric === "string" && `quotaMetric=${v.quotaMetric}`, typeof v.quotaId === "string" && `quotaId=${v.quotaId}`,
          v.quotaDimensions && isRecord(v.quotaDimensions) && `dims=${JSON.stringify(v.quotaDimensions).slice(0, 120)}`, num(v.quotaValue) !== undefined && `limit=${num(v.quotaValue)}`].filter(Boolean);
        if (q.length) bits.push(`violation(${q.join(" ")})`);
      }
    }
    if (typeof err.message === "string") bits.push(`message=${JSON.stringify(err.message.replace(/\s+/g, " ").slice(0, 160))}`);
  } else if (text) bits.push(`body=${JSON.stringify(text.replace(/\s+/g, " ").slice(0, 160))}`);
  if (retryAfterMs !== undefined) bits.push(`retryAfter=${Math.round(retryAfterMs / 1000)}s`);
  return { summary: bits.join("; "), retryAfterMs };
}

export interface HttpOpts {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs: number;
  signal?: AbortSignal;
}

/** JSON request with FEMIDA error mapping. Network/timeout/5xx/429 => retryable provider_unavailable. */
export async function httpJson(fetchFn: FetchFn, provider: string, url: string, o: HttpOpts): Promise<unknown> {
  const timeout = AbortSignal.timeout(o.timeoutMs);
  const signal = o.signal ? AbortSignal.any([timeout, o.signal]) : timeout;
  let res: Response;
  let text: string;
  try {
    res = await fetchFn(url, {
      method: o.method ?? "POST",
      headers: { "content-type": "application/json", ...o.headers },
      body: o.body === undefined ? undefined : JSON.stringify(o.body),
      signal,
    });
    text = await res.text();
  } catch (e) {
    if (o.signal?.aborted) throw new FemidaError("provider_unavailable", `${provider}: request aborted by caller`, false);
    if (timeout.aborted) throw new FemidaError("provider_unavailable", `${provider}: timed out after ${o.timeoutMs}ms`, true);
    throw new FemidaError("provider_unavailable", `${provider}: network error: ${(e as Error).message}`, true);
  }
  if (res.status === 401 || res.status === 403) {
    throw new FemidaError("provider_auth_missing", `${provider}: credentials rejected (HTTP ${res.status})`, false);
  }
  if (!res.ok) {
    const d = describeHttpFailure(res.status, text, res.headers.get("retry-after"));
    // 429 is retryable only when the provider recommends a short wait; otherwise the quota is exhausted and immediate retries are pointless.
    const retryable = res.status === 429 ? d.retryAfterMs !== undefined && d.retryAfterMs <= MAX_RETRY_WAIT_MS
      : res.status >= 500 || res.status === 408;
    throw new ProviderHttpError(`${provider}: ${d.summary}`, retryable, res.status, d.retryAfterMs);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new FemidaError("provider_unavailable", `${provider}: response is not JSON: ${text.slice(0, 200)}`, true);
  }
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
