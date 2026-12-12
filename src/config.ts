import { resolve } from "node:path";

export type Mode = "demo" | "real";
export interface ModelRef { provider: string; model: string }
export interface AppConfig {
  mode: Mode;
  host: string;
  port: number;
  dbPath: string;
  apiToken?: string;
  primary: ModelRef;
  reviewer: ModelRef;
  llmTimeoutMs: number;
  rateLimitPerMinute: number;
  maxConcurrentRuns: number;
  maxRunsPerHour: number;
  maxPackages: number;
}

export class ConfigError extends Error {}

export function parseModelRef(name: string, v: string): ModelRef {
  const i = v.indexOf(":");
  if (i <= 0 || i === v.length - 1) throw new ConfigError(`${name} must look like provider:model (got "${v}")`);
  return { provider: v.slice(0, i), model: v.slice(i + 1) };
}

function int(env: Record<string, string | undefined>, key: string, dflt: number, min = 0): number {
  const raw = env[key];
  if (raw === undefined || raw === "") return dflt;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min) throw new ConfigError(`${key} must be an integer >= ${min} (got "${raw}")`);
  return n;
}

/** All settings come from the environment (see .env.example). Secrets are never defaulted or echoed. */
export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const mode = (env.FEMIDA_MODE ?? "demo") as Mode;
  if (mode !== "demo" && mode !== "real") throw new ConfigError(`FEMIDA_MODE must be "demo" or "real" (got "${env.FEMIDA_MODE}")`);
  const dPrimary = mode === "demo" ? "demo:rule-primary-v1" : undefined;
  const dReviewer = mode === "demo" ? "demo:rule-reviewer-v1" : undefined;
  const p = env.FEMIDA_PRIMARY ?? dPrimary, r = env.FEMIDA_REVIEWER ?? dReviewer;
  if (!p || !r) throw new ConfigError("real mode requires FEMIDA_PRIMARY and FEMIDA_REVIEWER (provider:model), e.g. anthropic:claude-sonnet-5-5 and openai:gpt-5");
  const primary = parseModelRef("FEMIDA_PRIMARY", p), reviewer = parseModelRef("FEMIDA_REVIEWER", r);
  if (mode === "real" && (primary.provider === "demo" || reviewer.provider === "demo")) throw new ConfigError("real mode must not use the demo provider");
  if (primary.provider === reviewer.provider && primary.model === reviewer.model) throw new ConfigError("FEMIDA_PRIMARY and FEMIDA_REVIEWER must be different models");
  const host = env.FEMIDA_HOST ?? "127.0.0.1";
  const apiToken = env.FEMIDA_API_TOKEN || undefined;
  if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1" && !apiToken && env.FEMIDA_ALLOW_OPEN_PUBLIC !== "1") {
    throw new ConfigError("binding to a non-loopback address requires FEMIDA_API_TOKEN (or explicit FEMIDA_ALLOW_OPEN_PUBLIC=1, demo mode only)");
  }
  if (mode === "real" && !apiToken && host !== "127.0.0.1" && host !== "localhost" && host !== "::1") throw new ConfigError("real mode on a public address requires FEMIDA_API_TOKEN");
  return {
    mode, host, port: int(env, "FEMIDA_PORT", 8787, 1), dbPath: resolve(env.FEMIDA_DB ?? "data/femida.db"), apiToken, primary, reviewer,
    llmTimeoutMs: int(env, "FEMIDA_LLM_TIMEOUT_MS", 120_000, 1000),
    rateLimitPerMinute: int(env, "FEMIDA_RATE_LIMIT_PER_MINUTE", 30, 0),
    maxConcurrentRuns: int(env, "FEMIDA_MAX_CONCURRENT_RUNS", 3, 1),
    maxRunsPerHour: int(env, "FEMIDA_MAX_RUNS_PER_HOUR", 60, 1),
    maxPackages: int(env, "FEMIDA_MAX_PACKAGES", 1000, 0),
  };
}
