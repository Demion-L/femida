import { FemidaError, VerifierResultSchema } from "../contracts/index.js";
import type { StoredPackage, VerifierResult, VerifierService } from "../contracts/index.js";
import { buildLogicBundle } from "./bundle.js";
import type { ArtifactsByRole, ArtifactInput } from "./checks/types.js";
import { createLocalRunner } from "./runners/local.js";
import type { LocalRunnerOptions } from "./runners/local.js";
import { createEnvSandboxProvider, createSandcoveryRunner } from "./runners/sandcovery.js";
import type { SandboxProvider } from "./runners/sandcovery.js";
import type { Runner } from "./runners/types.js";

export { buildLogicBundle } from "./bundle.js";
export type { LogicBundle } from "./bundle.js";
export { runChecks } from "./logic.js";
export type { SandboxProvider, SandboxRunInput, SandboxRunResult } from "./runners/sandcovery.js";
export { createEnvSandboxProvider, createSandcoveryRunner } from "./runners/sandcovery.js";
export { createSandcoveryHttpProvider } from "./runners/sandcovery-http.js";
export { createLocalRunner } from "./runners/local.js";
export { getSampleOrdersPackageInput } from "./fixtures/orders.js";
export type { SampleVariant } from "./fixtures/orders.js";

export const VERIFIER_NAME = "femida-orders-cleanup-verifier";
export const VERIFIER_VERSION = "orders_cleanup_v1/1";

export interface CreateVerifierOptions {
  /** Provider (or per-run factory) for environment 'sandcovery'. Default: env-based REST provider (SANDCOVERY_API_KEY); no key => unavailable. */
  sandboxProvider?: SandboxProvider | (() => SandboxProvider);
  env?: NodeJS.ProcessEnv;
  local?: LocalRunnerOptions;
  now?: () => Date;
}

export function createVerifier(opts: CreateVerifierOptions = {}): VerifierService {
  const now = opts.now ?? (() => new Date());
  const local = createLocalRunner(opts.local);
  return {
    async verify(pkg: StoredPackage): Promise<VerifierResult> {
      const v = pkg.content.verification;
      if (!v) throw new FemidaError("verifier_failed", "Package has no verification request");
      const find = (id: string | undefined): ArtifactInput | undefined => {
        if (!id) return undefined;
        const a = pkg.content.artifacts.find((x) => x.id === id);
        return a ? { id: a.id, name: a.name, format: a.format, content: a.content } : undefined;
      };
      const artifacts: ArtifactsByRole = {
        source: find(v.sourceArtifactId), cleaned: find(v.cleanedArtifactId),
        aggregates: find(v.aggregatesArtifactId), rejected: find(v.rejectedArtifactId),
      };
      const environment = v.environment ?? "local";
      let runner: Runner;
      if (environment === "sandcovery") runner = createSandcoveryRunner(typeof opts.sandboxProvider === "function" ? opts.sandboxProvider() : opts.sandboxProvider ?? createEnvSandboxProvider(opts.env ?? process.env));
      else runner = local;
      const bundle = buildLogicBundle();
      const startedAt = now().toISOString();
      const out = await runner.run(bundle, { request: v, artifacts });
      const result: VerifierResult = {
        observations: out.observations,
        verifier: { name: VERIFIER_NAME, version: VERIFIER_VERSION, logicHash: bundle.logicHash, runner: runner.kind, conditions: out.conditions },
        startedAt,
        finishedAt: now().toISOString(),
        ...(out.cleanup ? { cleanup: out.cleanup } : {}),
      };
      return VerifierResultSchema.parse(result);
    },
  };
}
