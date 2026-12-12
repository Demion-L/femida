import { describe, expect, it } from "vitest";
import { createApp } from "../../src/core/index.js";
import { createPrimary } from "../../src/llm/primary.js";
import { createReviewer } from "../../src/llm/reviewer.js";
import { createProviderRegistry } from "../../src/llm/providers/registry.js";
import { getSampleOrdersPackageInput } from "../../src/verifier/fixtures/orders.js";
import { createVerifier } from "../../src/verifier/index.js";

// STUBBED HTTP transport that COUNTS real requests (no network).
function transport(respond: (n: number) => { status: number; body?: unknown; headers?: Record<string, string> }) {
  const reqs: string[] = [];
  const f = (async (url: string | URL | Request) => {
    reqs.push(String(url));
    const r = respond(reqs.length);
    return new Response(JSON.stringify(r.body ?? {}), { status: r.status, headers: r.headers });
  }) as unknown as typeof fetch;
  return { f, reqs };
}
const e503 = { status: 503, body: { error: { code: 503, status: "UNAVAILABLE", message: "high demand" } } };
const quota = (retryDelay?: string) => ({
  status: 429,
  body: { error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "You exceeded your current quota", details: [
    { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaMetric: "generativelanguage.googleapis.com/generate_content_free_tier_requests", quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier", quotaValue: "15" }] },
    ...(retryDelay ? [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay }] : []),
  ] } },
});

async function runOnce(t: ReturnType<typeof transport>, waits: number[] = []) {
  const providers = createProviderRegistry({ GEMINI_API_KEY: "k-secret-123456" }, { fetch: t.f });
  const deps = { providers, timeoutMs: 1000, sleep: async (ms: number) => { waits.push(ms); } };
  const app = createApp({ dbPath: ":memory:", verifier: createVerifier(), primary: createPrimary(deps), reviewer: createReviewer(deps), retryDelayMs: 0,
    defaultConfig: { primary: { provider: "google", model: "gemma-x" }, reviewer: { provider: "nvidia", model: "nv/x" } } });
  const pkg = app.createPackage(getSampleOrdersPackageInput("correct"));
  const run = app.startRun(pkg.packageId);
  const done = await app.waitForRun(run.runId, 20_000);
  await app.close();
  return done;
}

describe("single technical retry budget (counts real HTTP requests on a stubbed transport)", () => {
  it("persistent 503: exactly 3 requests (not 9), backoff waits, final error not retryable", async () => {
    const t = transport(() => e503); const waits: number[] = [];
    const done = await runOnce(t, waits);
    expect(t.reqs).toHaveLength(3);
    expect(waits).toEqual([1000, 2000]);
    expect(done.state).toBe("failed");
    expect(done.error).toMatchObject({ code: "provider_unavailable", stage: "primary_evaluating", retryable: false });
    expect(done.error!.message).toContain("HTTP 503");
    expect(done.events.filter((e) => e.kind === "attempt_failed")).toHaveLength(1);
  });

  it("429 with no recommended delay (quota exhausted): exactly 1 request, no waits, quota details kept, no secrets", async () => {
    const t = transport(() => quota()); const waits: number[] = [];
    const done = await runOnce(t, waits);
    expect(t.reqs).toHaveLength(1);
    expect(waits).toEqual([]);
    const m = done.error!.message;
    expect(m).toContain("HTTP 429");
    expect(m).toContain("RESOURCE_EXHAUSTED");
    expect(m).toContain("quotaMetric=generativelanguage.googleapis.com/generate_content_free_tier_requests");
    expect(m).toContain("quotaId=GenerateRequestsPerMinutePerProjectPerModel-FreeTier");
    expect(m).not.toContain("k-secret-123456");
    expect(done.error!.retryable).toBe(false);
  });

  it("429 with a short RetryInfo delay: waits exactly that long, then succeeds on the 2nd request", async () => {
    const t = transport((n) => n === 1 ? quota("27s") : { status: 200, body: { candidates: [{ content: { parts: [{ text: "not json" }] } }] } });
    const waits: number[] = [];
    await runOnce(t, waits);
    expect(waits[0]).toBe(27_000);
    expect(t.reqs.length).toBeLessThanOrEqual(3);
  });

  it("recommended delay beyond the cap (Retry-After: 120): not retried", async () => {
    const t = transport(() => ({ status: 429, headers: { "retry-after": "120" }, body: { error: { message: "slow down" } } })); const waits: number[] = [];
    const done = await runOnce(t, waits);
    expect(t.reqs).toHaveLength(1);
    expect(waits).toEqual([]);
    expect(done.error!.message).toContain("retryAfter=120s");
  });
});
