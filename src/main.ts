import { pathToFileURL } from "node:url";
import { createApp, type CoreApp } from "./core/index.js";
import { createServer } from "./api/server.js";
import { createVerifier } from "./verifier/index.js";
import { createPrimary, createProviderRegistry, createReviewer, staticRegistry } from "./llm/index.js";
import type { LlmProvider, ProviderRegistry } from "./llm/types.js";
import { createDemoProvider } from "./demo/provider.js";
import { guardApp } from "./guard.js";
import { redact, redactingProvider, secretValues } from "./redact.js";
import { ConfigError, loadConfig, type AppConfig } from "./config.js";

export interface Built { app: CoreApp; server: ReturnType<typeof createServer>; config: AppConfig }

export function build(config: AppConfig, env: Record<string, string | undefined> = process.env, extraProviders: LlmProvider[] = []): Built {
  const secrets = secretValues(env);
  let providers: ProviderRegistry;
  if (config.mode === "demo") {
    providers = staticRegistry([createDemoProvider(), ...extraProviders].map((p) => redactingProvider(p, secrets)));
  } else {
    const real = createProviderRegistry(env, { extra: extraProviders });
    providers = { get: (id) => redactingProvider(real.get(id), secrets), ids: () => real.ids() };
  }
  const deps = { providers, timeoutMs: config.llmTimeoutMs };
  const core = createApp({
    dbPath: config.dbPath, verifier: createVerifier({ env }), primary: createPrimary(deps), reviewer: createReviewer(deps),
    defaultConfig: { primary: config.primary, reviewer: config.reviewer },
  });
  const guarded = guardApp(core, { maxConcurrentRuns: config.maxConcurrentRuns, maxRunsPerHour: config.maxRunsPerHour, maxPackages: config.maxPackages });
  const server = createServer(guarded, {
    apiToken: config.apiToken, rateLimitPerMinute: config.rateLimitPerMinute, logger: false,
    defaultModels: { primary: config.primary, reviewer: config.reviewer }, mode: config.mode,
  });
  return { app: core, server, config };
}

async function main(): Promise<void> {
  let config: AppConfig;
  try { config = loadConfig(); } catch (e) {
    if (e instanceof ConfigError) { console.error(`configuration error: ${e.message}`); process.exit(2); }
    throw e;
  }
  const { app, server } = build(config);
  const secrets = secretValues(process.env);
  try {
    await server.listen({ host: config.host, port: config.port });
  } catch (e) { console.error(`cannot listen: ${redact(String((e as Error).message), secrets)}`); process.exit(2); }
  console.log(`FEMIDA ${config.mode} mode on http://${config.host}:${config.port}  db=${config.dbPath}  primary=${config.primary.provider}:${config.primary.model} reviewer=${config.reviewer.provider}:${config.reviewer.model}${config.apiToken ? "  auth=bearer" : "  auth=none"}`);
  if (config.mode === "demo") console.log("DEMO MODE: evaluators are deterministic rule engines, not LLMs. Use FEMIDA_MODE=real for real models.");
  let closing = false;
  const stop = async () => { if (closing) return; closing = true; await server.close(); await app.close(); process.exit(0); };
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) void main();
