import { FemidaError } from "../../contracts/index.js";
import { declaredIdentity } from "../identity.js";
import type { CompleteArgs, CompleteResult, LlmProvider } from "../types.js";
import { httpJson, isRecord, type FetchFn } from "./http.js";

export interface OpenAiOptions { apiKey?: string; baseUrl?: string; fetch?: FetchFn; id?: string; keyEnvName?: string }

/** OpenAI chat-completions provider; any OpenAI-compatible endpoint works via baseUrl (default https://api.openai.com/v1). */
export function createOpenAiProvider(o: OpenAiOptions): LlmProvider {
  const base = (o.baseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "");
  const f = o.fetch ?? fetch;
  const id = o.id ?? "openai";
  return {
    id,
    async complete(a: CompleteArgs): Promise<CompleteResult> {
      if (!o.apiKey) throw new FemidaError("provider_auth_missing", `${o.keyEnvName ?? "OPENAI_API_KEY"} is not set`, false);
      const body: Record<string, unknown> = {
        model: a.model, temperature: 0,
        messages: [{ role: "system", content: a.system }, { role: "user", content: a.user }],
      };
      if (a.jsonSchema) body.response_format = { type: "json_object" };
      const json = await httpJson(f, id, `${base}/chat/completions`, {
        headers: { authorization: `Bearer ${o.apiKey}` }, body, timeoutMs: a.timeoutMs, signal: a.signal,
      });
      const choice = isRecord(json) && Array.isArray(json.choices) ? json.choices[0] : undefined;
      const content = isRecord(choice) && isRecord(choice.message) ? choice.message.content : undefined;
      if (typeof content !== "string") throw new FemidaError("provider_unavailable", `${id}: unexpected response shape`, true);
      const u = isRecord(json) && isRecord(json.usage) ? json.usage : {};
      return {
        text: content,
        reportedModel: isRecord(json) && typeof json.model === "string" ? json.model : undefined,
        usage: { inputTokens: typeof u.prompt_tokens === "number" ? u.prompt_tokens : undefined, outputTokens: typeof u.completion_tokens === "number" ? u.completion_tokens : undefined },
      };
    },
    async identify(model) { return declaredIdentity(id, model); },
  };
}
