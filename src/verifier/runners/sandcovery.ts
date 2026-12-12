import { FemidaError } from "../../contracts/index.js";
import type { LogicBundle } from "../bundle.js";
import { parseObservations } from "./parse.js";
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
}
export interface SandboxProvider {
  readonly name?: string;
  available(): Promise<{ ok: boolean; reason?: string }>;
  run(bundle: LogicBundle, input: SandboxRunInput): Promise<SandboxRunResult>;
  cleanup(): Promise<{ succeeded: boolean; detail: string }>;
}

/**
 * Environment variables recognised (used ONLY to decide availability; no network call is made):
 *   FEMIDA_SANDCOVERY_API_KEY   credential for the Sandcovery service
 *   FEMIDA_SANDCOVERY_ENDPOINT  service endpoint URL
 * With none set, available() reports "not configured". With both set, this build still reports unavailable because
 * the Sandcovery SDK adapter is not implemented here; inject a real SandboxProvider via createVerifier({sandboxProvider}).
 */
export function createEnvSandboxProvider(env: NodeJS.ProcessEnv = process.env): SandboxProvider {
  const key = env.FEMIDA_SANDCOVERY_API_KEY?.trim();
  const endpoint = env.FEMIDA_SANDCOVERY_ENDPOINT?.trim();
  return {
    name: "sandcovery-env",
    async available() {
      if (!key && !endpoint) return { ok: false, reason: "Sandcovery is not configured (FEMIDA_SANDCOVERY_API_KEY / FEMIDA_SANDCOVERY_ENDPOINT are not set)" };
      if (!key || !endpoint) return { ok: false, reason: "Sandcovery is partially configured: both FEMIDA_SANDCOVERY_API_KEY and FEMIDA_SANDCOVERY_ENDPOINT are required" };
      return { ok: false, reason: "Sandcovery credentials are set, but no Sandcovery SDK adapter is available in this build" };
    },
    async run() { throw new FemidaError("environment_unavailable", "Sandcovery SDK adapter is not implemented in this build"); },
    async cleanup() { return { succeeded: true, detail: "nothing to clean up (no sandbox was created)" }; },
  };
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
      try {
        const res = await provider.run(bundle, { stdin: JSON.stringify(input), request: input.request, artifacts: input.artifacts });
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
        conditions: { kind: "sandcovery", provider: provider.name ?? "unnamed", isolation: "provider-managed; not independently verified by FEMIDA" },
      };
    },
  };
}
