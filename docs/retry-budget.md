# Technical retry budget (model calls)

Single budget per model stage (Primary or Reviewer): **at most 3 HTTP calls** (1 + 2 technical retries), owned by `src/llm/call.ts`.
When it is exhausted the error is rethrown with `retryable=false`, so the run runner does not retry the stage again. Before the fix the provider-level (3) and
stage-level (3) retry loops multiplied to up to 9 calls per failed stage (observed in `docs/live-two-provider-run*/calls.json`).
A run therefore makes at most 3 calls for Primary + 3 for Reviewer (+ none for substantive disagreement: the single review is unchanged).

- 5xx / 408 / network / timeout: retried with backoff 1 s, 2 s (or the provider's recommended delay).
- 429: retried only if the provider recommends a delay ≤ 60 s (`Retry-After` header or Google `RetryInfo.retryDelay`); the wait equals that delay. A 429 without a
  short recommended delay means exhausted quota: **no retry**, one request only.
- Diagnostics kept in the error message (and so in the run record): HTTP status, provider status/reason, quota metric / quota id / limit / quota dimensions, recommended
  retry delay, and a capped (160 chars) provider message. Request headers, API keys and authorization data are never stored.
- Verified by `test/llm/retry-budget.test.ts` against a stubbed transport that counts real requests (503 ×∞ → 3 requests; exhausted 429 → 1; hinted 429 → waits the hint; Retry-After 120 s → 1).
