import { FemidaError } from "../../contracts/index.js";

export type FetchFn = typeof fetch;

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
    const retryable = res.status >= 500 || res.status === 429 || res.status === 408;
    throw new FemidaError("provider_unavailable", `${provider}: HTTP ${res.status}: ${text.slice(0, 300)}`, retryable);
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
