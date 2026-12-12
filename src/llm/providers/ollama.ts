import { FemidaError, type ModelIdentity } from "../../contracts/index.js";
import { declaredIdentity, digestIdentity } from "../identity.js";
import type { CompleteArgs, CompleteResult, LlmProvider } from "../types.js";
import { httpJson, isRecord, type FetchFn } from "./http.js";

export interface OllamaOptions { host?: string; fetch?: FetchFn; numCtx?: number }

function withTag(model: string): string { return model.includes(":") ? model : `${model}:latest`; }

export function createOllamaProvider(o: OllamaOptions): LlmProvider {
  let base = (o.host ?? "http://localhost:11434").replace(/\/+$/, "");
  if (!/^https?:\/\//.test(base)) base = `http://${base}`;
  const f = o.fetch ?? fetch;
  return {
    id: "ollama",
    async complete(a: CompleteArgs): Promise<CompleteResult> {
      const json = await httpJson(f, "ollama", `${base}/api/chat`, {
        body: {
          model: a.model, stream: false, format: a.jsonSchema ?? "json", options: { temperature: 0, num_ctx: o.numCtx ?? 8192 },
          messages: [{ role: "system", content: a.system }, { role: "user", content: a.user }],
        },
        timeoutMs: a.timeoutMs, signal: a.signal,
      });
      const content = isRecord(json) && isRecord(json.message) ? json.message.content : undefined;
      if (typeof content !== "string") throw new FemidaError("provider_unavailable", "ollama: unexpected response shape", true);
      return {
        text: content,
        reportedModel: isRecord(json) && typeof json.model === "string" ? json.model : undefined,
        usage: {
          inputTokens: isRecord(json) && typeof json.prompt_eval_count === "number" ? json.prompt_eval_count : undefined,
          outputTokens: isRecord(json) && typeof json.eval_count === "number" ? json.eval_count : undefined,
        },
      };
    },
    /** Digest from /api/show if present, else from /api/tags; two tags of one digest are the same model. */
    async identify(model): Promise<ModelIdentity> {
      const tag = withTag(model);
      const fallback = declaredIdentity("ollama", tag);
      try {
        const show = await httpJson(f, "ollama", `${base}/api/show`, { body: { model: tag }, timeoutMs: 10_000 });
        if (isRecord(show) && typeof show.digest === "string" && show.digest) return digestIdentity("ollama", model, show.digest);
        const tags = await httpJson(f, "ollama", `${base}/api/tags`, { method: "GET", timeoutMs: 10_000 });
        const list = isRecord(tags) && Array.isArray(tags.models) ? tags.models : [];
        for (const m of list) {
          if (isRecord(m) && (m.name === tag || m.model === tag) && typeof m.digest === "string" && m.digest) return digestIdentity("ollama", model, m.digest);
        }
      } catch { /* unreachable / unknown model: stay honest, declared_only */ }
      return fallback;
    },
  };
}
