import { FemidaError } from "../../contracts/index.js";
import { declaredIdentity } from "../identity.js";
import type { CompleteArgs, CompleteResult, LlmProvider } from "../types.js";
import { httpJson, isRecord, type FetchFn } from "./http.js";

export interface GoogleOptions { apiKey?: string; baseUrl?: string; fetch?: FetchFn; maxOutputTokens?: number }

/**
 * Google Gemini API provider (native generateContent, https://generativelanguage.googleapis.com/v1beta).
 * The key is sent in the x-goog-api-key header (never in the URL). Gemma-family models are called conservatively:
 * no systemInstruction and no JSON response mode (not assumed to be supported); the system text is prepended to the user turn
 * and FEMIDA's own parser/validator extracts and validates the JSON. OpenAI-compatibility of Gemma is NOT assumed.
 */
export function createGoogleProvider(o: GoogleOptions): LlmProvider {
  const base = (o.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
  const f = o.fetch ?? fetch;
  return {
    id: "google",
    async complete(a: CompleteArgs): Promise<CompleteResult> {
      if (!o.apiKey) throw new FemidaError("provider_auth_missing", "GEMINI_API_KEY / GOOGLE_API_KEY is not set", false);
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(a.model)) throw new FemidaError("provider_unavailable", "google: invalid model id", false);
      const gemma = /^gemma/i.test(a.model);
      const system = a.jsonSchema ? `${a.system}\n\nRespond with a single JSON object conforming to this JSON schema:\n${JSON.stringify(a.jsonSchema)}` : a.system;
      const generationConfig: Record<string, unknown> = { temperature: 0, maxOutputTokens: o.maxOutputTokens ?? 8192 };
      const body: Record<string, unknown> = { generationConfig };
      if (gemma) {
        body.contents = [{ role: "user", parts: [{ text: `${system}\n\n${a.user}` }] }];
      } else {
        body.systemInstruction = { parts: [{ text: system }] };
        body.contents = [{ role: "user", parts: [{ text: a.user }] }];
        if (a.jsonSchema) generationConfig.responseMimeType = "application/json";
      }
      const json = await httpJson(f, "google", `${base}/models/${a.model}:generateContent`, {
        headers: { "x-goog-api-key": o.apiKey }, body, timeoutMs: a.timeoutMs, signal: a.signal,
      });
      if (!isRecord(json)) throw new FemidaError("provider_unavailable", "google: unexpected response shape", true);
      const cand = Array.isArray(json.candidates) ? json.candidates[0] : undefined;
      const parts = isRecord(cand) && isRecord(cand.content) && Array.isArray(cand.content.parts) ? cand.content.parts : undefined;
      if (!parts) {
        const block = isRecord(json.promptFeedback) && typeof json.promptFeedback.blockReason === "string" ? ` (blocked: ${json.promptFeedback.blockReason})` : "";
        throw new FemidaError("provider_unavailable", `google: response has no candidate content${block}`, false);
      }
      // thought parts are the model's reasoning, not the answer
      const text = parts.map((p) => (isRecord(p) && p.thought !== true && typeof p.text === "string" ? p.text : "")).join("");
      const u = isRecord(json.usageMetadata) ? json.usageMetadata : {};
      return {
        text,
        reportedModel: typeof json.modelVersion === "string" ? json.modelVersion : undefined,
        usage: {
          inputTokens: typeof u.promptTokenCount === "number" ? u.promptTokenCount : undefined,
          outputTokens: typeof u.candidatesTokenCount === "number" ? u.candidatesTokenCount + (typeof u.thoughtsTokenCount === "number" ? u.thoughtsTokenCount : 0) : undefined,
        },
      };
    },
    async identify(model) { return declaredIdentity("google", model.replace(/^models\//, "")); },
  };
}
