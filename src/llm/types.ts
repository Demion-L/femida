import type { ModelIdentity } from "../contracts/index.js";

export interface CompleteArgs {
  model: string;
  system: string;
  user: string;
  /** Optional JSON schema hint for the expected output (providers may use it for constrained decoding). */
  jsonSchema?: Record<string, unknown>;
  signal?: AbortSignal;
  timeoutMs: number;
}

export interface CompleteResult {
  text: string;
  /** Model name as reported by the provider API response (if any). */
  reportedModel?: string;
  usage?: { inputTokens?: number; outputTokens?: number };
}

export interface LlmProvider {
  readonly id: string;
  complete(args: CompleteArgs): Promise<CompleteResult>;
  /** Resolve the identity of `model` (best effort; basis states how strong it is). Never fakes strength. */
  identify(model: string): Promise<ModelIdentity>;
}

export interface ProviderRegistry {
  /** Throws FemidaError(provider_unavailable) for an unknown provider id. */
  get(id: string): LlmProvider;
  ids(): string[];
}

export interface LlmDeps {
  providers: ProviderRegistry;
  /** Per provider call timeout. Default 120000. */
  timeoutMs?: number;
  /** Extra technical attempts after the first (default 2, hard max 2). */
  maxExtraAttempts?: number;
  signal?: AbortSignal;
  /** Injectable wait between technical attempts (tests). */
  sleep?: (ms: number) => Promise<void>;
}
