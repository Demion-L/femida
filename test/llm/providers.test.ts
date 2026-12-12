import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { FemidaError } from "../../src/contracts/index.js";
import { createProviderRegistry } from "../../src/llm/providers/registry.js";

interface Seen { method: string; url: string; headers: IncomingMessage["headers"]; body: any }
let server: Server | undefined;
async function mock(handler: (seen: Seen) => { status?: number; body?: unknown; delayMs?: number }) {
  const seen: Seen[] = [];
  server = createServer((req, res) => {
    let data = "";
    req.on("data", (c) => (data += c)).on("end", () => {
      const s: Seen = { method: req.method!, url: req.url!, headers: req.headers, body: data ? JSON.parse(data) : undefined };
      seen.push(s);
      const r = handler(s);
      setTimeout(() => { res.statusCode = r.status ?? 200; res.setHeader("content-type", "application/json"); res.end(typeof r.body === "string" ? r.body : JSON.stringify(r.body ?? {})); }, r.delayMs ?? 0);
    });
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
}
afterEach(async () => { if (server) { server.closeAllConnections(); await new Promise((r) => server!.close(r)); server = undefined; } });

const args = { model: "m", system: "SYS", user: "USR", timeoutMs: 2000 };

describe("anthropic provider", () => {
  it("sends the Messages API shape and maps the response", async () => {
    const m = await mock(() => ({ body: { model: "claude-sonnet-4-5-20250929", content: [{ type: "text", text: "{\"a\":" }, { type: "text", text: "1}" }], usage: { input_tokens: 3, output_tokens: 4 } } }));
    const p = createProviderRegistry({ ANTHROPIC_API_KEY: "k1", ANTHROPIC_BASE_URL: m.url }).get("anthropic");
    const r = await p.complete(args);
    expect(r).toMatchObject({ text: '{"a":1}', reportedModel: "claude-sonnet-4-5-20250929", usage: { inputTokens: 3, outputTokens: 4 } });
    const s = m.seen[0]!;
    expect(s.url).toBe("/v1/messages");
    expect(s.headers["x-api-key"]).toBe("k1");
    expect(s.headers["anthropic-version"]).toBeTruthy();
    expect(s.body).toMatchObject({ model: "m", system: "SYS", messages: [{ role: "user", content: "USR" }] });
    expect(s.body.max_tokens).toBeGreaterThan(0);
  });
  it("missing key => provider_auth_missing without any request", async () => {
    const m = await mock(() => ({}));
    const p = createProviderRegistry({ ANTHROPIC_BASE_URL: m.url }).get("anthropic");
    await expect(p.complete(args)).rejects.toMatchObject({ code: "provider_auth_missing" });
    expect(m.seen).toHaveLength(0);
  });
  it("identity uses the alias table", async () => {
    const p = createProviderRegistry({}).get("anthropic");
    expect(await p.identify("claude-sonnet-4-5-20250929")).toMatchObject({ canonicalId: "claude-sonnet-4-5", identityBasis: "alias_table" });
  });
});

describe("openai provider", () => {
  it("sends chat completions with bearer auth and json mode", async () => {
    const m = await mock(() => ({ body: { model: "gpt-4o-2024-08-06", choices: [{ message: { content: "{}" } }], usage: { prompt_tokens: 1, completion_tokens: 2 } } }));
    const p = createProviderRegistry({ OPENAI_API_KEY: "sk", OPENAI_BASE_URL: m.url + "/v1" }).get("openai");
    const r = await p.complete({ ...args, jsonSchema: { type: "object" } });
    expect(r).toMatchObject({ text: "{}", reportedModel: "gpt-4o-2024-08-06", usage: { inputTokens: 1, outputTokens: 2 } });
    expect(m.seen[0]!.url).toBe("/v1/chat/completions");
    expect(m.seen[0]!.headers.authorization).toBe("Bearer sk");
    expect(m.seen[0]!.body).toMatchObject({ model: "m", messages: [{ role: "system", content: "SYS" }, { role: "user", content: "USR" }], response_format: { type: "json_object" } });
  });
  it("missing key", async () => {
    await expect(createProviderRegistry({}).get("openai").complete(args)).rejects.toMatchObject({ code: "provider_auth_missing" });
  });
});

describe("ollama provider", () => {
  it("uses /api/chat with format json", async () => {
    const m = await mock(() => ({ body: { model: "q:7b", message: { role: "assistant", content: "{}" }, prompt_eval_count: 5, eval_count: 6 } }));
    const p = createProviderRegistry({ OLLAMA_HOST: m.url }).get("ollama");
    const r = await p.complete(args);
    expect(r).toMatchObject({ text: "{}", reportedModel: "q:7b", usage: { inputTokens: 5, outputTokens: 6 } });
    expect(m.seen[0]!.url).toBe("/api/chat");
    expect(m.seen[0]!.body).toMatchObject({ model: "m", stream: false, format: "json" });
  });
  it("identity from digest: two tags of one digest are the same model", async () => {
    const m = await mock((s) => s.url === "/api/show" ? { body: { details: {} } } : { body: { models: [{ name: "a:latest", digest: "D1" }, { name: "a:stable", digest: "D1" }, { name: "b:1", digest: "D2" }] } });
    const p = createProviderRegistry({ OLLAMA_HOST: m.url }).get("ollama");
    const [a, b, c] = await Promise.all([p.identify("a"), p.identify("a:stable"), p.identify("b:1")]);
    expect(a).toMatchObject({ identityBasis: "digest", canonicalId: "digest:d1" });
    expect(b.canonicalId).toBe(a.canonicalId);
    expect(c.canonicalId).not.toBe(a.canonicalId);
  });
  it("unknown model / unreachable => declared_only, honestly", async () => {
    const p = createProviderRegistry({ OLLAMA_HOST: "http://127.0.0.1:1" }).get("ollama");
    expect((await p.identify("zzz")).identityBasis).toBe("declared_only");
  });
});

describe("error mapping", () => {
  const reg = (url: string) => createProviderRegistry({ OPENAI_API_KEY: "k", OPENAI_BASE_URL: url }).get("openai");
  it("5xx and 429 are retryable provider_unavailable", async () => {
    for (const status of [500, 503, 429]) {
      const m = await mock(() => ({ status, body: { error: "x" } }));
      const e = await reg(m.url).complete(args).catch((x) => x);
      expect(e).toBeInstanceOf(FemidaError);
      expect(e).toMatchObject({ code: "provider_unavailable", retryable: true });
      await new Promise((r) => server!.close(r)); server = undefined;
    }
  });
  it("401 => provider_auth_missing, 400 => non-retryable", async () => {
    const m = await mock((s) => ({ status: s.body.model === "bad" ? 400 : 401 }));
    expect(await reg(m.url).complete(args).catch((x) => x)).toMatchObject({ code: "provider_auth_missing", retryable: false });
    expect(await reg(m.url).complete({ ...args, model: "bad" }).catch((x) => x)).toMatchObject({ code: "provider_unavailable", retryable: false });
  });
  it("timeouts and connection failures are retryable; malformed JSON too", async () => {
    const m = await mock(() => ({ delayMs: 500 }));
    expect(await reg(m.url).complete({ ...args, timeoutMs: 50 }).catch((x) => x)).toMatchObject({ code: "provider_unavailable", retryable: true });
    expect(await reg("http://127.0.0.1:1").complete(args).catch((x) => x)).toMatchObject({ code: "provider_unavailable", retryable: true });
    await new Promise((r) => server!.close(r)); server = undefined;
    const m2 = await mock(() => ({ body: "<html>" }));
    expect(await reg(m2.url).complete(args).catch((x) => x)).toMatchObject({ code: "provider_unavailable", retryable: true });
  });
  it("caller abort is not retryable; unknown provider rejected", async () => {
    const m = await mock(() => ({ delayMs: 500 }));
    const ac = new AbortController(); setTimeout(() => ac.abort(), 30);
    expect(await reg(m.url).complete({ ...args, signal: ac.signal }).catch((x) => x)).toMatchObject({ retryable: false });
    expect(() => createProviderRegistry({}).get("nope")).toThrowError(/unknown provider/);
  });
});
