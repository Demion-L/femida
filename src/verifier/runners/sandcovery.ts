import { FemidaError } from "../../contracts/index.js";
import type { LogicBundle } from "../bundle.js";
import { parseObservations } from "./parse.js";
import { createSandcoveryHttpProvider } from "./sandcovery-http.js";
import type { Runner, RunnerInput, RunnerOutput } from "./types.js";

/** Adapter to an isolated execution service. The real Sandcovery SDK is not available in this build. */
export interface SandboxRunInput {
  /** JSON text to feed to the bundle entry on stdin: {request, artifacts}. */
  stdin: string;
  request: RunnerInput["request"];
  artifacts: RunnerInput["artifacts"];
}
export interface SandboxRunResult {
  /** stdout of the bundle entry: JSON {observations: [...]}. */
  stdout: string;
  stderr?: string;
  exitCode?: number;
  /** Provider-specific facts about where/how it ran (sandbox id, region, container flags, egress). Merged into verifier conditions. */
  conditions?: Record<string, unknown>;
}
export interface SandboxProvider {
  readonly name?: string;
  available(): Promise<{ ok: boolean; reason?: string }>;
  run(bundle: LogicBundle, input: SandboxRunInput): Promise<SandboxRunResult>;
  cleanup(): Promise<{ succeeded: boolean; detail: string }>;
}

/**
 * Env-based provider. SANDCOVERY_API_KEY (required), optional SANDCOVERY_SLUG (default ec2/2x4), SANDCOVERY_IMAGE
 * (default node:24-alpine), SANDCOVERY_BASE_URL. Without a key it reports unavailable and makes no network call.
 * A fresh provider (one sandbox) must be created per verifier run; createVerifier does this.
 */
export function createEnvSandboxProvider(env: NodeJS.ProcessEnv = process.env): SandboxProvider {
  const key = env.SANDCOVERY_API_KEY?.trim();
  if (!key) {
    return {
      name: "sandcovery-rest",
      async available() { return { ok: false, reason: "Sandcovery is not configured (SANDCOVERY_API_KEY is not set)" }; },
      async run() { throw new FemidaError("environment_unavailable", "Sandcovery is not configured (SANDCOVERY_API_KEY is not set)"); },
      async cleanup() { return { succeeded: true, detail: "nothing to clean up (no sandbox was created)" }; },
    };
  }
  return createSandcoveryHttpProvider({
    apiKey: key,
    ...(env.SANDCOVERY_BASE_URL?.trim() ? { baseUrl: env.SANDCOVERY_BASE_URL.trim() } : {}),
    ...(env.SANDCOVERY_SLUG?.trim() ? { slug: env.SANDCOVERY_SLUG.trim() } : {}),
    ...(env.SANDCOVERY_IMAGE?.trim() ? { image: env.SANDCOVERY_IMAGE.trim() } : {}),
  });
}

/** Never falls back to the local runner. */
export function createSandcoveryRunner(provider: SandboxProvider | undefined): Runner {
  return {
    kind: "sandcovery",
    async run(bundle: LogicBundle, input: RunnerInput): Promise<RunnerOutput> {
      if (!provider) throw new FemidaError("environment_unavailable", "Environment 'sandcovery' requested but no sandbox provider is configured; refusing to fall back to local execution");
      let avail: { ok: boolean; reason?: string };
      try {
        avail = await provider.available();
      } catch (e) {
        avail = { ok: false, reason: `availability check failed: ${e instanceof Error ? e.message : String(e)}` };
      }
      if (!avail.ok) throw new FemidaError("environment_unavailable", `Environment 'sandcovery' is unavailable: ${avail.reason ?? "no reason given"}; refusing to fall back to local execution`, true);

      let runError: unknown;
      let observations: RunnerOutput["observations"] | undefined;
      let extra: Record<string, unknown> = {};
      try {
        const res = await provider.run(bundle, { stdin: JSON.stringify(input), request: input.request, artifacts: input.artifacts });
        extra = res.conditions ?? {};
        if (res.exitCode !== undefined && res.exitCode !== 0) throw new FemidaError("verifier_failed", `sandcovery: bundle exited with code ${res.exitCode}: ${(res.stderr ?? "").slice(0, 500)}`);
        observations = parseObservations(res.stdout, "sandcovery runner");
      } catch (e) {
        runError = e;
      }
      let cleanup: NonNullable<RunnerOutput["cleanup"]>;
      try {
        const c = await provider.cleanup();
        cleanup = { attempted: true, succeeded: c.succeeded, detail: c.detail };
      } catch (e) {
        cleanup = { attempted: true, succeeded: false, detail: `cleanup threw: ${e instanceof Error ? e.message : String(e)}` };
      }
      if (runError || !observations) {
        const base = runError instanceof FemidaError ? runError : new FemidaError("verifier_failed", `sandcovery: run failed: ${runError instanceof Error ? runError.message : String(runError)}`);
        throw new FemidaError(base.code, `${base.message} [cleanup: ${cleanup.succeeded ? "ok" : "FAILED"} - ${cleanup.detail}]`, base.retryable);
      }
      return {
        observations,
        cleanup,
        conditions: { ...extra, kind: "sandcovery", provider: provider.name ?? "unnamed", isolation: "provider-managed; not independently verified by FEMIDA" },
      };
    },
  };
}
