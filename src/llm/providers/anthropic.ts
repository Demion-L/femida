import { FemidaError } from "../../contracts/index.js";
import { declaredIdentity } from "../identity.js";
import type { CompleteArgs, CompleteResult, LlmProvider } from "../types.js";
import { httpJson, isRecord, type FetchFn } from "./http.js";

export interface AnthropicOptions { apiKey?: string; baseUrl?: string; fetch?: FetchFn; maxTokens?: number }

export function createAnthropicProvider(o: AnthropicOptions): LlmProvider {
  const base = (o.baseUrl ?? "https://api.anthropic.com").replace(/\/+$/, "");
  const f = o.fetch ?? fetch;
  return {
    id: "anthropic",
    async complete(a: CompleteArgs): Promise<CompleteResult> {
      if (!o.apiKey) throw new FemidaError("provider_auth_missing", "ANTHROPIC_API_KEY is not set", false);
      const system = a.jsonSchema
        ? `${a.system}\n\nRespond with a single JSON object conforming to this JSON schema:\n${JSON.stringify(a.jsonSchema)}`
        : a.system;
      const json = await httpJson(f, "anthropic", `${base}/v1/messages`, {
        headers: { "x-api-key": o.apiKey, "anthropic-version": "2023-06-01" },
        body: { model: a.model, max_tokens: o.maxTokens ?? 4096, temperature: 0, system, messages: [{ role: "user", content: a.user }] },
        timeoutMs: a.timeoutMs, signal: a.signal,
      });
      if (!isRecord(json) || !Array.isArray(json.content)) throw new FemidaError("provider_unavailable", "anthropic: unexpected response shape", true);
      const text = json.content.map((b) => (isRecord(b) && b.type === "text" && typeof b.text === "string" ? b.text : "")).join("");
      const u = isRecord(json.usage) ? json.usage : {};
      return {
        text,
        reportedModel: typeof json.model === "string" ? json.model : undefined,
        usage: { inputTokens: typeof u.input_tokens === "number" ? u.input_tokens : undefined, outputTokens: typeof u.output_tokens === "number" ? u.output_tokens : undefined },
      };
    },
    async identify(model) { return declaredIdentity("anthropic", model); },
  };
}
