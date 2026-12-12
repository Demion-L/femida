import { FemidaError } from "../../contracts/index.js";
import type { LlmProvider, ProviderRegistry } from "../types.js";
import { createAnthropicProvider } from "./anthropic.js";
import { createGoogleProvider } from "./google.js";
import { createOllamaProvider } from "./ollama.js";
import { createOpenAiProvider } from "./openai.js";
import type { FetchFn } from "./http.js";

export interface RegistryOptions { fetch?: FetchFn; extra?: LlmProvider[] }

/**
 * Env: ANTHROPIC_API_KEY, ANTHROPIC_BASE_URL, OPENAI_API_KEY, OPENAI_BASE_URL, NVIDIA_API_KEY, NVIDIA_BASE_URL, GEMINI_API_KEY (or GOOGLE_API_KEY), GOOGLE_BASE_URL, OLLAMA_HOST.
 * Env is read once at creation. A missing key surfaces as provider_auth_missing at call time.
 */
export function createProviderRegistry(env: Record<string, string | undefined> = process.env, opts: RegistryOptions = {}): ProviderRegistry {
  const map = new Map<string, LlmProvider>();
  const add = (p: LlmProvider) => map.set(p.id, p);
  add(createAnthropicProvider({ apiKey: env.ANTHROPIC_API_KEY || undefined, baseUrl: env.ANTHROPIC_BASE_URL || undefined, fetch: opts.fetch }));
  add(createOpenAiProvider({ apiKey: env.OPENAI_API_KEY || undefined, baseUrl: env.OPENAI_BASE_URL || undefined, fetch: opts.fetch }));
  // NVIDIA Build: OpenAI-compatible protocol, but a distinct provider id/identity (NOT OpenAI).
  add(createOpenAiProvider({ id: "nvidia", keyEnvName: "NVIDIA_API_KEY", apiKey: env.NVIDIA_API_KEY || undefined, baseUrl: env.NVIDIA_BASE_URL || "https://integrate.api.nvidia.com/v1", fetch: opts.fetch }));
  add(createGoogleProvider({ apiKey: env.GEMINI_API_KEY || env.GOOGLE_API_KEY || undefined, baseUrl: env.GOOGLE_BASE_URL || undefined, fetch: opts.fetch }));
  add(createOllamaProvider({ host: env.OLLAMA_HOST || undefined, fetch: opts.fetch, numCtx: env.OLLAMA_NUM_CTX ? Number(env.OLLAMA_NUM_CTX) : undefined }));
  for (const p of opts.extra ?? []) add(p);
  return {
    get(id) {
      const p = map.get(id);
      if (!p) throw new FemidaError("provider_unavailable", `unknown provider '${id}' (known: ${[...map.keys()].join(", ")})`, false);
      return p;
    },
    ids: () => [...map.keys()],
  };
}

/** Registry over fixed providers (tests, embedding). */
export function staticRegistry(providers: LlmProvider[]): ProviderRegistry {
  const map = new Map(providers.map((p) => [p.id, p]));
  return {
    get(id) {
      const p = map.get(id);
      if (!p) throw new FemidaError("provider_unavailable", `unknown provider '${id}'`, false);
      return p;
    },
    ids: () => [...map.keys()],
  };
}
